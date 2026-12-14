import React, { useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { MSG_TYPE_NAMES, MsgType } from '../protocol/codec';
import { PARAMS_SCHEMA, formatParamId } from '../protocol/params';

export interface LogEntry {
  id: number;
  time: string;
  level: 'info' | 'text' | 'ack' | 'warn' | 'error';
  source: string;
  message: string;
}

export interface RawFrameEntry {
  id: number;
  time: string;
  dir: 'TX' | 'RX';
  type: number;
  hex: string;
  len: number;
}

interface ConsoleLogPanelProps {
  connected: boolean;
  logs: LogEntry[];
  rawFrames: RawFrameEntry[];
  onClearLogs: () => void;
  onClearRaw: () => void;
  onSetParamRaw: (id: number, value: number) => void;
  onGetParamRaw: (id: number) => void;
}

export const ConsoleLogPanel: React.FC<ConsoleLogPanelProps> = ({
  connected,
  logs,
  rawFrames,
  onClearLogs,
  onClearRaw,
  onSetParamRaw,
  onGetParamRaw,
}) => {
  const [hideTelemetry, setHideTelemetry] = useState(true);
  const [manualId, setManualId] = useState<number>(0x0001);
  const [manualVal, setManualVal] = useState<string>('120.0');

  const visibleRaw = hideTelemetry
    ? rawFrames.filter((f) => f.type !== MsgType.TELEMETRY)
    : rawFrames;

  const levelColor: Record<LogEntry['level'], string> = {
    info: 'text-slate-300',
    text: 'text-cyan-300',
    ack: 'text-emerald-300',
    warn: 'text-amber-300',
    error: 'text-rose-400',
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* Left: MCU TEXT Terminal & Event Log + Manual Raw Param Tester */}
      <div className="flex flex-col gap-4">
        <section className="bg-[#121620] border border-[#1F2636] rounded-md overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-3 py-2 border-b border-[#1F2636] bg-[#0F131C]">
            <div>
              <h3 className="text-xs font-semibold text-slate-200">MCU 文本横幅 (TEXT 0x09) 与事件日志</h3>
              <p className="text-[11px] text-slate-500">显示固件上电横幅、ACK 回读确认、超范围回滚及指令反馈</p>
            </div>
            <button
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-400 hover:text-slate-200 border border-[#252E42] rounded cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>清空</span>
            </button>
          </div>

          <div className="h-[360px] overflow-y-auto p-3 bg-[#0B0E14] font-mono text-xs space-y-1.5">
            {logs.length === 0 ? (
              <div className="text-slate-500">暂无日志 · 连接串口后将自动发送 GET_PARAMS 并接收 MCU 输出</div>
            ) : (
              logs.map((entry) => (
                <div key={entry.id} className="flex gap-2 leading-relaxed">
                  <span className="text-slate-600 shrink-0 tabular-nums">{entry.time}</span>
                  <span className="text-slate-500 shrink-0 w-12">[{entry.source}]</span>
                  <span className={`${levelColor[entry.level]} break-all`}>{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Manual SET_PARAM / Out-of-range Tester */}
        <section className="bg-[#121620] border border-[#1F2636] rounded-md p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">单帧读写测试（支持越界 ACK status=2 验证）</h3>
            <span className="text-[11px] text-slate-500">不经滑条限幅，直接发送原始 float32</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={manualId}
              onChange={(e) => setManualId(Number(e.target.value))}
              aria-label="选择测试参数"
              className="px-2.5 py-1.5 text-xs font-mono bg-[#0B0E14] border border-[#252E42] rounded text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              {PARAMS_SCHEMA.map((p) => (
                <option key={p.id} value={p.id}>
                  {formatParamId(p.id)} {p.name} ({p.min}..{p.max})
                </option>
              ))}
            </select>
            <input
              type="text"
              inputMode="decimal"
              value={manualVal}
              onChange={(e) => setManualVal(e.target.value)}
              className="w-28 px-2.5 py-1.5 text-xs font-mono bg-[#0B0E14] border border-[#252E42] rounded text-slate-100 focus:border-cyan-500 focus:outline-none"
              placeholder="float32 值"
            />
            <button
              type="button"
              disabled={!connected}
              onClick={() => {
                const v = parseFloat(manualVal);
                if (Number.isFinite(v)) onSetParamRaw(manualId, v);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded cursor-pointer disabled:opacity-45"
            >
              <Send className="w-3.5 h-3.5" />
              <span>发 SET_PARAM</span>
            </button>
            <button
              type="button"
              disabled={!connected}
              onClick={() => onGetParamRaw(manualId)}
              className="px-3 py-1.5 text-xs font-medium bg-[#171D2B] hover:bg-[#1E2638] border border-[#263046] text-slate-200 rounded cursor-pointer disabled:opacity-45"
            >
              发 GET_PARAM
            </button>
            <button
              type="button"
              disabled={!connected}
              onClick={() => onSetParamRaw(0x0001, 9999)}
              className="px-2.5 py-1.5 text-xs font-mono text-amber-300 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 rounded cursor-pointer disabled:opacity-45"
            >
              测试越界 (kp_yaw=9999)
            </button>
          </div>
        </section>
      </div>

      {/* Right: Raw TX / RX Hex Frame Monitor */}
      <section className="bg-[#121620] border border-[#1F2636] rounded-md overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-3 py-2 border-b border-[#1F2636] bg-[#0F131C]">
          <div>
            <h3 className="text-xs font-semibold text-slate-200">原始二进制帧监视器 (AA 55 ... 5A)</h3>
            <p className="text-[11px] text-slate-500">按帧展示小端载荷与 CK_A / CK_B 校验字节</p>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideTelemetry}
                onChange={(e) => setHideTelemetry(e.target.checked)}
                className="accent-cyan-500"
              />
              <span>隐藏 50Hz TELEMETRY</span>
            </label>
            <button
              type="button"
              onClick={onClearRaw}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-400 hover:text-slate-200 border border-[#252E42] rounded cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>清空</span>
            </button>
          </div>
        </div>

        <div className="h-[465px] overflow-y-auto p-3 bg-[#0B0E14] font-mono text-[11px] space-y-2">
          {visibleRaw.length === 0 ? (
            <div className="text-slate-500">暂无符合筛选条件的二进制帧</div>
          ) : (
            visibleRaw.map((f) => (
              <div key={f.id} className="border-b border-[#141A26] pb-1.5">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="text-slate-600 tabular-nums">{f.time}</span>
                  <span className={f.dir === 'TX' ? 'text-amber-400 font-semibold' : 'text-cyan-400 font-semibold'}>
                    {f.dir}
                  </span>
                  <span className="text-slate-200">
                    {MSG_TYPE_NAMES[f.type] ?? `0x${f.type.toString(16)}`}
                  </span>
                  <span className="text-slate-500">{f.len} B</span>
                </div>
                <div className="text-slate-400 break-all leading-relaxed">{f.hex}</div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
