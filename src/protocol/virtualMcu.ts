import {
  AckStatus,
  CmdCode,
  MsgType,
  encodeAck,
  encodeParamsSnapshot,
  encodeTelemetry,
  encodeText,
  makeParser,
} from './codec';
import { PARAM_BY_ID, PARAM_IDS, PARAMS_SCHEMA, createDefaultParamsMap } from './params';

/**
 * In-browser Virtual STM32H723 Gimbal MCU communicating strictly via TUNING_PROTOCOL v1 binary frames.
 * Used when the operator toggles "虚拟 MCU 仿真" to test waveforms, PID tuning, ACK round-trips,
 * step response, out-of-range rejection, and E-STOP without physical hardware attached.
 */
export class VirtualMcu {
  private onTxBytes: (bytes: Uint8Array) => void;
  private rxParser: ReturnType<typeof makeParser>;
  private params: Record<number, number> = createDefaultParamsMap();
  private timer: number | null = null;
  private startPerf = 0;
  private lastTelemMs = 0;
  private lastStepMs = 0;

  // Simulated physical & controller state
  private yaw = 0;
  private yawVel = 0;
  private pitch = 0;
  private pitchVel = 0;
  private tgtYaw = 0;
  private tgtPitch = 0;
  private intYaw = 0;
  private intPitch = 0;
  private prevErrYaw = 0;
  private prevErrPitch = 0;
  private dYawFilt = 0;
  private dPitchFilt = 0;
  private exFilt = 0;
  private eyFilt = 0;
  private zeroUntilMs = 0;

  // Vision drop simulation
  private visionDropped = false;
  private visionDropStartMs = 0;
  private lastValidEx = 0;
  private lastValidEy = 0;
  private lastValidVx = 0;
  private lastValidVy = 0;

  constructor(onTxBytes: (bytes: Uint8Array) => void) {
    this.onTxBytes = onTxBytes;
    this.rxParser = makeParser({
      onFrame: (type, payload) => this.handleHostFrame(type, payload),
    });
  }

  start() {
    this.stop();
    this.startPerf = performance.now();
    this.lastStepMs = this.startPerf;
    this.lastTelemMs = 0;

    // Emit official §4.9 boot banner
    setTimeout(() => {
      if (this.timer !== null) {
        this.emit(encodeText('MC02 gimbal ready: proto=1 baud=460800 ctrl=200Hz telem=50Hz [SIM]'));
      }
    }, 30);

    // 10ms tick (100Hz browser tick executing two 5ms / 200Hz physics substeps)
    this.timer = window.setInterval(() => this.tick(), 10);
  }

  stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  setVisionDrop(dropped: boolean) {
    if (dropped && !this.visionDropped) {
      this.visionDropStartMs = performance.now() - this.startPerf;
    }
    this.visionDropped = dropped;
  }

  receiveHostBytes(bytes: Uint8Array) {
    // Simulate realistic ~2ms UART + ISR turnaround latency
    const copy = bytes.slice();
    setTimeout(() => {
      if (this.timer !== null) {
        this.rxParser.feed(copy);
      }
    }, 2);
  }

  private emit(frame: Uint8Array) {
    this.onTxBytes(frame);
  }

  private handleHostFrame(type: number, pl: Uint8Array) {
    const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);

    if (type === MsgType.GET_PARAMS) {
      const entries: Array<[number, number]> = PARAMS_SCHEMA.map((def) => [def.id, this.params[def.id]]);
      this.emit(encodeParamsSnapshot(entries));
      return;
    }

    if (type === MsgType.GET_PARAM) {
      if (pl.length !== 2) {
        this.emit(encodeAck(0, AckStatus.BAD_LENGTH, 0));
        return;
      }
      const id = dv.getUint16(0, true);
      if (!(id in this.params)) {
        this.emit(encodeAck(id, AckStatus.UNKNOWN_ID, 0));
        return;
      }
      this.emit(encodeAck(id, AckStatus.OK, this.params[id]));
      return;
    }

    if (type === MsgType.SET_PARAM) {
      if (pl.length !== 6) {
        this.emit(encodeAck(0, AckStatus.BAD_LENGTH, 0));
        return;
      }
      const id = dv.getUint16(0, true);
      const rawVal = dv.getFloat32(2, true);
      const def = PARAM_BY_ID[id];
      if (!def) {
        this.emit(encodeAck(id, AckStatus.UNKNOWN_ID, 0));
        return;
      }
      const candidate = def.isInt ? Math.round(rawVal) : rawVal;
      if (!Number.isFinite(candidate) || candidate < def.min || candidate > def.max) {
        // §4.2: Out-of-range rejected, status=2, value=current value
        this.emit(encodeAck(id, AckStatus.OUT_OF_RANGE, this.params[id]));
        return;
      }
      this.params[id] = candidate;
      this.emit(encodeAck(id, AckStatus.OK, candidate));
      return;
    }

    if (type === MsgType.CMD) {
      if (pl.length !== 5) {
        this.emit(encodeAck(0xf000, AckStatus.BAD_LENGTH, 0));
        return;
      }
      const cmd = dv.getUint8(0);
      const arg = dv.getFloat32(1, true);
      const refId = 0xf000 | cmd;
      const uptime = performance.now() - this.startPerf;

      switch (cmd) {
        case CmdCode.PING:
          this.emit(encodeAck(refId, AckStatus.OK, Math.round(uptime)));
          break;
        case CmdCode.ZERO: {
          const axis = Math.round(arg);
          this.zeroUntilMs = uptime + 100;
          if (axis === 0 || axis === 1) {
            this.yaw = 0;
            this.yawVel = 0;
            this.tgtYaw = 0;
            this.intYaw = 0;
          }
          if (axis === 0 || axis === 2) {
            this.pitch = 0;
            this.pitchVel = 0;
            this.tgtPitch = 0;
            this.intPitch = 0;
          }
          this.emit(encodeText(`ZERO done: axis=${axis} (0=all,1=yaw,2=pitch)`));
          this.emit(encodeAck(refId, AckStatus.OK, 0));
          break;
        }
        case CmdCode.CLEAR_PROTECT: {
          const motor = Math.round(arg);
          this.emit(encodeText(`CLEAR_PROTECT sent to motor=${motor}`));
          this.emit(encodeAck(refId, AckStatus.OK, 0));
          break;
        }
        case CmdCode.DEFAULTS:
          this.params = createDefaultParamsMap();
          this.emit(encodeText('All 36 parameters restored to firmware defaults'));
          this.emit(encodeAck(refId, AckStatus.OK, 0));
          break;
        default:
          this.emit(encodeAck(refId, AckStatus.UNKNOWN_ID, 0));
          break;
      }
    }
  }

  private applyDeadband(val: number, dead: number): number {
    if (Math.abs(val) <= dead) return 0;
    return val > 0 ? val - dead : val + dead;
  }

  private clamp(v: number, lo: number, hi: number): number {
    return Math.max(lo, Math.min(hi, v));
  }

  private tick() {
    const now = performance.now();
    const tMs = Math.max(0, Math.round(now - this.startPerf));
    const dtTotal = Math.min(0.05, (now - this.lastStepMs) / 1000);
    this.lastStepMs = now;

    const p = this.params;
    const mode = Math.round(p[PARAM_IDS.MODE]);
    const enable = Math.round(p[PARAM_IDS.ENABLE]) === 1;
    const yawEn = Math.round(p[PARAM_IDS.YAW_EN]) === 1;
    const pitchEn = Math.round(p[PARAM_IDS.PITCH_EN]) === 1;
    const fovX = p[PARAM_IDS.FOV_X];
    const fovY = p[PARAM_IDS.FOV_Y];
    const slewDps = p[PARAM_IDS.SLEW_DPS];
    const limYaw = p[PARAM_IDS.LIM_YAW];
    const limPitch = p[PARAM_IDS.LIM_PITCH];
    const motorRpm = p[PARAM_IDS.MOTOR_RPM];

    // Moving synthetic world target (smooth Lissajous motion in degrees)
    const tSec = tMs / 1000;
    const targetWorldYaw = 28 * Math.sin(tSec * 0.75) + 10 * Math.sin(tSec * 1.9);
    const targetWorldPitch = 14 * Math.sin(tSec * 0.55 + 0.6);
    const targetWorldYawVel = 28 * 0.75 * Math.cos(tSec * 0.75) + 10 * 1.9 * Math.cos(tSec * 1.9);
    const targetWorldPitchVel = 14 * 0.55 * Math.cos(tSec * 0.55 + 0.6);

    // Vision normalized error relative to current gimbal attitude
    const rawEx = this.clamp((targetWorldYaw - this.yaw) / fovX + p[PARAM_IDS.OFFSET_X] + (Math.random() - 0.5) * 0.006, -1, 1);
    const rawEy = this.clamp((targetWorldPitch - this.pitch) / fovY + p[PARAM_IDS.OFFSET_Y] + (Math.random() - 0.5) * 0.006, -1, 1);
    const rawVx = (targetWorldYawVel - this.yawVel) / fovX;
    const rawVy = (targetWorldPitchVel - this.pitchVel) / fovY;

    let flags = 0x01; // bit0=vision ok
    let fps = 30;
    let ex = rawEx;
    let ey = rawEy;
    let vx = rawVx;
    let vy = rawVy;

    if (this.visionDropped) {
      const dropAge = tMs - this.visionDropStartMs;
      const coastMs = p[PARAM_IDS.COAST_MS];
      const timeoutMs = p[PARAM_IDS.TIMEOUT_MS];
      fps = 0;
      if (dropAge <= timeoutMs) {
        flags = 0x02; // coasting
        const decay = Math.exp(-dropAge / 150);
        ex = this.lastValidEx;
        ey = this.lastValidEy;
        vx = dropAge <= coastMs ? this.lastValidVx * decay : this.lastValidVx * decay * 0.5;
        vy = dropAge <= coastMs ? this.lastValidVy * decay : this.lastValidVy * decay * 0.5;
      } else {
        flags = 0x00; // timed out
        ex = 0;
        ey = 0;
        vx = 0;
        vy = 0;
      }
    } else {
      this.lastValidEx = rawEx;
      this.lastValidEy = rawEy;
      this.lastValidVx = rawVx;
      this.lastValidVy = rawVy;
    }

    // Two 5ms (200Hz) control substeps
    const substeps = 2;
    const dt = dtTotal / substeps;
    let outYaw = this.tgtYaw;
    let outPitch = this.tgtPitch;
    let errYawDeg = 0;
    let errPitchDeg = 0;

    for (let s = 0; s < substeps; s++) {
      const eAlpha = p[PARAM_IDS.E_ALPHA];
      this.exFilt = this.exFilt + eAlpha * (ex - this.exFilt);
      this.eyFilt = this.eyFilt + eAlpha * (ey - this.eyFilt);

      const exDb = this.applyDeadband(this.exFilt, p[PARAM_IDS.E_DEAD]);
      const eyDb = this.applyDeadband(this.eyFilt, p[PARAM_IDS.E_DEAD]);
      const vxDb = Math.abs(vx) < p[PARAM_IDS.V_DEAD] ? 0 : vx;
      const vyDb = Math.abs(vy) < p[PARAM_IDS.V_DEAD] ? 0 : vy;

      errYawDeg = this.exFilt * fovX;
      errPitchDeg = this.eyFilt * fovY;

      const isZeroing = tMs < this.zeroUntilMs;

      if (!enable || isZeroing || mode === 0) {
        if (mode === 0) {
          this.intYaw = 0;
          this.intPitch = 0;
        }
        this.tgtYaw = this.yaw;
        this.tgtPitch = this.pitch;
        outYaw = this.tgtYaw;
        outPitch = this.tgtPitch;
      } else if (mode === 1) {
        // TRACK mode
        if (flags === 0) {
          // Timed out: leak integral slowly, freeze target
          this.intYaw *= Math.exp(-dt * 1.2);
          this.intPitch *= Math.exp(-dt * 1.2);
          outYaw = this.tgtYaw;
          outPitch = this.tgtPitch;
        } else {
          const dirY = p[PARAM_IDS.DIR_YAW] === 0 ? 0 : Math.sign(p[PARAM_IDS.DIR_YAW]) * -1; // nominal negative sign makes sim converge cleanly for default -1
          const dirP = p[PARAM_IDS.DIR_PITCH] === 0 ? 0 : Math.sign(p[PARAM_IDS.DIR_PITCH]);

          // Use scale consistent with kp_yaw=100, ki_yaw=300 yielding degrees
          const dAlpha = p[PARAM_IDS.D_ALPHA];
          const rawDYaw = dt > 0 ? (exDb - this.prevErrYaw) / dt : 0;
          const rawDPitch = dt > 0 ? (eyDb - this.prevErrPitch) / dt : 0;
          this.dYawFilt += dAlpha * (rawDYaw - this.dYawFilt);
          this.dPitchFilt += dAlpha * (rawDPitch - this.dPitchFilt);
          this.prevErrYaw = exDb;
          this.prevErrPitch = eyDb;

          this.intYaw = this.clamp(
            this.intYaw + dirY * p[PARAM_IDS.KI_YAW] * exDb * dt * 0.15,
            -p[PARAM_IDS.ACC_LIM_YAW],
            p[PARAM_IDS.ACC_LIM_YAW],
          );
          this.intPitch = this.clamp(
            this.intPitch + dirP * p[PARAM_IDS.KI_PITCH] * eyDb * dt * 0.25,
            -p[PARAM_IDS.ACC_LIM_PITCH],
            p[PARAM_IDS.ACC_LIM_PITCH],
          );

          outYaw =
            this.intYaw +
            dirY * (p[PARAM_IDS.KP_YAW] * exDb * 0.3 + p[PARAM_IDS.KD_YAW] * this.dYawFilt * 0.1 + p[PARAM_IDS.FF_YAW] * vxDb);
          outPitch =
            this.intPitch +
            dirP * (p[PARAM_IDS.KP_PITCH] * eyDb * 0.35 + p[PARAM_IDS.KD_PITCH] * this.dPitchFilt * 0.1 + p[PARAM_IDS.FF_PITCH] * vyDb);

          outYaw = this.clamp(outYaw, -limYaw, limYaw);
          outPitch = this.clamp(outPitch, -limPitch, limPitch);
        }
      } else if (mode === 2) {
        // MANUAL mode
        outYaw = this.clamp(p[PARAM_IDS.MANUAL_YAW], -limYaw, limYaw);
        outPitch = this.clamp(p[PARAM_IDS.MANUAL_PITCH], -limPitch, limPitch);
        errYawDeg = outYaw - this.yaw;
        errPitchDeg = outPitch - this.pitch;
      } else if (mode === 3) {
        // STEP_TEST mode: square wave ±step_amp on Yaw, Pitch -> 0
        const period = Math.max(100, p[PARAM_IDS.STEP_PERIOD]);
        const phase = (tMs % period) / period;
        const amp = p[PARAM_IDS.STEP_AMP];
        outYaw = this.clamp(phase < 0.5 ? amp : -amp, -limYaw, limYaw);
        outPitch = 0;
        errYawDeg = outYaw - this.yaw;
        errPitchDeg = outPitch - this.pitch;
      }

      // Slew-rate limit targets
      const maxDelta = slewDps * dt;
      if (enable && !isZeroing && mode !== 0) {
        if (yawEn) {
          this.tgtYaw += this.clamp(outYaw - this.tgtYaw, -maxDelta, maxDelta);
          this.tgtYaw = this.clamp(this.tgtYaw, -limYaw, limYaw);
        }
        if (pitchEn) {
          this.tgtPitch += this.clamp(outPitch - this.tgtPitch, -maxDelta, maxDelta);
          this.tgtPitch = this.clamp(this.tgtPitch, -limPitch, limPitch);
        }
      }

      // Motor position-loop dynamics (1 rpm = 6 deg/s)
      const motorMaxDps = Math.max(6, motorRpm * 6);
      const wn = 14 + (p[PARAM_IDS.MOTOR_ACC] / 255) * 18;
      const zeta = 0.72;

      const yawAcc = wn * wn * (this.tgtYaw - this.yaw) - 2 * zeta * wn * this.yawVel;
      this.yawVel = this.clamp(this.yawVel + yawAcc * dt, -motorMaxDps, motorMaxDps);
      this.yaw += this.yawVel * dt;

      const pitchAcc = wn * wn * (this.tgtPitch - this.pitch) - 2 * zeta * wn * this.pitchVel;
      this.pitchVel = this.clamp(this.pitchVel + pitchAcc * dt, -motorMaxDps, motorMaxDps);
      this.pitch += this.pitchVel * dt;
    }

    // Emit TELEMETRY at configured telem_ms period
    const telemPeriod = Math.max(10, Math.round(p[PARAM_IDS.TELEM_MS]));
    if (tMs - this.lastTelemMs >= telemPeriod) {
      this.lastTelemMs = tMs;
      this.emit(
        encodeTelemetry({
          t: tMs,
          mode,
          enable: enable ? 1 : 0,
          flags,
          fps,
          ex: this.exFilt,
          ey: this.eyFilt,
          vx,
          vy,
          yaw: this.yaw,
          pitch: this.pitch,
          errYaw: errYawDeg,
          errPitch: errPitchDeg,
          outYaw,
          outPitch,
          tgtYaw: this.tgtYaw,
          tgtPitch: this.tgtPitch,
        }),
      );
    }
  }
}
