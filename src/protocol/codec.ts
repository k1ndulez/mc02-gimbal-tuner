export const SOF0 = 0xaa;
export const SOF1 = 0x55;
export const EOF_BYTE = 0x5a;
export const DEFAULT_BAUD_RATE = 460800;

export enum MsgType {
  VISION = 0x01,
  SET_PARAM = 0x02,
  GET_PARAM = 0x03,
  GET_PARAMS = 0x04,
  PARAMS = 0x05,
  ACK = 0x06,
  TELEMETRY = 0x07,
  CMD = 0x08,
  TEXT = 0x09,
}

export const MSG_TYPE_NAMES: Record<number, string> = {
  [MsgType.VISION]: 'VISION',
  [MsgType.SET_PARAM]: 'SET_PARAM',
  [MsgType.GET_PARAM]: 'GET_PARAM',
  [MsgType.GET_PARAMS]: 'GET_PARAMS',
  [MsgType.PARAMS]: 'PARAMS',
  [MsgType.ACK]: 'ACK',
  [MsgType.TELEMETRY]: 'TELEMETRY',
  [MsgType.CMD]: 'CMD',
  [MsgType.TEXT]: 'TEXT',
};

export enum CmdCode {
  PING = 1,
  ZERO = 2,
  CLEAR_PROTECT = 3,
  DEFAULTS = 4,
}

export const CMD_NAMES: Record<number, string> = {
  [CmdCode.PING]: 'PING',
  [CmdCode.ZERO]: 'ZERO',
  [CmdCode.CLEAR_PROTECT]: 'CLEAR_PROTECT',
  [CmdCode.DEFAULTS]: 'DEFAULTS',
};

export enum AckStatus {
  OK = 0,
  UNKNOWN_ID = 1,
  OUT_OF_RANGE = 2,
  BAD_LENGTH = 3,
}

export const ACK_STATUS_TEXT: Record<number, string> = {
  [AckStatus.OK]: 'OK',
  [AckStatus.UNKNOWN_ID]: '未知参数/命令',
  [AckStatus.OUT_OF_RANGE]: '超出范围（拒绝写入）',
  [AckStatus.BAD_LENGTH]: '载荷长度错误',
};

export interface TelemetryFrame {
  t: number; // MCU timestamp ms (u32)
  rxTime: number; // Browser performance.now() ms
  mode: number;
  enable: number;
  flags: number; // bit0=vision ok, bit1=coasting
  fps: number;
  ex: number;
  ey: number;
  vx: number;
  vy: number;
  yaw: number;
  pitch: number;
  errYaw: number;
  errPitch: number;
  outYaw: number;
  outPitch: number;
  tgtYaw: number;
  tgtPitch: number;
}

export interface VisionFrame {
  tsMs: number;
  ex: number;
  ey: number;
  vx: number;
  vy: number;
  flags: number; // bit0=valid, bit1=coasting
}

export interface AckFrame {
  refId: number;
  status: number;
  value: number;
}

export function checksum(body: Uint8Array): [number, number] {
  let a = 0;
  let b = 0;
  for (let i = 0; i < body.length; i++) {
    const x = body[i];
    a = (a + x) & 0xff;
    b ^= x;
  }
  return [a, b];
}

export function buildFrame(type: number, payload: Uint8Array): Uint8Array {
  const len = payload.length & 0xff;
  const body = new Uint8Array(2 + len);
  body[0] = len;
  body[1] = type & 0xff;
  if (len > 0) {
    body.set(payload.subarray(0, len), 2);
  }
  const [ca, cb] = checksum(body);
  const frame = new Uint8Array(7 + len);
  frame[0] = SOF0;
  frame[1] = SOF1;
  frame.set(body, 2);
  frame[4 + len] = ca;
  frame[5 + len] = cb;
  frame[6 + len] = EOF_BYTE;
  return frame;
}

export function encodeSetParam(id: number, value: number): Uint8Array {
  const payload = new Uint8Array(6);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, id, true);
  dv.setFloat32(2, value, true);
  return buildFrame(MsgType.SET_PARAM, payload);
}

export function encodeGetParam(id: number): Uint8Array {
  const payload = new Uint8Array(2);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, id, true);
  return buildFrame(MsgType.GET_PARAM, payload);
}

export function encodeGetParams(): Uint8Array {
  return buildFrame(MsgType.GET_PARAMS, new Uint8Array(0));
}

export function encodeCmd(cmd: CmdCode, arg = 0): Uint8Array {
  const payload = new Uint8Array(5);
  const dv = new DataView(payload.buffer);
  dv.setUint8(0, cmd);
  dv.setFloat32(1, arg, true);
  return buildFrame(MsgType.CMD, payload);
}

export function encodeVision(v: VisionFrame): Uint8Array {
  const payload = new Uint8Array(21);
  const dv = new DataView(payload.buffer);
  dv.setUint32(0, v.tsMs >>> 0, true);
  dv.setFloat32(4, v.ex, true);
  dv.setFloat32(8, v.ey, true);
  dv.setFloat32(12, v.vx, true);
  dv.setFloat32(16, v.vy, true);
  dv.setUint8(20, v.flags & 0xff);
  return buildFrame(MsgType.VISION, payload);
}

export function encodeAck(refId: number, status: number, value: number): Uint8Array {
  const payload = new Uint8Array(7);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, refId, true);
  dv.setUint8(2, status);
  dv.setFloat32(3, value, true);
  return buildFrame(MsgType.ACK, payload);
}

export function encodeParamsSnapshot(entries: Array<[number, number]>): Uint8Array {
  const n = entries.length;
  const payload = new Uint8Array(2 + 6 * n);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, n, true);
  for (let i = 0; i < n; i++) {
    dv.setUint16(2 + 6 * i, entries[i][0], true);
    dv.setFloat32(4 + 6 * i, entries[i][1], true);
  }
  return buildFrame(MsgType.PARAMS, payload);
}

export function encodeTelemetry(t: Omit<TelemetryFrame, 'rxTime'>): Uint8Array {
  const payload = new Uint8Array(56);
  const dv = new DataView(payload.buffer);
  dv.setUint32(0, t.t >>> 0, true);
  dv.setUint8(4, t.mode & 0xff);
  dv.setUint8(5, t.enable & 0xff);
  dv.setUint8(6, t.flags & 0xff);
  dv.setUint8(7, t.fps & 0xff);
  dv.setFloat32(8, t.ex, true);
  dv.setFloat32(12, t.ey, true);
  dv.setFloat32(16, t.vx, true);
  dv.setFloat32(20, t.vy, true);
  dv.setFloat32(24, t.yaw, true);
  dv.setFloat32(28, t.pitch, true);
  dv.setFloat32(32, t.errYaw, true);
  dv.setFloat32(36, t.errPitch, true);
  dv.setFloat32(40, t.outYaw, true);
  dv.setFloat32(44, t.outPitch, true);
  dv.setFloat32(48, t.tgtYaw, true);
  dv.setFloat32(52, t.tgtPitch, true);
  return buildFrame(MsgType.TELEMETRY, payload);
}

export function encodeText(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text).subarray(0, 255);
  return buildFrame(MsgType.TEXT, bytes);
}

export function parseTelemetry(pl: Uint8Array, rxTime = performance.now()): TelemetryFrame | null {
  if (pl.length !== 56) return null;
  const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
  return {
    t: dv.getUint32(0, true),
    rxTime,
    mode: dv.getUint8(4),
    enable: dv.getUint8(5),
    flags: dv.getUint8(6),
    fps: dv.getUint8(7),
    ex: dv.getFloat32(8, true),
    ey: dv.getFloat32(12, true),
    vx: dv.getFloat32(16, true),
    vy: dv.getFloat32(20, true),
    yaw: dv.getFloat32(24, true),
    pitch: dv.getFloat32(28, true),
    errYaw: dv.getFloat32(32, true),
    errPitch: dv.getFloat32(36, true),
    outYaw: dv.getFloat32(40, true),
    outPitch: dv.getFloat32(44, true),
    tgtYaw: dv.getFloat32(48, true),
    tgtPitch: dv.getFloat32(52, true),
  };
}

export function parseAck(pl: Uint8Array): AckFrame | null {
  if (pl.length !== 7) return null;
  const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
  return {
    refId: dv.getUint16(0, true),
    status: dv.getUint8(2),
    value: dv.getFloat32(3, true),
  };
}

export function parseParams(pl: Uint8Array): Record<number, number> | null {
  if (pl.length < 2) return null;
  const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
  const count = dv.getUint16(0, true);
  if (pl.length < 2 + 6 * count) return null;
  const out: Record<number, number> = {};
  for (let i = 0; i < count; i++) {
    const id = dv.getUint16(2 + 6 * i, true);
    const val = dv.getFloat32(4 + 6 * i, true);
    out[id] = val;
  }
  return out;
}

export function parseVision(pl: Uint8Array): VisionFrame | null {
  if (pl.length !== 21) return null;
  const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
  return {
    tsMs: dv.getUint32(0, true),
    ex: dv.getFloat32(4, true),
    ey: dv.getFloat32(8, true),
    vx: dv.getFloat32(12, true),
    vy: dv.getFloat32(16, true),
    flags: dv.getUint8(20),
  };
}

const textDecoder = new TextDecoder('utf-8', { fatal: false });
export function parseText(pl: Uint8Array): string {
  return textDecoder.decode(pl);
}

export interface FrameParserCallbacks {
  onFrame: (type: number, payload: Uint8Array, rawFrame: Uint8Array) => void;
  onError?: (reason: 'checksum' | 'eof') => void;
}

/**
 * Byte-stream state machine resilient to fragmentation and sticky packets.
 * States: 0=SOF0(AA) 1=SOF1(55) 2=LEN 3=TYPE 4=PAYLOAD 5=CK_A 6=CK_B 7=EOF(5A)
 */
export function makeParser(callbacks: FrameParserCallbacks) {
  let st = 0;
  let len = 0;
  let type = 0;
  let idx = 0;
  let ca = 0;
  let cb = 0;
  const pl = new Uint8Array(255);

  return {
    reset() {
      st = 0;
      len = 0;
      type = 0;
      idx = 0;
      ca = 0;
      cb = 0;
    },
    feed(bytes: Uint8Array) {
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        switch (st) {
          case 0:
            if (b === SOF0) st = 1;
            break;
          case 1:
            if (b === SOF1) st = 2;
            else if (b === SOF0) st = 1;
            else st = 0;
            break;
          case 2:
            len = b;
            idx = 0;
            st = 3;
            break;
          case 3:
            type = b;
            st = len === 0 ? 5 : 4;
            break;
          case 4:
            pl[idx++] = b;
            if (idx >= len) st = 5;
            break;
          case 5:
            ca = b;
            st = 6;
            break;
          case 6:
            cb = b;
            st = 7;
            break;
          case 7: {
            if (b === EOF_BYTE) {
              const body = new Uint8Array(2 + len);
              body[0] = len;
              body[1] = type;
              if (len > 0) body.set(pl.subarray(0, len), 2);
              const [calcA, calcB] = checksum(body);
              if (calcA === ca && calcB === cb) {
                const payloadCopy = pl.slice(0, len);
                const raw = new Uint8Array(7 + len);
                raw[0] = SOF0;
                raw[1] = SOF1;
                raw.set(body, 2);
                raw[4 + len] = ca;
                raw[5 + len] = cb;
                raw[6 + len] = EOF_BYTE;
                callbacks.onFrame(type, payloadCopy, raw);
              } else {
                callbacks.onError?.('checksum');
              }
            } else {
              callbacks.onError?.('eof');
            }
            st = 0;
            break;
          }
        }
      }
    },
  };
}

export function toHex(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

export function fromHex(hex: string): Uint8Array {
  const cleaned = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.floor(cleaned.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface SpecTestVectorResult {
  id: string;
  title: string;
  expectedHex: string;
  actualHex: string;
  encodeOk: boolean;
  parseOk: boolean;
  detail: string;
}

/**
 * Runs all 10 official §7 test vectors from TUNING_PROTOCOL v1 through both encoder and chunked stream parser.
 */
export function runSpecTestVectors(): SpecTestVectorResult[] {
  const vectors: Array<{
    id: string;
    title: string;
    expectedHex: string;
    build: () => Uint8Array;
    verifyPayload: (type: number, pl: Uint8Array) => { ok: boolean; detail: string };
  }> = [
    {
      id: '7.1',
      title: 'SET_PARAM: kp_yaw(0x0001) = 120.0',
      expectedHex: 'AA 55 06 02 01 00 00 00 F0 42 3B B7 5A',
      build: () => encodeSetParam(0x0001, 120.0),
      verifyPayload: (t, pl) => {
        const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
        const id = dv.getUint16(0, true);
        const val = dv.getFloat32(2, true);
        return { ok: t === MsgType.SET_PARAM && id === 0x0001 && val === 120.0, detail: `id=0x0001, val=${val}` };
      },
    },
    {
      id: '7.2',
      title: 'ACK 成功回读: kp_yaw = 120.0 (status=0)',
      expectedHex: 'AA 55 07 06 01 00 00 00 00 F0 42 40 B2 5A',
      build: () => encodeAck(0x0001, 0, 120.0),
      verifyPayload: (t, pl) => {
        const ack = parseAck(pl);
        return {
          ok: t === MsgType.ACK && !!ack && ack.refId === 0x0001 && ack.status === 0 && ack.value === 120.0,
          detail: ack ? `ref=0x0001, status=${ack.status}, val=${ack.value}` : 'decode failed',
        };
      },
    },
    {
      id: '7.3',
      title: 'ACK 超范围拒绝: kp_yaw 当前值 100.0 (status=2)',
      expectedHex: 'AA 55 07 06 01 00 02 00 00 C8 42 1A 88 5A',
      build: () => encodeAck(0x0001, 2, 100.0),
      verifyPayload: (t, pl) => {
        const ack = parseAck(pl);
        return {
          ok: t === MsgType.ACK && !!ack && ack.refId === 0x0001 && ack.status === 2 && ack.value === 100.0,
          detail: ack ? `ref=0x0001, status=${ack.status}, val=${ack.value}` : 'decode failed',
        };
      },
    },
    {
      id: '7.4',
      title: 'GET_PARAM: 读 kp_yaw(0x0001)',
      expectedHex: 'AA 55 02 03 01 00 06 00 5A',
      build: () => encodeGetParam(0x0001),
      verifyPayload: (t, pl) => {
        const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
        const id = dv.getUint16(0, true);
        return { ok: t === MsgType.GET_PARAM && id === 0x0001, detail: `id=0x0001` };
      },
    },
    {
      id: '7.5',
      title: 'GET_PARAMS: 空载荷同步全表',
      expectedHex: 'AA 55 00 04 04 04 5A',
      build: () => encodeGetParams(),
      verifyPayload: (t, pl) => ({
        ok: t === MsgType.GET_PARAMS && pl.length === 0,
        detail: `len=${pl.length}`,
      }),
    },
    {
      id: '7.6',
      title: 'CMD: PING',
      expectedHex: 'AA 55 05 08 01 00 00 00 00 0E 0C 5A',
      build: () => encodeCmd(CmdCode.PING, 0),
      verifyPayload: (t, pl) => ({
        ok: t === MsgType.CMD && pl[0] === 1,
        detail: `cmd=${pl[0]} (PING)`,
      }),
    },
    {
      id: '7.7',
      title: 'CMD: ZERO 全部轴 (arg=0)',
      expectedHex: 'AA 55 05 08 02 00 00 00 00 0F 0F 5A',
      build: () => encodeCmd(CmdCode.ZERO, 0),
      verifyPayload: (t, pl) => ({
        ok: t === MsgType.CMD && pl[0] === 2,
        detail: `cmd=${pl[0]} (ZERO)`,
      }),
    },
    {
      id: '7.8',
      title: 'SET_PARAM: mode(0x0042) = 2 (MANUAL)',
      expectedHex: 'AA 55 06 02 42 00 00 00 00 40 8A 06 5A',
      build: () => encodeSetParam(0x0042, 2.0),
      verifyPayload: (t, pl) => {
        const dv = new DataView(pl.buffer, pl.byteOffset, pl.byteLength);
        return {
          ok: t === MsgType.SET_PARAM && dv.getUint16(0, true) === 0x0042 && dv.getFloat32(2, true) === 2,
          detail: `mode=${dv.getFloat32(2, true)}`,
        };
      },
    },
    {
      id: '7.9',
      title: 'VISION: ts=1000, ex=0.25, ey=-0.1, vx=0.5, vy=0, flags=1',
      expectedHex: 'AA 55 15 01 E8 03 00 00 00 00 80 3E CD CC CC BD 00 00 00 3F 00 00 00 00 01 21 0F 5A',
      build: () => encodeVision({ tsMs: 1000, ex: 0.25, ey: -0.1, vx: 0.5, vy: 0, flags: 1 }),
      verifyPayload: (t, pl) => {
        const v = parseVision(pl);
        const ok =
          t === MsgType.VISION &&
          !!v &&
          v.tsMs === 1000 &&
          Math.abs(v.ex - 0.25) < 1e-5 &&
          Math.abs(v.ey - -0.1) < 1e-5 &&
          Math.abs(v.vx - 0.5) < 1e-5 &&
          v.flags === 1;
        return {
          ok,
          detail: v ? `ts=${v.tsMs}, ex=${v.ex.toFixed(2)}, ey=${v.ey.toFixed(2)}, vx=${v.vx.toFixed(2)}` : 'decode failed',
        };
      },
    },
    {
      id: '7.10',
      title: 'TELEMETRY: t=123456ms, yaw=10°, pitch=-5°, tgt=(14,-3.5)°',
      expectedHex:
        'AA 55 38 07 40 E2 01 00 01 01 01 1E 00 00 80 3E CD CC CC BD 00 00 00 3F 00 00 00 00 00 00 20 41 00 00 A0 C0 00 00 F0 40 00 00 20 C0 00 00 70 41 00 00 80 C0 00 00 60 41 00 00 60 C0 25 D3 5A',
      build: () =>
        encodeTelemetry({
          t: 123456,
          mode: 1,
          enable: 1,
          flags: 1,
          fps: 30,
          ex: 0.25,
          ey: -0.1,
          vx: 0.5,
          vy: 0,
          yaw: 10,
          pitch: -5,
          errYaw: 7.5,
          errPitch: -2.5,
          outYaw: 15,
          outPitch: -4,
          tgtYaw: 14,
          tgtPitch: -3.5,
        }),
      verifyPayload: (t, pl) => {
        const tm = parseTelemetry(pl);
        const ok =
          t === MsgType.TELEMETRY &&
          !!tm &&
          tm.t === 123456 &&
          tm.fps === 30 &&
          Math.abs(tm.yaw - 10) < 1e-5 &&
          Math.abs(tm.pitch - -5) < 1e-5 &&
          Math.abs(tm.tgtYaw - 14) < 1e-5 &&
          Math.abs(tm.tgtPitch - -3.5) < 1e-5;
        return {
          ok,
          detail: tm ? `t=${tm.t}ms, yaw=${tm.yaw}°, pitch=${tm.pitch}°, tgt=(${tm.tgtYaw},${tm.tgtPitch})°` : 'decode failed',
        };
      },
    },
  ];

  return vectors.map((vec) => {
    const built = vec.build();
    const actualHex = toHex(built);
    const encodeOk = actualHex === vec.expectedHex;

    // Test stream parser with leading noise + byte-by-byte fragmented delivery
    let parsedType = -1;
    let parsedPl: Uint8Array | null = null;
    const parser = makeParser({
      onFrame: (t, pl) => {
        parsedType = t;
        parsedPl = pl;
      },
    });
    const specBytes = fromHex(vec.expectedHex);
    // Inject garbage + stray 0xAA before valid frame, feed in 3-byte chunks
    const stream = new Uint8Array(3 + specBytes.length);
    stream[0] = 0x12;
    stream[1] = 0xaa;
    stream[2] = 0xaa;
    stream.set(specBytes, 3);
    for (let off = 0; off < stream.length; off += 3) {
      parser.feed(stream.subarray(off, Math.min(off + 3, stream.length)));
    }

    let parseOk = false;
    let detail = '未解析到帧';
    if (parsedPl) {
      const check = vec.verifyPayload(parsedType, parsedPl);
      parseOk = check.ok;
      detail = check.detail;
    }

    return {
      id: vec.id,
      title: vec.title,
      expectedHex: vec.expectedHex,
      actualHex,
      encodeOk,
      parseOk,
      detail,
    };
  });
}
