import React, { useMemo, useState } from 'react';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import { SpecTestVectorResult, runSpecTestVectors } from '../protocol/codec';

export const ProtocolVerifier: React.FC = () => {
  const [results, setResults] = useState<SpecTestVectorResult[]>(() => runSpecTestVectors());
  const [runCount, setRunCount] = useState(1);

  const summary = useMemo(() => {
    const passed = results.filter((r) => r.encodeOk && r.parseOk).length;
    return { passed, total: results.length };
  }, [results]);

  return (
    <div className="space-y-4">
      <section className="bg-[#121620] border border-[#1F2636] rounded-md overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#1F2636] bg-[#0F131C]">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              TUNING_PROTOCOL v1 第 7 节官方测试向量自检
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              对 7.1 – 7.10 共 10 组标准帧执行编码比对、CK_A/CK_B 校验、前导噪声注入与 3 字节分片流式解包验证
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`font-mono text-xs font-semibold ${
                summary.passed === summary.total ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {summary.passed === summary.total
                ? `● 全部通过 (${summary.passed}/${summary.total})`
                : `✖ 存在异常 (${summary.passed}/${summary.total})`}
            </span>
            <button
              type="button"
              onClick={() => {
                setResults(runSpecTestVectors());
                setRunCount((c) => c + 1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>重新运行验证 (#{runCount})</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-[#1A2130]">
          {results.map((r) => {
            const ok = r.encodeOk && r.parseOk;
            return (
              <div key={r.id} className="p-3 hover:bg-[#151A26] transition-colors">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2">
                    {ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span className="font-mono text-xs text-cyan-300 font-semibold">§{r.id}</span>
                    <span className="text-xs font-medium text-slate-200">{r.title}</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px]">
                    <span className={r.encodeOk ? 'text-emerald-400' : 'text-rose-400'}>
                      编码 {r.encodeOk ? 'PASS' : 'FAIL'}
                    </span>
                    <span className={r.parseOk ? 'text-emerald-400' : 'text-rose-400'}>
                      分片解析 {r.parseOk ? 'PASS' : 'FAIL'}
                    </span>
                    <span className="text-slate-400">{r.detail}</span>
                  </div>
                </div>
                <div className="font-mono text-[11px] bg-[#0B0E14] border border-[#1C2333] rounded px-2.5 py-1.5 text-slate-300 break-all">
                  {r.actualHex}
                </div>
                {!r.encodeOk && (
                  <div className="mt-1 font-mono text-[11px] text-rose-300 break-all">
                    期望：{r.expectedHex}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Physical Link & Firmware Timing Quick Reference (§1 & §6) */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[#121620] border border-[#1F2636] rounded-md p-4">
          <h3 className="text-xs font-semibold text-slate-200 mb-2.5">物理链路与串口参数 (§1)</h3>
          <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-xs">
            <dt className="text-slate-400">串口引脚</dt>
            <dd className="font-mono text-slate-200">STM32 USART1 PA9(TX) / PA10(RX) ↔ MaixCAM /dev/ttyS0</dd>
            <dt className="text-slate-400">波特率 / 格式</dt>
            <dd className="font-mono text-cyan-300 font-semibold">460800 bps · 8N1 · 无流控 · 3.3V TTL 共地</dd>
            <dt className="text-slate-400">帧格式</dt>
            <dd className="font-mono text-slate-200">0xAA 0x55 | LEN | TYPE | PAYLOAD | CK_A | CK_B | 0x5A</dd>
            <dt className="text-slate-400">多字节序</dt>
            <dd className="font-mono text-slate-200">Little-Endian（小端）· IEEE-754 float32</dd>
            <dt className="text-slate-400">共享总线注意</dt>
            <dd className="text-slate-300">上位机与 MaixCAM 可共接同一总线，解析器按 TYPE 过滤，避免双端同时写 SET_PARAM</dd>
          </dl>
        </div>

        <div className="bg-[#121620] border border-[#1F2636] rounded-md p-4">
          <h3 className="text-xs font-semibold text-slate-200 mb-2.5">固件运行时序与 CAN 排查参考 (§6)</h3>
          <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-xs">
            <dt className="text-slate-400">控制环 (TIM6)</dt>
            <dd className="font-mono text-slate-200">200 Hz（PID + 速度前馈 + 死区 + 抗饱和 + 限速）</dd>
            <dt className="text-slate-400">遥测 / 视觉</dt>
            <dd className="font-mono text-slate-200">TELEMETRY 50 Hz (63 B) · VISION ~30 Hz (28 B)</dd>
            <dt className="text-slate-400">丢目标两级保护</dt>
            <dd className="text-slate-300">0~300ms 滑行衰减(τ=150ms) → &gt;1000ms 冻结目标与积分泄漏</dd>
            <dt className="text-slate-400">CAN 总线</dt>
            <dd className="font-mono text-slate-200">FDCAN1 PD0/PD1 · 1Mbps 扩展 ID · PC15 高电平使能 5V</dd>
            <dt className="text-slate-400">ZDT X42S 地址</dt>
            <dd className="font-mono text-slate-200">1=Yaw · 2=R_Pitch · 3=L_Pitch（3200 脉冲/圈，65536 回读/圈）</dd>
          </dl>
        </div>
      </section>
    </div>
  );
};
