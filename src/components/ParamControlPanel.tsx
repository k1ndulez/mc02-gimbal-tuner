import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Crosshair,
  RotateCcw,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import { CmdCode } from '../protocol/codec';
import {
  MODE_META,
  PARAM_IDS,
  PARAMS_SCHEMA,
  ParamDef,
  ParamGroup,
  formatParamId,
  formatParamValue,
} from '../protocol/params';

export interface ParamSyncState {
  status: 'synced' | 'pending' | 'ok' | 'error';
  ts: number;
}

interface ParamControlPanelProps {
  connected: boolean;
  params: Record<number, number>;
  syncStates: Record<number, ParamSyncState>;
  onSetParam: (id: number, value: number, immediate?: boolean) => void;
  onSendCmd: (cmd: CmdCode, arg?: number) => void;
  pingInfo: { rttMs: number; uptimeMs: number } | null;
}

const TABS: Array<{ id: ParamGroup; label: string }> = [
  { id: 'yaw_pid', label: 'Yaw PID' },
  { id: 'pitch_pid', label: 'Pitch PID' },
  { id: 'ff_filter', label: '前馈与滤波' },
  { id: 'safety_motor', label: '保护与电机' },
];

interface ParamRowProps {
  def: ParamDef;
  value: number;
  syncState?: ParamSyncState;
  disabled: boolean;
  onChange: (val: number, immediate?: boolean) => void;
}

const ParamSliderRow: React.FC<ParamRowProps> = ({
  def,
  value,
  syncState,
  disabled,
  onChange,
}) => {
  const [draft, setDraft] = useState<string>(() => formatParamValue(def, value));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) {
      setDraft(formatParamValue(def, value));
    }
  }, [value, editing, def]);

  const isModified = Math.abs(value - def.defaultValue) > 1e-4;
  const isDirParam = def.id === PARAM_IDS.DIR_YAW || def.id === PARAM_IDS.DIR_PITCH;
  const isBoolParam = def.id === PARAM_IDS.YAW_EN || def.id === PARAM_IDS.PITCH_EN;
  const showRpmWarning = def.id === PARAM_IDS.MOTOR_RPM && value > 100;

  const commitDraft = () => {
    setEditing(false);
    const parsed = parseFloat(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(formatParamValue(def, value));
      return;
    }
    const val = def.isInt ? Math.round(parsed) : parsed;
    onChange(val, true);
  };

  const syncColor =
    syncState?.status === 'pending'
      ? 'text-amber-400'
      : syncState?.status === 'ok'
        ? 'text-emerald-400'
        : syncState?.status === 'error'
          ? 'text-rose-400'
          : 'text-slate-500';

  const syncLabel =
    syncState?.status === 'pending'
      ? '写入中'
      : syncState?.status === 'ok'
        ? 'ACK ✓'
        : syncState?.status === 'error'
          ? '越界回滚'
          : '';

  return (
    <div className="py-2.5 border-b border-[#1A2130] last:border-b-0">
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-slate-200 truncate">{def.label}</span>
            <span className="font-mono text-[11px] text-cyan-400/90">{def.name}</span>
            <span className="font-mono text-[10px] text-slate-500">{formatParamId(def.id)}</span>
          </div>
          <p className="text-[11px] text-slate-500 truncate" title={def.description}>
            {def.description}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {syncLabel && <span className={`font-mono text-[10px] ${syncColor}`}>{syncLabel}</span>}
          {isModified && !disabled && (
            <button
              type="button"
              onClick={() => onChange(def.defaultValue, true)}
              title={`恢复默认值 ${def.defaultValue}`}
              className="p-1 text-slate-500 hover:text-slate-200 transition-colors cursor-pointer"
            >
              <Undo2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {isDirParam ? (
        <div className="flex items-center justify-between gap-2 mt-1.5">
          <div className="grid grid-cols-3 gap-1 flex-1 bg-[#0B0E14] p-0.5 rounded border border-[#1F2636]">
            {[-1, 0, 1].map((d) => {
              const active = Math.abs(value - d) < 0.01;
              return (
                <button
                  key={d}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(d, true)}
                  className={`py-1 text-xs font-mono rounded transition-colors cursor-pointer disabled:opacity-50 ${
                    active
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {d === -1 ? '-1 反向' : d === 0 ? '0 冻结' : '+1 正向'}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-mono text-slate-500 shrink-0">默认 {def.defaultValue}</span>
        </div>
      ) : isBoolParam ? (
        <div className="flex items-center justify-between gap-2 mt-1.5">
          <div className="grid grid-cols-2 gap-1 w-40 bg-[#0B0E14] p-0.5 rounded border border-[#1F2636]">
            {[
              { v: 1, label: '使能 (1)' },
              { v: 0, label: '关闭 (0)' },
            ].map((opt) => {
              const active = Math.round(value) === opt.v;
              return (
                <button
                  key={opt.v}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(opt.v, true)}
                  className={`py-1 text-xs font-mono rounded transition-colors cursor-pointer disabled:opacity-50 ${
                    active
                      ? opt.v === 1
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-mono text-slate-500">默认 {def.defaultValue}</span>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 mt-1">
          <input
            type="range"
            min={def.min}
            max={def.max}
            step={def.step}
            value={Math.max(def.min, Math.min(def.max, value))}
            disabled={disabled}
            onChange={(e) => {
              const raw = parseFloat(e.target.value);
              const val = def.isInt ? Math.round(raw) : raw;
              onChange(val, false);
            }}
            onMouseUp={(e) => {
              const raw = parseFloat((e.target as HTMLInputElement).value);
              onChange(def.isInt ? Math.round(raw) : raw, true);
            }}
            onTouchEnd={(e) => {
              const raw = parseFloat((e.target as HTMLInputElement).value);
              onChange(def.isInt ? Math.round(raw) : raw, true);
            }}
            className="instrument-slider flex-1 min-w-0 disabled:opacity-45"
          />

          <div className="flex items-center shrink-0">
            <input
              type="text"
              inputMode="decimal"
              disabled={disabled}
              value={draft}
              onFocus={() => setEditing(true)}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitDraft();
                  (e.target as HTMLInputElement).blur();
                } else if (e.key === 'Escape') {
                  setEditing(false);
                  setDraft(formatParamValue(def, value));
                }
              }}
              className="w-20 px-2 py-1 text-right font-mono tabular-nums text-xs bg-[#0B0E14] border border-[#252E42] rounded text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
            />
            <span className="w-11 text-[10px] font-mono text-slate-500 pl-1.5 truncate">
              {def.unit === '—' ? '' : def.unit}
            </span>
          </div>
        </div>
      )}

      {!isDirParam && !isBoolParam && (
        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
          <span>
            范围 {def.min} .. {def.max}
          </span>
          <span>默认 {def.defaultValue}</span>
        </div>
      )}

      {showRpmWarning && (
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-2 py-1">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>转速 &gt; 100 rpm：确认方向与限位无误后再提高，调试期建议 ≤ 20 rpm</span>
        </div>
      )}
    </div>
  );
};

export const ParamControlPanel: React.FC<ParamControlPanelProps> = ({
  connected,
  params,
  syncStates,
  onSetParam,
  onSendCmd,
  pingInfo,
}) => {
  const [activeTab, setActiveTab] = useState<ParamGroup>('yaw_pid');
  const [zeroAxis, setZeroAxis] = useState<number>(0);
  const [protectMotor, setProtectMotor] = useState<number>(0);
  const [confirmDefaults, setConfirmDefaults] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
    };
  }, []);

  const mode = Math.round(params[PARAM_IDS.MODE] ?? 1);
  const enable = Math.round(params[PARAM_IDS.ENABLE] ?? 1) === 1;
  const yawEn = Math.round(params[PARAM_IDS.YAW_EN] ?? 1) === 1;
  const pitchEn = Math.round(params[PARAM_IDS.PITCH_EN] ?? 1) === 1;

  const groupParams = PARAMS_SCHEMA.filter((p) => p.group === activeTab);
  const manualYawDef = PARAMS_SCHEMA.find((p) => p.id === PARAM_IDS.MANUAL_YAW)!;
  const manualPitchDef = PARAMS_SCHEMA.find((p) => p.id === PARAM_IDS.MANUAL_PITCH)!;
  const stepAmpDef = PARAMS_SCHEMA.find((p) => p.id === PARAM_IDS.STEP_AMP)!;
  const stepPeriodDef = PARAMS_SCHEMA.find((p) => p.id === PARAM_IDS.STEP_PERIOD)!;

  const handleDefaultsClick = () => {
    if (!confirmDefaults) {
      setConfirmDefaults(true);
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => setConfirmDefaults(false), 3500);
      return;
    }
    setConfirmDefaults(false);
    onSendCmd(CmdCode.DEFAULTS, 0);
  };

  return (
    <aside className="flex flex-col bg-[#121620] border border-[#1F2636] rounded-md overflow-hidden">
      {/* Section 1: Mode & Enable Control */}
      <div className="p-3 border-b border-[#1F2636] bg-[#0F131C] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-slate-200">控制模式与轴使能</h2>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={!connected}
              onClick={() => onSetParam(PARAM_IDS.ENABLE, enable ? 0 : 1, true)}
              className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 ${
                enable
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25'
              }`}
            >
              {enable ? '● 总使能 ON' : '✖ 总使能 OFF'}
            </button>
          </div>
        </div>

        {/* 4-Mode Segmented Control */}
        <div className="grid grid-cols-4 gap-1 bg-[#0B0E14] p-1 rounded border border-[#1F2636]">
          {[0, 1, 2, 3].map((m) => {
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                disabled={!connected}
                onClick={() => onSetParam(PARAM_IDS.MODE, m, true)}
                className={`py-1.5 px-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/50'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent hover:bg-slate-800/50'
                }`}
              >
                {MODE_META[m].name === 'STEP_TEST' ? 'STEP' : MODE_META[m].name}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-400 truncate">{MODE_META[mode]?.desc}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!connected}
              onClick={() => onSetParam(PARAM_IDS.YAW_EN, yawEn ? 0 : 1, true)}
              className={`px-2 py-0.5 font-mono text-[11px] rounded border transition-colors cursor-pointer disabled:opacity-45 ${
                yawEn
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                  : 'border-[#252E42] text-slate-500 line-through'
              }`}
            >
              Yaw
            </button>
            <button
              type="button"
              disabled={!connected}
              onClick={() => onSetParam(PARAM_IDS.PITCH_EN, pitchEn ? 0 : 1, true)}
              className={`px-2 py-0.5 font-mono text-[11px] rounded border transition-colors cursor-pointer disabled:opacity-45 ${
                pitchEn
                  ? 'border-violet-500/40 bg-violet-500/10 text-violet-300'
                  : 'border-[#252E42] text-slate-500 line-through'
              }`}
            >
              Pitch
            </button>
          </div>
        </div>

        {/* Contextual Controls for MANUAL mode */}
        {mode === 2 && (
          <div className="pt-2 border-t border-[#1F2636]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-medium text-cyan-300">MANUAL 手动目标角控制</span>
              <button
                type="button"
                disabled={!connected}
                onClick={() => {
                  onSetParam(PARAM_IDS.MANUAL_YAW, 0, true);
                  onSetParam(PARAM_IDS.MANUAL_PITCH, 0, true);
                }}
                className="text-[11px] text-slate-300 hover:text-cyan-300 underline underline-offset-2 cursor-pointer disabled:opacity-45"
              >
                双轴归中 (0°, 0°)
              </button>
            </div>
            <ParamSliderRow
              def={manualYawDef}
              value={params[PARAM_IDS.MANUAL_YAW] ?? 0}
              syncState={syncStates[PARAM_IDS.MANUAL_YAW]}
              disabled={!connected}
              onChange={(v, imm) => onSetParam(PARAM_IDS.MANUAL_YAW, v, imm)}
            />
            <ParamSliderRow
              def={manualPitchDef}
              value={params[PARAM_IDS.MANUAL_PITCH] ?? 0}
              syncState={syncStates[PARAM_IDS.MANUAL_PITCH]}
              disabled={!connected}
              onChange={(v, imm) => onSetParam(PARAM_IDS.MANUAL_PITCH, v, imm)}
            />
          </div>
        )}

        {/* Contextual Controls for STEP_TEST mode */}
        {mode === 3 && (
          <div className="pt-2 border-t border-[#1F2636]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-medium text-amber-300">STEP_TEST 阶跃方波参数</span>
              <div className="flex items-center gap-1.5">
                {[
                  { amp: 15, period: 2000, label: '±15°/2s' },
                  { amp: 30, period: 2000, label: '±30°/2s' },
                  { amp: 45, period: 3000, label: '±45°/3s' },
                ].map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    disabled={!connected}
                    onClick={() => {
                      onSetParam(PARAM_IDS.STEP_AMP, q.amp, true);
                      onSetParam(PARAM_IDS.STEP_PERIOD, q.period, true);
                    }}
                    className="px-1.5 py-0.5 text-[10px] font-mono text-slate-300 bg-[#171D2B] hover:bg-slate-700 rounded cursor-pointer disabled:opacity-45"
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
            <ParamSliderRow
              def={stepAmpDef}
              value={params[PARAM_IDS.STEP_AMP] ?? 30}
              syncState={syncStates[PARAM_IDS.STEP_AMP]}
              disabled={!connected}
              onChange={(v, imm) => onSetParam(PARAM_IDS.STEP_AMP, v, imm)}
            />
            <ParamSliderRow
              def={stepPeriodDef}
              value={params[PARAM_IDS.STEP_PERIOD] ?? 2000}
              syncState={syncStates[PARAM_IDS.STEP_PERIOD]}
              disabled={!connected}
              onChange={(v, imm) => onSetParam(PARAM_IDS.STEP_PERIOD, v, imm)}
            />
          </div>
        )}
      </div>

      {/* Section 2: Grouped Parameter Tabs */}
      <div className="grid grid-cols-4 border-b border-[#1F2636] bg-[#0E121B]">
        {TABS.map((t) => {
          const active = t.id === activeTab;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`py-2 px-1 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'border-cyan-400 text-cyan-300 bg-[#121620]'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Scrollable Parameter Sliders */}
      <div className="flex-1 overflow-y-auto px-3 py-1 max-h-[460px] xl:max-h-[540px]">
        {groupParams.map((def) => (
          <ParamSliderRow
            key={def.id}
            def={def}
            value={params[def.id] ?? def.defaultValue}
            syncState={syncStates[def.id]}
            disabled={!connected}
            onChange={(val, immediate) => onSetParam(def.id, val, immediate)}
          />
        ))}
      </div>

      {/* Section 3: Quick Action Commands (CMD 0x08) */}
      <div className="p-3 border-t border-[#1F2636] bg-[#0F131C] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200">固件动作指令 (CMD)</span>
          {pingInfo ? (
            <span className="font-mono tabular-nums text-[11px] text-emerald-400">
              RTT {pingInfo.rttMs.toFixed(1)} ms · 运行 {(pingInfo.uptimeMs / 1000).toFixed(1)}s
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">参数掉电不存 Flash</span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {/* PING */}
          <button
            type="button"
            disabled={!connected}
            onClick={() => onSendCmd(CmdCode.PING, 0)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#171D2B] hover:bg-[#1E2638] border border-[#263046] rounded transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
          >
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span>PING 测链路</span>
          </button>

          {/* DEFAULTS with inline confirm */}
          <button
            type="button"
            disabled={!connected}
            onClick={handleDefaultsClick}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap ${
              confirmDefaults
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                : 'text-slate-200 bg-[#171D2B] hover:bg-[#1E2638] border-[#263046]'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
            <span>{confirmDefaults ? '确认恢复默认?' : '恢复默认'}</span>
          </button>

          {/* ZERO with axis selector */}
          <div className="flex items-stretch col-span-2 gap-1.5">
            <select
              value={zeroAxis}
              disabled={!connected}
              onChange={(e) => setZeroAxis(Number(e.target.value))}
              aria-label="归零目标轴"
              className="px-2 py-1.5 text-xs font-mono bg-[#0B0E14] border border-[#263046] rounded text-slate-200 focus:border-cyan-500 focus:outline-none disabled:opacity-45"
            >
              <option value={0}>全部轴 (0)</option>
              <option value={1}>仅 Yaw (1)</option>
              <option value={2}>仅 Pitch (2)</option>
            </select>
            <button
              type="button"
              disabled={!connected}
              onClick={() => onSendCmd(CmdCode.ZERO, zeroAxis)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#171D2B] hover:bg-[#1E2638] border border-[#263046] rounded transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <Crosshair className="w-3.5 h-3.5 text-cyan-400" />
              <span>电零点归零 ZERO</span>
            </button>
          </div>

          {/* CLEAR_PROTECT with motor address selector */}
          <div className="flex items-stretch col-span-2 gap-1.5">
            <select
              value={protectMotor}
              disabled={!connected}
              onChange={(e) => setProtectMotor(Number(e.target.value))}
              aria-label="解除保护电机地址"
              className="px-2 py-1.5 text-xs font-mono bg-[#0B0E14] border border-[#263046] rounded text-slate-200 focus:border-cyan-500 focus:outline-none disabled:opacity-45"
            >
              <option value={0}>全部电机 (0)</option>
              <option value={1}>1: ZDT_YAW</option>
              <option value={2}>2: R_PITCH</option>
              <option value={3}>3: L_PITCH</option>
            </select>
            <button
              type="button"
              disabled={!connected}
              onClick={() => onSendCmd(CmdCode.CLEAR_PROTECT, protectMotor)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#171D2B] hover:bg-[#1E2638] border border-[#263046] rounded transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>解除堵转/过热保护</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
