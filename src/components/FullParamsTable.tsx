import React, { useMemo, useRef, useState } from 'react';
import { Download, RefreshCw, Save, Search, Trash2, Upload, Send } from 'lucide-react';
import {
  PARAM_GROUP_LABELS,
  PARAMS_SCHEMA,
  ParamGroup,
  formatParamId,
  formatParamValue,
} from '../protocol/params';

export interface SavedPreset {
  id: string;
  name: string;
  savedAt: string;
  values: Record<number, number>;
}

const PRESETS_STORAGE_KEY = 'mc02_gimbal_presets_v1';

function loadStoredPresets(): SavedPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface FullParamsTableProps {
  connected: boolean;
  params: Record<number, number>;
  onSetParam: (id: number, value: number, immediate?: boolean) => void;
  onGetParam: (id: number) => void;
  onSyncAll: () => void;
  onBatchApply: (values: Record<number, number>, onProgress: (done: number, total: number) => void) => Promise<void>;
}

export const FullParamsTable: React.FC<FullParamsTableProps> = ({
  connected,
  params,
  onSetParam,
  onGetParam,
  onSyncAll,
  onBatchApply,
}) => {
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<'all' | ParamGroup>('all');
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [editingCell, setEditingCell] = useState<{ id: number; text: string } | null>(null);

  const [presets, setPresets] = useState<SavedPreset[]>(() => loadStoredPresets());
  const [presetName, setPresetName] = useState('');
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const savePresets = (next: SavedPreset[]) => {
    setPresets(next);
    try {
      localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleSavePreset = () => {
    const label = presetName.trim() || `调参方案 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
    const next: SavedPreset = {
      id: `${Date.now()}`,
      name: label,
      savedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      values: { ...params },
    };
    savePresets([next, ...presets]);
    setPresetName('');
  };

  const handleDeletePreset = (id: string) => {
    savePresets(presets.filter((p) => p.id !== id));
  };

  const handleApplyPreset = async (values: Record<number, number>) => {
    if (!connected) return;
    setBatchProgress({ done: 0, total: PARAMS_SCHEMA.length });
    await onBatchApply(values, (done, total) => setBatchProgress({ done, total }));
    setBatchProgress(null);
  };

  const handleExportJson = () => {
    const payload = {
      protocol: 'MC02_TUNING_PROTOCOL_V1',
      exportedAt: new Date().toISOString(),
      params: Object.fromEntries(
        PARAMS_SCHEMA.map((def) => [def.name, { id: formatParamId(def.id), value: params[def.id] ?? def.defaultValue }]),
      ),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mc02_params_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const values: Record<number, number> = {};
        const src = parsed.params ?? parsed;
        for (const def of PARAMS_SCHEMA) {
          const byName = src[def.name];
          const byId = src[def.id] ?? src[formatParamId(def.id)];
          const candidate =
            typeof byName === 'object' && byName !== null
              ? Number(byName.value)
              : typeof byName === 'number'
                ? byName
                : typeof byId === 'number'
                  ? byId
                  : undefined;
          if (candidate !== undefined && Number.isFinite(candidate)) {
            values[def.id] = candidate;
          }
        }
        if (Object.keys(values).length > 0) {
          const imported: SavedPreset = {
            id: `${Date.now()}`,
            name: file.name.replace(/\.json$/i, ''),
            savedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
            values,
          };
          savePresets([imported, ...presets]);
        }
      } catch {
        // ignore invalid json
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PARAMS_SCHEMA.filter((def) => {
      if (groupFilter !== 'all' && def.group !== groupFilter) return false;
      const cur = params[def.id] ?? def.defaultValue;
      if (modifiedOnly && Math.abs(cur - def.defaultValue) < 1e-4) return false;
      if (!q) return true;
      return (
        def.name.toLowerCase().includes(q) ||
        def.label.toLowerCase().includes(q) ||
        formatParamId(def.id).toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q)
      );
    });
  }, [search, groupFilter, modifiedOnly, params]);

  const modifiedCount = useMemo(
    () => PARAMS_SCHEMA.filter((d) => Math.abs((params[d.id] ?? d.defaultValue) - d.defaultValue) > 1e-4).length,
    [params],
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_340px] gap-4">
      {/* Main 36-Parameter Table */}
      <section className="bg-[#121620] border border-[#1F2636] rounded-md overflow-hidden flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-b border-[#1F2636] bg-[#0F131C]">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索参数名 / ID / 说明..."
                className="pl-8 pr-3 py-1.5 text-xs bg-[#0B0E14] border border-[#252E42] rounded text-slate-200 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none w-52"
              />
            </div>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value as 'all' | ParamGroup)}
              aria-label="参数分组筛选"
              className="px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-[#252E42] rounded text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="all">全部分组 (36)</option>
              {Object.entries(PARAM_GROUP_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setModifiedOnly((v) => !v)}
              className={`px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap cursor-pointer ${
                modifiedOnly
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-[#252E42] text-slate-300 hover:bg-slate-800'
              }`}
            >
              仅看非默认 ({modifiedCount})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!connected}
              onClick={onSyncAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#171D2B] hover:bg-[#1E2638] border border-[#263046] rounded text-slate-200 transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
              <span>GET_PARAMS 全表回读</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#171D2B] hover:bg-[#1E2638] border border-[#263046] rounded text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出 JSON</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1F2636] bg-[#0D1119] text-slate-400 font-medium">
                <th className="py-2 px-3 font-mono">ID</th>
                <th className="py-2 px-3">参数名</th>
                <th className="py-2 px-3">说明</th>
                <th className="py-2 px-3 text-right font-mono">默认</th>
                <th className="py-2 px-3 text-right font-mono">范围</th>
                <th className="py-2 px-3 text-right font-mono">当前值 (Enter 写入)</th>
                <th className="py-2 px-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2130]">
              {filtered.map((def) => {
                const cur = params[def.id] ?? def.defaultValue;
                const isModified = Math.abs(cur - def.defaultValue) > 1e-4;
                const isEditing = editingCell?.id === def.id;
                return (
                  <tr key={def.id} className="hover:bg-[#161B27] transition-colors">
                    <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {formatParamId(def.id)}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="font-mono text-cyan-300 font-medium">{def.name}</div>
                      <div className="text-[11px] text-slate-400">{def.label}</div>
                    </td>
                    <td className="py-2 px-3 text-slate-400 max-w-xs truncate" title={def.description}>
                      {def.description}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {def.defaultValue}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {def.min}..{def.max}
                      {def.isInt ? ' (int)' : ''}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={!connected}
                          value={isEditing ? editingCell.text : formatParamValue(def, cur)}
                          onFocus={() => setEditingCell({ id: def.id, text: formatParamValue(def, cur) })}
                          onChange={(e) => setEditingCell({ id: def.id, text: e.target.value })}
                          onBlur={() => {
                            if (isEditing) {
                              const parsed = parseFloat(editingCell.text);
                              if (Number.isFinite(parsed) && Math.abs(parsed - cur) > 1e-5) {
                                onSetParam(def.id, def.isInt ? Math.round(parsed) : parsed, true);
                              }
                              setEditingCell(null);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              (e.target as HTMLInputElement).blur();
                            } else if (e.key === 'Escape') {
                              setEditingCell(null);
                            }
                          }}
                          className={`w-24 px-2 py-1 text-right font-mono tabular-nums rounded bg-[#0B0E14] border focus:outline-none focus:border-cyan-500 disabled:opacity-50 ${
                            isModified ? 'border-amber-500/50 text-amber-200' : 'border-[#252E42] text-slate-100'
                          }`}
                        />
                        <span className="w-10 text-left font-mono text-[10px] text-slate-500">
                          {def.unit === '—' ? '' : def.unit}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={!connected}
                        onClick={() => onGetParam(def.id)}
                        className="px-2 py-1 text-[11px] font-mono text-slate-300 hover:text-cyan-300 border border-[#252E42] rounded hover:bg-slate-800 cursor-pointer disabled:opacity-40"
                      >
                        GET
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Right Column: Local Presets Manager (Compensates for no-Flash firmware design §4.7) */}
      <aside className="bg-[#121620] border border-[#1F2636] rounded-md p-3 flex flex-col gap-3 h-fit">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">本地参数方案库</h3>
          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
            固件设计为掉电不写 Flash（复位恢复默认）。可在此保存调好的 36 项参数快照，下次上电连接后一键批量写入 MCU。
          </p>
        </div>

        <div className="flex gap-1.5">
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="方案名称（如 室外快跟_v2）"
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-[#252E42] rounded text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleSavePreset}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span>保存快照</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportJson}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs text-slate-200 bg-[#171D2B] hover:bg-[#1E2638] border border-[#263046] rounded transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>从 JSON 导入方案</span>
          </button>
        </div>

        {batchProgress && (
          <div className="p-2.5 bg-[#0B0E14] border border-cyan-500/40 rounded text-xs">
            <div className="flex justify-between font-mono text-cyan-300 mb-1">
              <span>批量下发 SET_PARAM 中...</span>
              <span>
                {batchProgress.done}/{batchProgress.total}
              </span>
            </div>
            <div className="h-1.5 bg-[#1B2232] rounded overflow-hidden">
              <div
                className="h-full bg-cyan-400 transition-all"
                style={{ width: `${(batchProgress.done / Math.max(1, batchProgress.total)) * 100}%` }}
              />
            </div>
          </div>
        )}

        <div className="divide-y divide-[#1A2130] border-t border-[#1F2636]">
          {presets.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">暂无已保存的本地参数方案</div>
          ) : (
            presets.map((preset) => (
              <div key={preset.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200 truncate">{preset.name}</div>
                  <div className="text-[11px] font-mono text-slate-500">{preset.savedAt}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={!connected || !!batchProgress}
                    onClick={() => void handleApplyPreset(preset.values)}
                    title="将此方案全部参数依次写入 MCU"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-cyan-300 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 rounded cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <Send className="w-3 h-3" />
                    <span>写入 MCU</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePreset(preset.id)}
                    title="删除方案"
                    className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};
