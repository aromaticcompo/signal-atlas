"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { mergeMarketTicks, type MarketsPayload, type MarketTicksPayload } from "@/lib/domain/markets";
import { fetchJson, useLive } from "./live";

const ALERT_THRESHOLD_PCT = 3;

/** Compact real-time sector performance strip shown at the top of the main world dashboard. */
export function MarketStrip() {
  const { version } = useLive();
  const [data, setData] = useState<MarketsPayload | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchJson<MarketsPayload>("/api/markets?window=72h")
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [version]);

  useEffect(() => {
    if (collapsed) return;
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      fetchJson<MarketTicksPayload>("/api/markets/ticks")
        .then((ticks) => setData((prev) => (prev ? mergeMarketTicks(prev, ticks) : prev)))
        .catch(() => {});
    };
    const id = setInterval(poll, 8_000);
    return () => clearInterval(id);
  }, [collapsed]);

  if (!data) return null;

  const alertCount = data.quotes.filter((q) => Math.abs(q.changePct) >= ALERT_THRESHOLD_PCT).length;

  return (
    <div className="shrink-0 border-b border-line bg-panel/95 px-3 py-1.5 text-xs" aria-label="Sector market monitor">
      <div className="flex items-center gap-2">
        <Link href="/markets" className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-fg hover:text-accent">
          <span className="h-1.5 w-1.5 rounded-full bg-ok animate-pulse" aria-hidden />
          Sectors
        </Link>
        <span className={`hidden shrink-0 rounded border px-1 py-px font-mono text-[10px] uppercase sm:inline ${data.mode === "synthetic" ? "border-demo/50 text-demo" : "border-ok/40 text-ok"}`}>
          {data.mode === "synthetic" ? "Demo · 8s" : `${data.provider} · 8s`}
        </span>
        {!collapsed && (
          <div className="scroll-thin flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
            {data.sectors.map((s) => {
              const up = s.avgChangePct >= 0;
              return (
                <Link
                  key={s.sector}
                  href={`/markets?sector=${s.sector}`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded border border-line bg-bg/60 px-2 py-0.5 hover:border-accent/60"
                  title={`${s.label}: ${up ? "+" : ""}${s.avgChangePct.toFixed(2)}% avg · ${s.relatedEventCount} related world events (72h)`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden />
                  <span className="text-muted">{s.shortLabel}</span>
                  <span className={`font-mono tabular-nums font-medium ${up ? "text-ok" : "text-bad"}`}>
                    {up ? "+" : ""}{s.avgChangePct.toFixed(2)}%
                  </span>
                  {s.highSeverityEventCount > 0 && (
                    <span className="rounded bg-warn/15 px-1 font-mono text-[10px] text-warn" title={`${s.highSeverityEventCount} High/Critical world events`}>
                      {s.highSeverityEventCount}
                    </span>
                  )}
                </Link>
              );
            })}
            {alertCount > 0 && (
              <Link
                href="/markets?alerts=1"
                className="inline-flex shrink-0 items-center gap-1 rounded border border-warn/50 bg-warn/10 px-2 py-0.5 font-mono text-[11px] font-medium text-warn hover:bg-warn/20"
                title={`${alertCount} stock(s) moving ±${ALERT_THRESHOLD_PCT}% or more`}
              >
                ▲ {alertCount} alert{alertCount === 1 ? "" : "s"}
              </Link>
            )}
          </div>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Link href="/markets" className="hidden text-[11px] text-accent hover:underline sm:inline">
            Full monitor →
          </Link>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            className="rounded px-1.5 py-0.5 text-[11px] text-faint hover:text-fg"
          >
            {collapsed ? "Show" : "Hide"}
          </button>
        </div>
      </div>
    </div>
  );
}
