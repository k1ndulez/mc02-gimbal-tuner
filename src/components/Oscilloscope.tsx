import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Lock, Pause, Play, Trash2, Unlock } from 'lucide-react';
import { TelemetryFrame } from '../protocol/codec';

interface ChannelDef {
  key: keyof Pick<
    TelemetryFrame,
    'yaw' | 'tgtYaw' | 'errYaw' | 'outYaw' | 'pitch' | 'tgtPitch' | 'errPitch' | 'outPitch' | 'ex' | 'ey' | 'vx' | 'vy'
  >;
  label: string;
  unit: string;
  color: string;
  dashed?: boolean;
}

const ALL_CHANNELS: Record<ChannelDef['key'], ChannelDef> = {
  yaw: { key: 'yaw', label: 'yaw_deg', unit: '°', color: '#06B6D4' },
  tgtYaw: { key: 'tgtYaw', label: 'tgt_yaw', unit: '°', color: '#F59E0B', dashed: true },
  errYaw: { key: 'errYaw', label: 'err_yaw', unit: '°', color: '#F43F5E' },
  outYaw: { key: 'outYaw', label: 'out_yaw', unit: '°', color: '#10B981' },
  pitch: { key: 'pitch', label: 'pitch_deg', unit: '°', color: '#A78BFA' },
  tgtPitch: { key: 'tgtPitch', label: 'tgt_pitch', unit: '°', color: '#F59E0B', dashed: true },
  errPitch: { key: 'errPitch', label: 'err_pitch', unit: '°', color: '#FB7185' },
  outPitch: { key: 'outPitch', label: 'out_pitch', unit: '°', color: '#34D399' },
  ex: { key: 'ex', label: 'ex', unit: 'norm', color: '#06B6D4' },
  ey: { key: 'ey', label: 'ey', unit: 'norm', color: '#A78BFA' },
  vx: { key: 'vx', label: 'vx', unit: '1/s', color: '#F59E0B', dashed: true },
  vy: { key: 'vy', label: 'vy', unit: '1/s', color: '#84CC16', dashed: true },
};

interface PresetDef {
  id: string;
  label: string;
  channels: ChannelDef['key'][];
  minSpan: number;
}

const PRESETS: PresetDef[] = [
  { id: 'yaw_track', label: 'Yaw 跟踪', channels: ['yaw', 'tgtYaw'], minSpan: 10 },
  { id: 'yaw_ctrl', label: 'Yaw 误差/输出', channels: ['errYaw', 'outYaw'], minSpan: 10 },
  { id: 'pitch_track', label: 'Pitch 跟踪', channels: ['pitch', 'tgtPitch'], minSpan: 10 },
  { id: 'pitch_ctrl', label: 'Pitch 误差/输出', channels: ['errPitch', 'outPitch'], minSpan: 10 },
  { id: 'vision', label: '视觉 ex/vx', channels: ['ex', 'ey', 'vx', 'vy'], minSpan: 1.0 },
  { id: 'dual', label: '双轴全览', channels: ['yaw', 'tgtYaw', 'pitch', 'tgtPitch'], minSpan: 15 },
];

const TIME_WINDOWS = [5, 10, 20, 30] as const;

interface OscilloscopeProps {
  bufferRef: React.MutableRefObject<TelemetryFrame[]>;
  latestFrame: TelemetryFrame | null;
  onClear: () => void;
  telemHz: number;
  rxFrames: number;
  parseErrors: number;
}

export const Oscilloscope: React.FC<OscilloscopeProps> = ({
  bufferRef,
  latestFrame,
  onClear,
  telemHz,
  rxFrames,
  parseErrors,
}) => {
  const [presetId, setPresetId] = useState<string>('yaw_track');
  const [hiddenChannels, setHiddenChannels] = useState<Record<string, boolean>>({});
  const [windowSec, setWindowSec] = useState<number>(10);
  const [paused, setPaused] = useState<boolean>(false);
  const [lockedRange, setLockedRange] = useState<[number, number] | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const frozenSnapshotRef = useRef<TelemetryFrame[]>([]);
  const hoverXRef = useRef<number | null>(null);
  const lastAutoRangeRef = useRef<[number, number]>([-30, 30]);

  const activePreset = useMemo(
    () => PRESETS.find((p) => p.id === presetId) ?? PRESETS[0],
    [presetId],
  );

  const visibleChannels = useMemo(
    () => activePreset.channels.filter((k) => !hiddenChannels[k]).map((k) => ALL_CHANNELS[k]),
    [activePreset, hiddenChannels],
  );

  const togglePause = () => {
    setPaused((prev) => {
      if (!prev) {
        frozenSnapshotRef.current = bufferRef.current.slice();
      }
      return !prev;
    });
  };

  const toggleLockRange = () => {
    setLockedRange((prev) => (prev ? null : [...lastAutoRangeRef.current]));
  };

  const handleSelectPreset = (id: string) => {
    setPresetId(id);
    setHiddenChannels({});
    setLockedRange(null);
  };

  const toggleChannel = (key: ChannelDef['key']) => {
    setHiddenChannels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExportCsv = () => {
    const data = paused ? frozenSnapshotRef.current : bufferRef.current;
    if (data.length === 0) return;
    const header =
      't_ms,mode,enable,flags,fps,ex,ey,vx,vy,yaw_deg,pitch_deg,err_yaw,err_pitch,out_yaw,out_pitch,tgt_yaw,tgt_pitch';
    const rows = data.map((f) =>
      [
        f.t,
        f.mode,
        f.enable,
        f.flags,
        f.fps,
        f.ex.toFixed(5),
        f.ey.toFixed(5),
        f.vx.toFixed(5),
        f.vy.toFixed(5),
        f.yaw.toFixed(4),
        f.pitch.toFixed(4),
        f.errYaw.toFixed(4),
        f.errPitch.toFixed(4),
        f.outYaw.toFixed(4),
        f.outPitch.toFixed(4),
        f.tgtYaw.toFixed(4),
        f.tgtPitch.toFixed(4),
      ].join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mc02_telemetry_${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Compute live tracking stats over last 2 seconds
  const stats = useMemo(() => {
    const data = paused ? frozenSnapshotRef.current : bufferRef.current;
    if (data.length === 0) {
      return { yawRms: 0, yawPeak: 0, pitchRms: 0, pitchPeak: 0 };
    }
    const lastRx = data[data.length - 1].rxTime;
    let sqYaw = 0;
    let sqPitch = 0;
    let pkYaw = 0;
    let pkPitch = 0;
    let n = 0;
    for (let i = data.length - 1; i >= 0; i--) {
      const f = data[i];
      if (lastRx - f.rxTime > 2000) break;
      const dy = Math.abs(f.tgtYaw - f.yaw);
      const dp = Math.abs(f.tgtPitch - f.pitch);
      sqYaw += dy * dy;
      sqPitch += dp * dp;
      if (dy > pkYaw) pkYaw = dy;
      if (dp > pkPitch) pkPitch = dp;
      n++;
    }
    return {
      yawRms: n > 0 ? Math.sqrt(sqYaw / n) : 0,
      yawPeak: pkYaw,
      pitchRms: n > 0 ? Math.sqrt(sqPitch / n) : 0,
      pitchPeak: pkPitch,
    };
  }, [latestFrame, paused, bufferRef]);

  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (canvas && container) {
        const rect = container.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(200, Math.floor(rect.width));
        const h = Math.max(180, Math.floor(rect.height));

        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.floor(w * dpr);
          canvas.height = Math.floor(h * dpr);
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);

          // Background
          ctx.fillStyle = '#0D1119';
          ctx.fillRect(0, 0, w, h);

          const padLeft = 56;
          const padRight = 14;
          const padTop = 14;
          const padBottom = 26;
          const plotW = w - padLeft - padRight;
          const plotH = h - padTop - padBottom;

          const source = paused ? frozenSnapshotRef.current : bufferRef.current;
          const windowMs = windowSec * 1000;
          const endRx = source.length > 0 ? source[source.length - 1].rxTime : performance.now();
          const startRx = endRx - windowMs;

          // Collect slice in window
          let firstIdx = source.length;
          for (let i = source.length - 1; i >= 0; i--) {
            if (source[i].rxTime >= startRx) {
              firstIdx = i;
            } else {
              break;
            }
          }
          // Include one preceding sample for seamless left edge
          const sliceStart = Math.max(0, firstIdx - 1);

          // Compute Y bounds
          let yMin = Infinity;
          let yMax = -Infinity;
          if (lockedRange) {
            yMin = lockedRange[0];
            yMax = lockedRange[1];
          } else {
            for (let i = sliceStart; i < source.length; i++) {
              const f = source[i];
              for (let c = 0; c < visibleChannels.length; c++) {
                const v = f[visibleChannels[c].key];
                if (Number.isFinite(v)) {
                  if (v < yMin) yMin = v;
                  if (v > yMax) yMax = v;
                }
              }
            }
            if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
              yMin = -activePreset.minSpan / 2;
              yMax = activePreset.minSpan / 2;
            } else {
              const span = Math.max(yMax - yMin, activePreset.minSpan);
              const mid = (yMax + yMin) / 2;
              yMin = mid - span * 0.6;
              yMax = mid + span * 0.6;
            }
            lastAutoRangeRef.current = [yMin, yMax];
          }

          const ySpan = Math.max(1e-4, yMax - yMin);
          const toX = (rx: number) => padLeft + ((rx - startRx) / windowMs) * plotW;
          const toY = (val: number) => padTop + ((yMax - val) / ySpan) * plotH;

          // Horizontal gridlines (5 divisions)
          ctx.strokeStyle = '#1B2232';
          ctx.lineWidth = 1;
          ctx.font = '11px "JetBrains Mono", monospace';
          ctx.fillStyle = '#64748B';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';

          const hDivs = 4;
          for (let i = 0; i <= hDivs; i++) {
            const frac = i / hDivs;
            const y = Math.round(padTop + frac * plotH) + 0.5;
            const val = yMax - frac * ySpan;
            ctx.beginPath();
            ctx.moveTo(padLeft, y);
            ctx.lineTo(w - padRight, y);
            ctx.stroke();
            const precision = ySpan < 3 ? 2 : 1;
            ctx.fillText(val.toFixed(precision), padLeft - 8, y);
          }

          // Zero reference hairline if in view
          if (yMin < 0 && yMax > 0) {
            const y0 = Math.round(toY(0)) + 0.5;
            ctx.strokeStyle = '#334155';
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(padLeft, y0);
            ctx.lineTo(w - padRight, y0);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          // Vertical time gridlines
          const vDivs = 5;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.strokeStyle = '#1B2232';
          for (let i = 0; i <= vDivs; i++) {
            const frac = i / vDivs;
            const x = Math.round(padLeft + frac * plotW) + 0.5;
            ctx.beginPath();
            ctx.moveTo(x, padTop);
            ctx.lineTo(x, padTop + plotH);
            ctx.stroke();
            const secAgo = -((1 - frac) * windowSec);
            const label = i === vDivs ? '0s' : `${secAgo.toFixed(0)}s`;
            ctx.fillText(label, x, padTop + plotH + 7);
          }

          // Clip plot area
          ctx.save();
          ctx.beginPath();
          ctx.rect(padLeft, padTop, plotW, plotH);
          ctx.clip();

          // Draw traces
          if (source.length > 1) {
            for (let c = 0; c < visibleChannels.length; c++) {
              const ch = visibleChannels[c];
              ctx.strokeStyle = ch.color;
              ctx.lineWidth = ch.dashed ? 1.5 : 1.8;
              ctx.setLineDash(ch.dashed ? [5, 4] : []);
              ctx.beginPath();
              let started = false;
              for (let i = sliceStart; i < source.length; i++) {
                const f = source[i];
                const x = toX(f.rxTime);
                const y = toY(f[ch.key]);
                if (!started) {
                  ctx.moveTo(x, y);
                  started = true;
                } else {
                  ctx.lineTo(x, y);
                }
              }
              ctx.stroke();
            }
            ctx.setLineDash([]);
          }

          // Interactive hover crosshair probe
          const hx = hoverXRef.current;
          if (hx !== null && hx >= padLeft && hx <= padLeft + plotW && source.length > 0) {
            const targetRx = startRx + ((hx - padLeft) / plotW) * windowMs;
            // Binary search closest sample
            let lo = sliceStart;
            let hi = source.length - 1;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (source[mid].rxTime < targetRx) lo = mid + 1;
              else hi = mid;
            }
            const sample = source[lo];
            if (sample && Math.abs(sample.rxTime - targetRx) < windowMs * 0.15) {
              const sx = Math.round(toX(sample.rxTime)) + 0.5;
              ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(sx, padTop);
              ctx.lineTo(sx, padTop + plotH);
              ctx.stroke();

              // Highlight dots
              for (let c = 0; c < visibleChannels.length; c++) {
                const ch = visibleChannels[c];
                const sy = toY(sample[ch.key]);
                ctx.fillStyle = ch.color;
                ctx.beginPath();
                ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
                ctx.fill();
              }

              // Floating monospace probe box
              const lines = [
                `t = ${sample.t} ms`,
                ...visibleChannels.map(
                  (ch) => `${ch.label}: ${sample[ch.key].toFixed(ch.unit === '°' ? 2 : 3)} ${ch.unit}`,
                ),
              ];
              ctx.font = '11px "JetBrains Mono", monospace';
              const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20;
              const boxH = lines.length * 16 + 12;
              const boxX = sx + 12 + boxW > padLeft + plotW ? sx - boxW - 12 : sx + 12;
              const boxY = padTop + 8;

              ctx.fillStyle = 'rgba(11, 14, 20, 0.92)';
              ctx.strokeStyle = '#2D394F';
              ctx.lineWidth = 1;
              ctx.fillRect(boxX, boxY, boxW, boxH);
              ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW, boxH);

              ctx.textAlign = 'left';
              ctx.textBaseline = 'top';
              lines.forEach((line, idx) => {
                ctx.fillStyle = idx === 0 ? '#94A3B8' : visibleChannels[idx - 1].color;
                ctx.fillText(line, boxX + 10, boxY + 7 + idx * 16);
              });
            }
          }

          ctx.restore();

          // Empty state message inside canvas
          if (source.length === 0) {
            ctx.fillStyle = '#64748B';
            ctx.font = '13px "IBM Plex Sans", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(
              '等待 50Hz TELEMETRY (0x07) 遥测帧 · 请连接串口或启动虚拟 MCU 仿真',
              padLeft + plotW / 2,
              padTop + plotH / 2,
            );
          }

          // Plot frame border
          ctx.strokeStyle = '#232C3F';
          ctx.lineWidth = 1;
          ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW, plotH);

          ctx.restore();
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [bufferRef, visibleChannels, windowSec, paused, lockedRange, activePreset.minSpan]);

  return (
    <section className="flex flex-col bg-[#121620] border border-[#1F2636] rounded-md overflow-hidden">
      {/* Toolbar Row 1: Preset tabs + Utility Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#1F2636] bg-[#0F131C]">
        <div className="flex items-center gap-1 overflow-x-auto">
          {PRESETS.map((p) => {
            const active = p.id === presetId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPreset(p.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent hover:bg-slate-800/60'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Time Window Selector */}
          <div className="flex items-center bg-[#0B0E14] border border-[#1F2636] rounded p-0.5">
            {TIME_WINDOWS.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setWindowSec(sec)}
                className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  windowSec === sec ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={toggleLockRange}
            title={lockedRange ? '点击恢复自动量程' : '锁定当前 Y 轴量程'}
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              lockedRange
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-[#252E42] text-slate-300 hover:bg-slate-800'
            }`}
          >
            {lockedRange ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
            <span>{lockedRange ? '已锁量程' : '自动量程'}</span>
          </button>

          <button
            type="button"
            onClick={togglePause}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              paused
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-[#252E42] text-slate-200 hover:bg-slate-800'
            }`}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{paused ? '继续采集' : '冻结波形'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              frozenSnapshotRef.current = [];
              onClear();
            }}
            title="清空波形缓存"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-300 border border-[#252E42] rounded hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>清空</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            title="导出当前遥测数据为 CSV"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-300 border border-[#252E42] rounded hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Channel Legend & Live Readouts */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-1.5 border-b border-[#1F2636] bg-[#10141E] text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {activePreset.channels.map((key) => {
            const ch = ALL_CHANNELS[key];
            const isHidden = !!hiddenChannels[key];
            const val = latestFrame ? latestFrame[key] : null;
            return (
              <button
                key={key}
                type="button"
                onClick={() => toggleChannel(key)}
                className={`inline-flex items-center gap-2 transition-opacity cursor-pointer whitespace-nowrap shrink-0 ${
                  isHidden ? 'opacity-35 line-through' : 'opacity-100'
                }`}
              >
                <span
                  className="inline-block w-3.5 h-0.5"
                  style={{
                    backgroundColor: ch.dashed ? 'transparent' : ch.color,
                    borderTop: ch.dashed ? `2px dashed ${ch.color}` : 'none',
                  }}
                />
                <span className="font-mono text-slate-300">{ch.label}</span>
                <span className="font-mono tabular-nums font-semibold" style={{ color: ch.color }}>
                  {val !== null ? val.toFixed(ch.unit === '°' ? 2 : 3) : '—'}
                </span>
                <span className="font-mono text-[10px] text-slate-500">{ch.unit}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
          <span>遥测 {telemHz.toFixed(0)} Hz</span>
          <span aria-hidden="true">·</span>
          <span>收帧 {rxFrames}</span>
          {parseErrors > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-rose-400">校验丢帧 {parseErrors}</span>
            </>
          )}
        </div>
      </div>

      {/* Main High-Speed Canvas */}
      <div
        ref={containerRef}
        className="relative w-full h-[300px] xl:h-[340px] cursor-crosshair select-none"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          hoverXRef.current = e.clientX - rect.left;
        }}
        onMouseLeave={() => {
          hoverXRef.current = null;
        }}
      >
        <canvas ref={canvasRef} className="block w-full h-full" />
      </div>

      {/* Quantitative Tracking Metrics Footer Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-[#1F2636] border-t border-[#1F2636] bg-[#0F131C]">
        <div className="px-3 py-2">
          <div className="text-[11px] text-slate-400">Yaw 跟踪 RMS (2s)</div>
          <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-cyan-300">
            {stats.yawRms.toFixed(2)}
            <span className="text-[11px] font-normal text-slate-500 ml-1">°</span>
          </div>
        </div>
        <div className="px-3 py-2">
          <div className="text-[11px] text-slate-400">Yaw 峰值滞后 (2s)</div>
          <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-amber-300">
            {stats.yawPeak.toFixed(2)}
            <span className="text-[11px] font-normal text-slate-500 ml-1">°</span>
          </div>
        </div>
        <div className="px-3 py-2">
          <div className="text-[11px] text-slate-400">Pitch 跟踪 RMS (2s)</div>
          <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-violet-300">
            {stats.pitchRms.toFixed(2)}
            <span className="text-[11px] font-normal text-slate-500 ml-1">°</span>
          </div>
        </div>
        <div className="px-3 py-2">
          <div className="text-[11px] text-slate-400">Pitch 峰值滞后 (2s)</div>
          <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-slate-200">
            {stats.pitchPeak.toFixed(2)}
            <span className="text-[11px] font-normal text-slate-500 ml-1">°</span>
          </div>
        </div>
      </div>
    </section>
  );
};
