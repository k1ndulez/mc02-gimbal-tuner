import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Cpu,
  OctagonAlert,
  Plug,
  RefreshCw,
  Unplug,
  WifiOff,
  X,
} from 'lucide-react';
import { ConsoleLogPanel, LogEntry, RawFrameEntry } from './components/ConsoleLogPanel';
import { FullParamsTable } from './components/FullParamsTable';
import { Oscilloscope } from './components/Oscilloscope';
import { ParamControlPanel, ParamSyncState } from './components/ParamControlPanel';
import { ProtocolVerifier } from './components/ProtocolVerifier';
import { VisionReticle } from './components/VisionReticle';
import {
  ACK_STATUS_TEXT,
  AckFrame,
  AckStatus,
  CMD_NAMES,
  CmdCode,
  DEFAULT_BAUD_RATE,
  MsgType,
  TelemetryFrame,
  encodeCmd,
  encodeGetParam,
  encodeGetParams,
  encodeSetParam,
  toHex,
} from './protocol/codec';
import {
  MODE_META,
  PARAM_BY_ID,
  PARAM_IDS,
  PARAMS_SCHEMA,
  createDefaultParamsMap,
  formatParamId,
} from './protocol/params';
import { ConnectionKind, GimbalTransport, isWebSerialSupported } from './protocol/serialManager';

type ViewTab = 'workbench' | 'params' | 'console' | 'verify';

interface ToastMessage {
  id: number;
  tone: 'error' | 'warn' | 'info' | 'ok';
  text: string;
}

const MAX_TELEM_SAMPLES = 2200; // ~44s at 50Hz
const MAX_LOGS = 200;
const MAX_RAW_FRAMES = 180;
const THROTTLE_MS = 100;

function nowTimeStr(): string {
  const d = new Date();
  return `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

export default function App() {
  const [activeView, setActiveView] = useState<ViewTab>('workbench');
  const [connKind, setConnKind] = useState<ConnectionKind>('disconnected');
  const [portLabel, setPortLabel] = useState<string>('未连接');
  const [simVisionDrop, setSimVisionDrop] = useState<boolean>(false);

  const [params, setParams] = useState<Record<number, number>>(() => createDefaultParamsMap());
  const [syncStates, setSyncStates] = useState<Record<number, ParamSyncState>>({});
  const [latestFrame, setLatestFrame] = useState<TelemetryFrame | null>(null);
  const [telemHz, setTelemHz] = useState<number>(0);
  const [rxFrames, setRxFrames] = useState<number>(0);
  const [parseErrors, setParseErrors] = useState<number>(0);
  const [pingInfo, setPingInfo] = useState<{ rttMs: number; uptimeMs: number } | null>(null);

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [rawFrames, setRawFrames] = useState<RawFrameEntry[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // High-frequency refs (avoid 50Hz React re-renders)
  const transportRef = useRef<GimbalTransport | null>(null);
  const telemetryBufferRef = useRef<TelemetryFrame[]>([]);
  const latestFrameRef = useRef<TelemetryFrame | null>(null);
  const rxCountRef = useRef<number>(0);
  const parseErrRef = useRef<number>(0);
  const hzTimestampsRef = useRef<number[]>([]);
  const logIdRef = useRef<number>(1);
  const rawIdRef = useRef<number>(1);
  const pingSentAtRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Per-parameter 100ms throttle map (§8.4)
  const throttleTimersRef = useRef<Record<number, number>>({});
  const pendingValuesRef = useRef<Record<number, number>>({});
  const lastSentAtRef = useRef<Record<number, number>>({});

  const showToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    setToast({ id: Date.now(), tone, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const appendLog = useCallback((level: LogEntry['level'], source: string, message: string) => {
    const entry: LogEntry = {
      id: logIdRef.current++,
      time: nowTimeStr(),
      level,
      source,
      message,
    };
    setLogs((prev) => {
      const next = [entry, ...prev];
      return next.length > MAX_LOGS ? next.slice(0, MAX_LOGS) : next;
    });
  }, []);

  const sendSetParamNow = useCallback(async (id: number, value: number) => {
    const t = transportRef.current;
    if (!t || t.getConnectionKind() === 'disconnected') return;
    lastSentAtRef.current[id] = performance.now();
    setSyncStates((prev) => ({
      ...prev,
      [id]: { status: 'pending', ts: Date.now() },
    }));
    await t.sendFrame(MsgType.SET_PARAM, encodeSetParam(id, value));
  }, []);

  const handleSetParam = useCallback(
    (id: number, value: number, immediate = false) => {
      // Optimistically update local slider/input for zero-latency responsiveness
      setParams((prev) => ({ ...prev, [id]: value }));

      const existingTimer = throttleTimersRef.current[id];
      if (immediate) {
        if (existingTimer) {
          window.clearTimeout(existingTimer);
          delete throttleTimersRef.current[id];
        }
        delete pendingValuesRef.current[id];
        void sendSetParamNow(id, value);
        return;
      }

      const now = performance.now();
      const lastSent = lastSentAtRef.current[id] ?? 0;
      const elapsed = now - lastSent;

      if (elapsed >= THROTTLE_MS) {
        if (existingTimer) {
          window.clearTimeout(existingTimer);
          delete throttleTimersRef.current[id];
        }
        void sendSetParamNow(id, value);
      } else {
        pendingValuesRef.current[id] = value;
        if (!existingTimer) {
          throttleTimersRef.current[id] = window.setTimeout(() => {
            delete throttleTimersRef.current[id];
            const latestVal = pendingValuesRef.current[id];
            delete pendingValuesRef.current[id];
            if (latestVal !== undefined) {
              void sendSetParamNow(id, latestVal);
            }
          }, THROTTLE_MS - elapsed);
        }
      }
    },
    [sendSetParamNow],
  );

  const handleGetParam = useCallback(async (id: number) => {
    const t = transportRef.current;
    if (!t || t.getConnectionKind() === 'disconnected') return;
    await t.sendFrame(MsgType.GET_PARAM, encodeGetParam(id));
  }, []);

  const handleSyncAllParams = useCallback(async () => {
    const t = transportRef.current;
    if (!t || t.getConnectionKind() === 'disconnected') return;
    appendLog('info', 'HOST', '发送 GET_PARAMS (0x04) 请求同步全部 36 项参数');
    await t.sendFrame(MsgType.GET_PARAMS, encodeGetParams());
  }, [appendLog]);

  const handleSendCmd = useCallback(
    async (cmd: CmdCode, arg = 0) => {
      const t = transportRef.current;
      if (!t || t.getConnectionKind() === 'disconnected') return;
      if (cmd === CmdCode.PING) {
        pingSentAtRef.current = performance.now();
      }
      appendLog('info', 'CMD', `发送 ${CMD_NAMES[cmd] ?? cmd} (arg=${arg})`);
      await t.sendFrame(MsgType.CMD, encodeCmd(cmd, arg));
    },
    [appendLog],
  );

  const handleEmergencyStop = useCallback(() => {
    const t = transportRef.current;
    if (!t || t.getConnectionKind() === 'disconnected') return;
    handleSetParam(PARAM_IDS.ENABLE, 0, true);
    appendLog('warn', 'E-STOP', '已触发急停：下发 SET_PARAM enable(0x0041) = 0');
    showToast('warn', '已触发急停（enable = 0），电机输出已停止下发');
  }, [handleSetParam, appendLog, showToast]);

  const handleBatchApply = useCallback(
    async (values: Record<number, number>, onProgress: (done: number, total: number) => void) => {
      const t = transportRef.current;
      if (!t || t.getConnectionKind() === 'disconnected') return;
      const entries = PARAMS_SCHEMA.filter((def) => values[def.id] !== undefined);
      let done = 0;
      for (const def of entries) {
        const val = def.isInt ? Math.round(values[def.id]) : values[def.id];
        await sendSetParamNow(def.id, val);
        done++;
        onProgress(done, entries.length);
        await new Promise((r) => setTimeout(r, 18));
      }
      appendLog('ack', 'PRESET', `已批量下发 ${done} 项参数至 MCU`);
      showToast('ok', `已将 ${done} 项方案参数写入 MCU`);
    },
    [sendSetParamNow, appendLog, showToast],
  );

  // Initialize GimbalTransport once
  useEffect(() => {
    const transport = new GimbalTransport({
      onStatusChange: (kind, label) => {
        setConnKind(kind);
        setPortLabel(label);
        if (kind === 'disconnected') {
          setSimVisionDrop(false);
          setPingInfo(null);
          appendLog('info', 'LINK', '连接已断开');
        } else {
          telemetryBufferRef.current = [];
          latestFrameRef.current = null;
          setLatestFrame(null);
          rxCountRef.current = 0;
          parseErrRef.current = 0;
          setRxFrames(0);
          setParseErrors(0);
          appendLog('info', 'LINK', `链路已建立：${label}，自动同步全表参数`);
        }
      },
      onTelemetry: (frame) => {
        rxCountRef.current++;
        latestFrameRef.current = frame;
        const buf = telemetryBufferRef.current;
        buf.push(frame);
        if (buf.length > MAX_TELEM_SAMPLES) {
          buf.splice(0, buf.length - MAX_TELEM_SAMPLES);
        }
        const now = frame.rxTime;
        const tsArr = hzTimestampsRef.current;
        tsArr.push(now);
        while (tsArr.length > 0 && now - tsArr[0] > 1000) {
          tsArr.shift();
        }
      },
      onParams: (snapshot) => {
        const count = Object.keys(snapshot).length;
        setParams((prev) => ({ ...prev, ...snapshot }));
        const nowTs = Date.now();
        setSyncStates((prev) => {
          const next = { ...prev };
          for (const idStr of Object.keys(snapshot)) {
            next[Number(idStr)] = { status: 'synced', ts: nowTs };
          }
          return next;
        });
        appendLog('ack', 'PARAMS', `已同步 MCU 全部参数快照（共 ${count} 项）`);
        showToast('ok', `已同步 MCU 参数快照（${count} 项）`);
      },
      onAck: (ack: AckFrame) => {
        if (ack.refId >= 0xf000) {
          const cmdCode = ack.refId & 0x0fff;
          const cmdName = CMD_NAMES[cmdCode] ?? `0x${cmdCode.toString(16)}`;
          if (ack.status === AckStatus.OK) {
            if (cmdCode === CmdCode.PING) {
              const rtt =
                pingSentAtRef.current !== null ? Math.max(0.1, performance.now() - pingSentAtRef.current) : 0;
              pingSentAtRef.current = null;
              setPingInfo({ rttMs: rtt, uptimeMs: ack.value });
              appendLog('ack', 'PING', `ACK OK · RTT ${rtt.toFixed(1)} ms · MCU 运行时间 ${Math.round(ack.value)} ms`);
            } else if (cmdCode === CmdCode.DEFAULTS) {
              appendLog('ack', 'CMD', 'DEFAULTS 执行成功，重新拉取 GET_PARAMS...');
              showToast('ok', '固件参数已恢复默认，正在重新同步');
              void transport.sendFrame(MsgType.GET_PARAMS, encodeGetParams());
            } else {
              appendLog('ack', 'CMD', `${cmdName} 执行成功 (ACK 0x${ack.refId.toString(16).toUpperCase()})`);
              showToast('ok', `指令 ${cmdName} 执行成功`);
            }
          } else {
            const errText = ACK_STATUS_TEXT[ack.status] ?? `status=${ack.status}`;
            appendLog('error', 'CMD', `${cmdName} 失败：${errText}`);
            showToast('error', `指令 ${cmdName} 失败：${errText}`);
          }
          return;
        }

        // Parameter ACK (§4.2 & §4.3)
        const def = PARAM_BY_ID[ack.refId];
        const name = def ? `${def.name}(${formatParamId(ack.refId)})` : formatParamId(ack.refId);

        if (ack.status === AckStatus.OK) {
          setParams((prev) => ({ ...prev, [ack.refId]: ack.value }));
          setSyncStates((prev) => ({ ...prev, [ack.refId]: { status: 'ok', ts: Date.now() } }));
          appendLog('ack', 'ACK', `${name} = ${def?.isInt ? Math.round(ack.value) : ack.value.toFixed(3)} (生效回读)`);
        } else if (ack.status === AckStatus.OUT_OF_RANGE) {
          // §4.2 & §8.4: Roll back to MCU's current value and alert operator
          setParams((prev) => ({ ...prev, [ack.refId]: ack.value }));
          setSyncStates((prev) => ({ ...prev, [ack.refId]: { status: 'error', ts: Date.now() } }));
          const msg = `${name} 超出合法范围（status=2），已回滚为 MCU 当前值 ${ack.value}`;
          appendLog('warn', 'ACK', msg);
          showToast('warn', msg);
        } else {
          const errText = ACK_STATUS_TEXT[ack.status] ?? `status=${ack.status}`;
          setSyncStates((prev) => ({ ...prev, [ack.refId]: { status: 'error', ts: Date.now() } }));
          appendLog('error', 'ACK', `${name} 失败：${errText}`);
          showToast('error', `${name} 写入失败：${errText}`);
        }
      },
      onText: (text) => {
        appendLog('text', 'TEXT', text);
      },
      onVision: () => {
        // Vision frames observed on shared bus are counted cleanly via raw frame log
      },
      onRawFrame: (dir, type, raw) => {
        const entry: RawFrameEntry = {
          id: rawIdRef.current++,
          time: nowTimeStr(),
          dir,
          type,
          hex: toHex(raw),
          len: raw.length,
        };
        setRawFrames((prev) => {
          const next = [entry, ...prev];
          return next.length > MAX_RAW_FRAMES ? next.slice(0, MAX_RAW_FRAMES) : next;
        });
      },
      onParseError: (reason) => {
        parseErrRef.current++;
        appendLog('warn', 'CRC', reason === 'checksum' ? '校验和 CK_A/CK_B 不符，已丢弃残帧' : '帧尾非 0x5A，重新搜头');
      },
      onErrorMessage: (message) => {
        appendLog('error', 'PORT', message);
        showToast('error', message);
      },
    });

    transportRef.current = transport;

    // 16Hz UI readout sync loop (keeps text/reticle crisp without 50Hz React churn)
    const uiTimer = window.setInterval(() => {
      if (latestFrameRef.current) {
        setLatestFrame(latestFrameRef.current);
      }
      setRxFrames(rxCountRef.current);
      setParseErrors(parseErrRef.current);
      const now = performance.now();
      const tsArr = hzTimestampsRef.current;
      while (tsArr.length > 0 && now - tsArr[0] > 1000) {
        tsArr.shift();
      }
      setTelemHz(tsArr.length);
    }, 65);

    return () => {
      window.clearInterval(uiTimer);
      Object.values(throttleTimersRef.current).forEach((id) => window.clearTimeout(id));
      void transport.disconnect();
    };
  }, [appendLog, showToast]);

  // Global keyboard E-STOP shortcut: Escape when connected and not editing an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (connKind !== 'disconnected') {
        e.preventDefault();
        handleEmergencyStop();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [connKind, handleEmergencyStop]);

  const connected = connKind !== 'disconnected';
  const liveMode = latestFrame ? latestFrame.mode : Math.round(params[PARAM_IDS.MODE] ?? 1);
  const liveEnable = latestFrame ? latestFrame.enable === 1 : Math.round(params[PARAM_IDS.ENABLE] ?? 1) === 1;
  const visionOk = latestFrame ? (latestFrame.flags & 0x01) !== 0 : false;
  const visionCoasting = latestFrame ? (latestFrame.flags & 0x02) !== 0 : false;

  const handleToggleSerial = async () => {
    const t = transportRef.current;
    if (!t) return;
    if (connKind !== 'disconnected') {
      await t.disconnect();
    } else {
      await t.connectSerial(DEFAULT_BAUD_RATE);
    }
  };

  const handleToggleSimulator = async () => {
    const t = transportRef.current;
    if (!t) return;
    if (connKind === 'sim') {
      await t.disconnect();
    } else {
      await t.connectSimulator();
    }
  };

  const handleToggleSimVisionDrop = () => {
    const next = !simVisionDrop;
    setSimVisionDrop(next);
    transportRef.current?.setSimulatorVisionDrop(next);
    appendLog('info', 'SIM', next ? '模拟视觉断流（观察 300ms 滑行 → 1000ms 超时停机）' : '模拟恢复视觉供帧');
  };

  const webSerialOk = isWebSerialSupported();

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0E14] text-slate-100">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 px-4 lg:px-6 h-14 border-b border-[#1F2636] bg-[#0B0E14]/95 backdrop-blur-sm">
        {/* Zone 1: Single-line Brand Title */}
        <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          MC02 云台调参台
        </span>

        {/* Zone 2: 4 Concise Single-Line Nav Links */}
        <nav className="flex items-center gap-5 lg:gap-7 overflow-x-auto text-sm font-medium">
          {(
            [
              { id: 'workbench', label: '波形与调参' },
              { id: 'params', label: '全参数表' },
              { id: 'console', label: '串口日志' },
              { id: 'verify', label: '协议校验' },
            ] as Array<{ id: ViewTab; label: string }>
          ).map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action Button */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => void handleToggleSerial()}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              connected
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600'
                : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
            }`}
          >
            {connected ? <Unplug className="w-3.5 h-3.5" /> : <Plug className="w-3.5 h-3.5" />}
            <span>{connected ? '断开连接' : '连接串口 460800'}</span>
          </button>
        </div>
      </header>

      {/* Workspace Telemetry & Safety Ribbon (below header) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 lg:px-6 py-2.5 border-b border-[#1F2636] bg-[#0F131C]">
        {/* Unboxed Text-First Live Telemetry Metadata */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
          <span
            className={
              connKind === 'serial'
                ? 'text-emerald-400 font-semibold'
                : connKind === 'sim'
                  ? 'text-cyan-300 font-semibold'
                  : 'text-slate-400'
            }
          >
            {connKind === 'serial'
              ? `● 串口已连 (${portLabel})`
              : connKind === 'sim'
                ? `● 仿真模式 (${portLabel})`
                : '○ 串口未连接 · 460800 8N1'}
          </span>

          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>

          <span className="text-slate-300">
            模式 <strong className="text-cyan-300">{MODE_META[liveMode]?.name ?? liveMode}</strong>
          </span>

          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>

          <span className={liveEnable ? 'text-emerald-400' : 'text-rose-400 font-semibold'}>
            {liveEnable ? '● 输出使能' : '✖ 输出已停 (enable=0)'}
          </span>

          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>

          <span
            className={
              !latestFrame
                ? 'text-slate-500'
                : visionOk
                  ? 'text-emerald-400'
                  : visionCoasting
                    ? 'text-amber-400'
                    : 'text-rose-400'
            }
          >
            {!latestFrame
              ? '视觉 —'
              : visionOk
                ? `视觉正常 ${latestFrame.fps}fps`
                : visionCoasting
                  ? '视觉滑行 COAST'
                  : '视觉断流 TIMEOUT'}
          </span>
        </div>

        {/* Workspace Secondary Utilities + Safety E-STOP */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleToggleSimulator()}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              connKind === 'sim'
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                : 'border-[#263046] bg-[#171D2B] text-slate-200 hover:bg-[#1E2638]'
            }`}
          >
            <Cpu className="w-3.5 h-3.5 text-cyan-400" />
            <span>{connKind === 'sim' ? '退出虚拟 MCU' : '虚拟 MCU 仿真'}</span>
          </button>

          {connKind === 'sim' && (
            <button
              type="button"
              onClick={handleToggleSimVisionDrop}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                simVisionDrop
                  ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                  : 'border-[#263046] bg-[#171D2B] text-slate-300 hover:bg-[#1E2638]'
              }`}
            >
              <WifiOff className="w-3.5 h-3.5" />
              <span>{simVisionDrop ? '恢复模拟视觉' : '模拟丢目标'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={!connected}
            onClick={() => void handleSyncAllParams()}
            title="发送 GET_PARAMS (0x04) 重新同步 36 项参数"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[#263046] bg-[#171D2B] text-slate-200 hover:bg-[#1E2638] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>同步参数</span>
          </button>

          <button
            type="button"
            disabled={!connected}
            onClick={handleEmergencyStop}
            title="急停：立即发送 SET enable=0（快捷键 Esc）"
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold tracking-wide rounded bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white border border-rose-400/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
          >
            <OctagonAlert className="w-4 h-4" />
            <span>急停 E-STOP</span>
          </button>
        </div>
      </div>

      {/* Browser Compatibility Notice (only when disconnected & WebSerial unsupported) */}
      {!webSerialOk && !connected && (
        <div className="px-4 lg:px-6 py-2 bg-amber-500/10 border-b border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>
              当前环境未检测到 WebSerial API（需 Chrome / Edge 桌面端及 HTTPS/localhost 独立页面）。可直接点击右上「虚拟 MCU 仿真」完整体验协议与波形联调。
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleToggleSimulator()}
            className="px-3 py-1 text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 rounded text-amber-100 cursor-pointer whitespace-nowrap"
          >
            立即启动虚拟 MCU 仿真
          </button>
        </div>
      )}

      {/* Main Workspace Content */}
      <main className="flex-1 w-full max-w-[1680px] mx-auto p-4 lg:p-5">
        {activeView === 'workbench' && (
          <div className="grid grid-cols-1 lg:grid-cols-[390px_1fr] xl:grid-cols-[410px_1fr] gap-4 items-start">
            {/* Left Column: Mode + Grouped Parameter Sliders + Quick Commands */}
            <ParamControlPanel
              connected={connected}
              params={params}
              syncStates={syncStates}
              onSetParam={handleSetParam}
              onSendCmd={(cmd, arg) => void handleSendCmd(cmd, arg)}
              pingInfo={pingInfo}
            />

            {/* Right Column: Oscilloscope + Vision Reticle + Live Event Feed */}
            <div className="flex flex-col gap-4 min-w-0">
              <Oscilloscope
                bufferRef={telemetryBufferRef}
                latestFrame={latestFrame}
                onClear={() => {
                  telemetryBufferRef.current = [];
                }}
                telemHz={telemHz}
                rxFrames={rxFrames}
                parseErrors={parseErrors}
              />

              <VisionReticle latestFrame={latestFrame} params={params} />

              {/* Compact Recent MCU TEXT & ACK Feed */}
              <section className="bg-[#121620] border border-[#1F2636] rounded-md overflow-hidden">
                <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#1F2636] bg-[#0F131C]">
                  <span className="text-xs font-semibold text-slate-300">最近串口事件与 TEXT 横幅</span>
                  <button
                    type="button"
                    onClick={() => setActiveView('console')}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer"
                  >
                    查看完整日志与原始帧 →
                  </button>
                </div>
                <div className="h-[116px] overflow-y-auto px-3 py-2 bg-[#0B0E14] font-mono text-[11px] space-y-1">
                  {logs.length === 0 ? (
                    <div className="text-slate-500">
                      连接 STM32 USART1 (460800 8N1) 后将自动发送 GET_PARAMS 并接收 50Hz 遥测与上电横幅
                    </div>
                  ) : (
                    logs.slice(0, 12).map((entry) => (
                      <div key={entry.id} className="flex gap-2">
                        <span className="text-slate-600 shrink-0 tabular-nums">{entry.time}</span>
                        <span className="text-slate-500 shrink-0 w-12">[{entry.source}]</span>
                        <span
                          className={`truncate ${
                            entry.level === 'text'
                              ? 'text-cyan-300'
                              : entry.level === 'ack'
                                ? 'text-emerald-300'
                                : entry.level === 'warn'
                                  ? 'text-amber-300'
                                  : entry.level === 'error'
                                    ? 'text-rose-400'
                                    : 'text-slate-300'
                          }`}
                        >
                          {entry.message}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        {activeView === 'params' && (
          <FullParamsTable
            connected={connected}
            params={params}
            onSetParam={handleSetParam}
            onGetParam={(id) => void handleGetParam(id)}
            onSyncAll={() => void handleSyncAllParams()}
            onBatchApply={handleBatchApply}
          />
        )}

        {activeView === 'console' && (
          <ConsoleLogPanel
            connected={connected}
            logs={logs}
            rawFrames={rawFrames}
            onClearLogs={() => setLogs([])}
            onClearRaw={() => setRawFrames([])}
            onSetParamRaw={(id, val) => void sendSetParamNow(id, val)}
            onGetParamRaw={(id) => void handleGetParam(id)}
          />
        )}

        {activeView === 'verify' && <ProtocolVerifier />}
      </main>

      {/* Non-blocking Floating Notification Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-50 max-w-md flex items-center gap-2.5 px-3.5 py-2.5 rounded border text-xs shadow-lg ${
            toast.tone === 'error'
              ? 'bg-[#1D1216] border-rose-500/50 text-rose-200'
              : toast.tone === 'warn'
                ? 'bg-[#1F1A11] border-amber-500/50 text-amber-200'
                : toast.tone === 'ok'
                  ? 'bg-[#0F1E1A] border-emerald-500/50 text-emerald-200'
                  : 'bg-[#121824] border-cyan-500/50 text-cyan-100'
          }`}
        >
          <span className="flex-1 leading-relaxed">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="关闭提示"
            className="text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
