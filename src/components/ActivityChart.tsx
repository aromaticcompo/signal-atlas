"use client";
import { useMemo, useState } from "react";
import { CATEGORY_LABEL, type Category } from "@/lib/domain/types";

// Categorical slots in fixed order (validated for the dark panel surface with
// the dataviz palette validator: CVD ΔE ≥ 8.4 adjacent, contrast ≥ 3:1).
export const CATEGORY_COLOR: Record<Category, string> = {
  armed_clash: "#3987e5",
  strike: "#d95926",
  protest: "#199e70",
  diplomacy: "#c98500",
  sanctions: "#d55181",
  humanitarian: "#0ca30c",
  infrastructure: "#9085e9",
  other: "#73839a",
};
const ORDER: Category[] = ["armed_clash", "strike", "protest", "diplomacy", "sanctions", "humanitarian", "infrastructure", "other"];

export function ActivityChart({ rows, days }: { rows: { day: string; category: Category; n: number }[]; days: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { series, max, present } = useMemo(() => {
    const today = new Date();
    const list: { day: string; counts: Partial<Record<Category, number>>; total: number }[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i)).toISOString().slice(0, 10);
      list.push({ day: d, counts: {}, total: 0 });
    }
    const idx = new Map(list.map((x, i) => [x.day, i]));
    const present = new Set<Category>();
    for (const r of rows) {
      const i = idx.get(r.day);
      if (i === undefined) continue;
      list[i].counts[r.category] = (list[i].counts[r.category] ?? 0) + r.n;
      list[i].total += r.n;
      present.add(r.category);
    }
    return { series: list, max: Math.max(1, ...list.map((x) => x.total)), present: ORDER.filter((c) => present.has(c)) };
  }, [rows, days]);

  const W = 720, H = 200, padL = 28, padB = 22, padT = 8;
  const plotW = W - padL - 8, plotH = H - padB - padT;
  const bw = plotW / series.length;
  const barW = Math.max(2, bw - 2); // 2px surface gap between bars
  const ticks = [0, Math.ceil(max / 2), max];
  const y = (v: number) => padT + plotH - (v / max) * plotH;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted" aria-label="Legend">
        {present.map((c) => (
          <span key={c} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: CATEGORY_COLOR[c] }} aria-hidden />{CATEGORY_LABEL[c]}</span>
        ))}
        <button onClick={() => setTable((t) => !t)} className="ml-auto text-accent hover:underline" aria-pressed={table}>{table ? "Show chart" : "Show table"}</button>
      </div>
      {table ? (
        <div className="scroll-thin max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-faint"><tr><th className="py-1 pr-2 font-medium">Day (UTC)</th>{present.map((c) => <th key={c} className="px-2 font-medium">{CATEGORY_LABEL[c]}</th>)}<th className="px-2 font-medium">Total</th></tr></thead>
            <tbody className="font-mono">
              {series.filter((s) => s.total).map((s) => (
                <tr key={s.day} className="border-t border-line/60"><td className="py-1 pr-2">{s.day}</td>{present.map((c) => <td key={c} className="px-2">{s.counts[c] ?? 0}</td>)}<td className="px-2 text-fg">{s.total}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Events per day by category over the last ${days} days. Peak ${max} events. Use "Show table" for exact values.`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={W - 8} y1={y(t)} y2={y(t)} stroke="#253041" strokeWidth={1} />
                <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="#73839a" fontFamily="var(--font-mono)">{t}</text>
              </g>
            ))}
            {series.map((s, i) => {
              let acc = 0;
              const x = padL + i * bw + 1;
              const segs = present.filter((c) => s.counts[c]);
              return (
                <g key={s.day}>
                  {segs.map((c, k) => {
                    const v = s.counts[c]!;
                    const y0 = y(acc), y1 = y(acc + v);
                    acc += v;
                    const top = k === segs.length - 1;
                    const h = Math.max(0, y0 - y1 - (top ? 0 : 2)); // 2px gap between stacked segments
                    return <rect key={c} x={x} y={y1 + (top ? 0 : 2)} width={barW} height={h} fill={CATEGORY_COLOR[c]} rx={top ? Math.min(3, barW / 2) : 0} opacity={hover === null || hover === i ? 1 : 0.55} />;
                  })}
                  <rect x={padL + i * bw} y={padT} width={bw} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
                </g>
              );
            })}
            {series.map((s, i) => (i % Math.ceil(series.length / 6) === 0 || i === series.length - 1) && (
              <text key={s.day} x={padL + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="#73839a" fontFamily="var(--font-mono)">{s.day.slice(5)}</text>
            ))}
          </svg>
          {hover !== null && (
            <div className="pointer-events-none absolute top-0 rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs shadow-lg"
              style={{ left: `${Math.min(75, ((padL + hover * bw) / W) * 100)}%` }}>
              <p className="font-mono text-fg">{series[hover].day} · {series[hover].total} events</p>
              {present.filter((c) => series[hover].counts[c]).map((c) => (
                <p key={c} className="flex items-center gap-1.5 text-muted"><span className="h-2 w-2 rounded-sm" style={{ background: CATEGORY_COLOR[c] }} />{CATEGORY_LABEL[c]}: <span className="font-mono text-fg">{series[hover].counts[c]}</span></p>
              ))}
            </div>
          )}
        </div>
      )}
      <p className="mt-1 text-[11px] text-faint">Counts are distinct events (duplicate coverage collapsed), dated by event time when known, otherwise by report time. Retracted events excluded. Volume reflects source coverage as well as activity.</p>
    </div>
  );
}
