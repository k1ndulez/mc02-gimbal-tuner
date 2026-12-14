import React, { useEffect, useRef } from 'react';
import { TelemetryFrame } from '../protocol/codec';
import { PARAM_IDS } from '../protocol/params';

interface VisionReticleProps {
  latestFrame: TelemetryFrame | null;
  params: Record<number, number>;
}

export const VisionReticle: React.FC<VisionReticleProps> = ({ latestFrame, params }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const offsetX = params[PARAM_IDS.OFFSET_X] ?? 0;
  const offsetY = params[PARAM_IDS.OFFSET_Y] ?? 0;
  const eDead = params[PARAM_IDS.E_DEAD] ?? 0.01;
  const limYaw = params[PARAM_IDS.LIM_YAW] ?? 360;
  const limPitch = params[PARAM_IDS.LIM_PITCH] ?? 90;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 216;
    if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#0B0E14';
    ctx.fillRect(0, 0, size, size);

    const pad = 16;
    const box = size - pad * 2;
    const cx = pad + box / 2;
    const cy = pad + box / 2;
    const toPxX = (nx: number) => cx + Math.max(-1, Math.min(1, nx)) * (box / 2);
    const toPxY = (ny: number) => cy + Math.max(-1, Math.min(1, ny)) * (box / 2);

    // Frame grid
    ctx.strokeStyle = '#1B2232';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad + 0.5, pad + 0.5, box, box);

    // Sub-grid (0.5 steps)
    for (const v of [-0.5, 0, 0.5]) {
      const x = Math.round(toPxX(v)) + 0.5;
      const y = Math.round(toPxY(v)) + 0.5;
      ctx.strokeStyle = v === 0 ? '#2A354D' : '#161C29';
      ctx.beginPath();
      ctx.moveTo(x, pad);
      ctx.lineTo(x, pad + box);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(pad, y);
      ctx.lineTo(pad + box, y);
      ctx.stroke();
    }

    // Offset target crosshair + deadband square
    const ox = toPxX(offsetX);
    const oy = toPxY(offsetY);
    const deadPx = Math.max(3, eDead * (box / 2));

    ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
    ctx.lineWidth = 1;
    ctx.fillRect(ox - deadPx, oy - deadPx, deadPx * 2, deadPx * 2);
    ctx.strokeRect(ox - deadPx + 0.5, oy - deadPx + 0.5, deadPx * 2, deadPx * 2);

    ctx.strokeStyle = 'rgba(6, 182, 212, 0.45)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(ox, pad);
    ctx.lineTo(ox, pad + box);
    ctx.moveTo(pad, oy);
    ctx.lineTo(pad + box, oy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Axis corner labels
    ctx.fillStyle = '#64748B';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('-1', pad + 3, pad + 3);
    ctx.textAlign = 'right';
    ctx.fillText('+ex', pad + box - 3, cy + 4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('+ey', cx + 14, pad + box - 3);

    // Target marker & velocity vector
    if (latestFrame) {
      const visionOk = (latestFrame.flags & 0x01) !== 0;
      const coasting = (latestFrame.flags & 0x02) !== 0;
      const tx = toPxX(latestFrame.ex);
      const ty = toPxY(latestFrame.ey);

      const color = visionOk ? '#06B6D4' : coasting ? '#F59E0B' : '#64748B';

      // Velocity vector arrow (scaled 0.25s lookahead)
      const vxEnd = toPxX(latestFrame.ex + latestFrame.vx * 0.25);
      const vyEnd = toPxY(latestFrame.ey + latestFrame.vy * 0.25);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(vxEnd, vyEnd);
      ctx.stroke();

      // Target reticle ring
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(tx, ty, 7, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(tx, ty, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }, [latestFrame, offsetX, offsetY, eDead]);

  const visionOk = latestFrame ? (latestFrame.flags & 0x01) !== 0 : false;
  const coasting = latestFrame ? (latestFrame.flags & 0x02) !== 0 : false;
  const visionStateText = !latestFrame
    ? '等待遥测'
    : visionOk
      ? `● 视觉锁定 (${latestFrame.fps} fps)`
      : coasting
        ? '▲ 丢目标滑行中'
        : '✖ 视觉断流超时';
  const visionStateColor = !latestFrame
    ? 'text-slate-400'
    : visionOk
      ? 'text-emerald-400'
      : coasting
        ? 'text-amber-400'
        : 'text-rose-400';

  const yawPct = latestFrame && limYaw > 0 ? Math.max(-1, Math.min(1, latestFrame.yaw / limYaw)) : 0;
  const tgtYawPct = latestFrame && limYaw > 0 ? Math.max(-1, Math.min(1, latestFrame.tgtYaw / limYaw)) : 0;
  const pitchPct = latestFrame && limPitch > 0 ? Math.max(-1, Math.min(1, latestFrame.pitch / limPitch)) : 0;
  const tgtPitchPct = latestFrame && limPitch > 0 ? Math.max(-1, Math.min(1, latestFrame.tgtPitch / limPitch)) : 0;

  return (
    <section className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-[#121620] border border-[#1F2636] rounded-md p-3">
      {/* Left: Vision Target Reticle */}
      <div className="flex flex-col">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold text-slate-200">视觉靶心与速度矢量</h3>
          <span className={`text-[11px] font-mono ${visionStateColor}`}>{visionStateText}</span>
        </div>

        <div className="flex items-center gap-3">
          <canvas
            ref={canvasRef}
            className="w-[180px] h-[180px] shrink-0 rounded border border-[#1F2636]"
          />
          <div className="flex-1 min-w-0 space-y-2 text-xs font-mono tabular-nums">
            <div className="flex items-baseline justify-between border-b border-[#1C2333] pb-1">
              <span className="text-slate-400">ex</span>
              <span className="text-cyan-300 font-semibold">{latestFrame ? latestFrame.ex.toFixed(3) : '—'}</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1C2333] pb-1">
              <span className="text-slate-400">ey</span>
              <span className="text-violet-300 font-semibold">{latestFrame ? latestFrame.ey.toFixed(3) : '—'}</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1C2333] pb-1">
              <span className="text-slate-400">vx</span>
              <span className="text-amber-300">{latestFrame ? `${latestFrame.vx.toFixed(2)} /s` : '—'}</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1C2333] pb-1">
              <span className="text-slate-400">vy</span>
              <span className="text-lime-300">{latestFrame ? `${latestFrame.vy.toFixed(2)} /s` : '—'}</span>
            </div>
            <div className="flex items-baseline justify-between text-[11px] text-slate-400">
              <span>死区 / 偏置</span>
              <span>
                ±{eDead.toFixed(3)} · ({offsetX.toFixed(2)}, {offsetY.toFixed(2)})
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Dual-Axis Attitude Bars & Control Outputs */}
      <div className="flex flex-col justify-between md:border-l md:border-[#1F2636] md:pl-3">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold text-slate-200">双轴姿态与控制量</h3>
          <span className="text-[11px] font-mono tabular-nums text-slate-400">
            t = {latestFrame ? `${latestFrame.t} ms` : '—'}
          </span>
        </div>

        <div className="space-y-3.5">
          {/* Yaw Scale */}
          <div>
            <div className="flex items-baseline justify-between text-xs mb-1">
              <span className="text-slate-300 font-medium">Yaw 航向角</span>
              <div className="font-mono tabular-nums space-x-2">
                <span className="text-cyan-300 font-semibold">
                  {latestFrame ? `${latestFrame.yaw >= 0 ? '+' : ''}${latestFrame.yaw.toFixed(2)}°` : '—'}
                </span>
                <span className="text-slate-500">/</span>
                <span className="text-amber-300">
                  目标 {latestFrame ? `${latestFrame.tgtYaw >= 0 ? '+' : ''}${latestFrame.tgtYaw.toFixed(2)}°` : '—'}
                </span>
              </div>
            </div>
            <div className="relative h-4 bg-[#0B0E14] border border-[#1F2636] rounded overflow-hidden">
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-700" />
              {/* Actual bar */}
              <div
                className="absolute top-1 bottom-1 bg-cyan-500/80 transition-none"
                style={{
                  left: yawPct >= 0 ? '50%' : `${50 + yawPct * 50}%`,
                  width: `${Math.abs(yawPct) * 50}%`,
                }}
              />
              {/* Target cursor */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-amber-400"
                style={{ left: `${50 + tgtYawPct * 50}%` }}
              />
            </div>
            <div className="flex justify-between mt-1 text-[11px] font-mono tabular-nums text-slate-500">
              <span>-{limYaw.toFixed(0)}°</span>
              <span>
                err {latestFrame ? latestFrame.errYaw.toFixed(2) : '—'}° · out{' '}
                {latestFrame ? latestFrame.outYaw.toFixed(2) : '—'}°
              </span>
              <span>+{limYaw.toFixed(0)}°</span>
            </div>
          </div>

          {/* Pitch Scale */}
          <div>
            <div className="flex items-baseline justify-between text-xs mb-1">
              <span className="text-slate-300 font-medium">Pitch 俯仰角</span>
              <div className="font-mono tabular-nums space-x-2">
                <span className="text-violet-300 font-semibold">
                  {latestFrame ? `${latestFrame.pitch >= 0 ? '+' : ''}${latestFrame.pitch.toFixed(2)}°` : '—'}
                </span>
                <span className="text-slate-500">/</span>
                <span className="text-amber-300">
                  目标 {latestFrame ? `${latestFrame.tgtPitch >= 0 ? '+' : ''}${latestFrame.tgtPitch.toFixed(2)}°` : '—'}
                </span>
              </div>
            </div>
            <div className="relative h-4 bg-[#0B0E14] border border-[#1F2636] rounded overflow-hidden">
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-700" />
              <div
                className="absolute top-1 bottom-1 bg-violet-500/80 transition-none"
                style={{
                  left: pitchPct >= 0 ? '50%' : `${50 + pitchPct * 50}%`,
                  width: `${Math.abs(pitchPct) * 50}%`,
                }}
              />
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-amber-400"
                style={{ left: `${50 + tgtPitchPct * 50}%` }}
              />
            </div>
            <div className="flex justify-between mt-1 text-[11px] font-mono tabular-nums text-slate-500">
              <span>-{limPitch.toFixed(0)}°</span>
              <span>
                err {latestFrame ? latestFrame.errPitch.toFixed(2) : '—'}° · out{' '}
                {latestFrame ? latestFrame.outPitch.toFixed(2) : '—'}°
              </span>
              <span>+{limPitch.toFixed(0)}°</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
