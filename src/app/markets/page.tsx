"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { fetchJson, useLive } from "@/components/live";
import { Sparkline } from "@/components/Sparkline";
import { EmptyState, ErrorState, Panel, SeverityBadge, Skeleton, Tag, Time, btn, btnPrimary } from "@/components/ui";
import { countryName } from "@/lib/domain/geo";
import { EXCHANGE_META, isExchange, isSector, SECTOR_META, type Exchange, type MarketsPayload, type Sector, type StockQuote } from "@/lib/domain/markets";
import { CATEGORY_LABEL, type SeverityLevel } from "@/lib/domain/types";

type SortKey = "changePct" | "price" | "marketCapB" | "symbol";

function fmtPrice(val: number, symbol: string) {
  return `${symbol}${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function PriceChart({ quote }: { quote: StockQuote }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = quote.history30d;
  if (pts.length < 2) return null;

  const W = 520;
  const H = 150;
  const padL = 44;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const values = pts.map((p) => p.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => padL + (i / (pts.length - 1)) * plotW;
  const y = (v: number) => padT + plotH - ((v - min) / span) * plotH;
  const up = values[values.length - 1] >= values[0];
  const color = up ? "var(--color-ok)" : "var(--color-bad)";
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(" ");
  const ticks = [min, min + span / 2, max];

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`30-day closing price history for ${quote.symbol}`}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="#253041" strokeWidth={1} />
            <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="#73839a" fontFamily="var(--font-mono)">
              {quote.currencySymbol}{t >= 1000 ? `${(t / 1000).toFixed(1)}k` : t.toFixed(t >= 100 ? 0 : 2)}
            </text>
          </g>
        ))}
        <polyline fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={line} />
        {pts.map((p, i) => (
          <g key={p.day}>
            {hover === i && <circle cx={x(i)} cy={y(p.close)} r={3.5} fill={color} />}
            <rect
              x={x(i) - plotW / (pts.length * 2)}
              y={padT}
              width={plotW / pts.length}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          </g>
        ))}
        {[0, Math.floor(pts.length / 2), pts.length - 1].map((idx) => (
          <text key={idx} x={x(idx)} y={H - 5} textAnchor="middle" fontSize={10} fill="#73839a" fontFamily="var(--font-mono)">
            {pts[idx].day.slice(5)}
          </text>
        ))}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute right-2 top-2 rounded border border-line bg-panel px-2 py-1 font-mono text-[11px] shadow">
          {pts[hover].day}: <span className="text-fg">{fmtPrice(pts[hover].close, quote.currencySymbol)}</span>
        </div>
      )}
    </div>
  );
}

const PIN_KEY = "sa-pinned-tickers";

function MarketsInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const { version } = useLive();

  const initialSector = sp.get("sector");
  const initialExchange = sp.get("exchange");
  const [sector, setSector] = useState<Sector | "all">(isSector(initialSector) ? initialSector : "all");
  const [exchange, setExchange] = useState<Exchange | "all">(isExchange(initialExchange) ? initialExchange : "all");
  const [windowKey, setWindowKey] = useState<"24h" | "72h" | "7d" | "30d">("72h");
  const [search, setSearch] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [pinned, setPinned] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortKey>("changePct");
  const [sortDesc, setSortDesc] = useState(true);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [data, setData] = useState<MarketsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]");
      if (Array.isArray(saved)) setPinned(saved.filter((x): x is string => typeof x === "string"));
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    const paramSector = sp.get("sector");
    const paramExchange = sp.get("exchange");
    setSector(isSector(paramSector) ? paramSector : "all");
    setExchange(isExchange(paramExchange) ? paramExchange : "all");
  }, [sp]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJson<MarketsPayload>(`/api/markets?window=${windowKey}`);
      setData(res);
      setSelectedSymbol((prev) => prev ?? res.quotes[0]?.symbol ?? null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [windowKey]);

  useEffect(() => { load(); }, [load, version]);

  const selectSector = (next: Sector | "all") => {
    setSector(next);
    const p = new URLSearchParams(sp.toString());
    if (next === "all") p.delete("sector");
    else p.set("sector", next);
    const qs = p.toString();
    router.replace(qs ? `/markets?${qs}` : "/markets", { scroll: false });
  };

  const selectExchange = (next: Exchange | "all") => {
    setExchange(next);
    const p = new URLSearchParams(sp.toString());
    if (next === "all") p.delete("exchange");
    else p.set("exchange", next);
    const qs = p.toString();
    router.replace(qs ? `/markets?${qs}` : "/markets", { scroll: false });
  };

  const togglePin = (symbol: string) => {
    setPinned((prev) => {
      const next = prev.includes(symbol) ? prev.filter((s) => s !== symbol) : [...prev, symbol];
      try { localStorage.setItem(PIN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) setSortDesc((d) => !d);
    else { setSortBy(key); setSortDesc(key !== "symbol"); }
  };

  const filteredQuotes = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const list = data.quotes.filter((item) => {
      if (sector !== "all" && item.sector !== sector) return false;
      if (exchange !== "all" && item.exchange !== exchange) return false;
      if (pinnedOnly && !pinned.includes(item.symbol)) return false;
      if (q && !item.symbol.toLowerCase().includes(q) && !item.name.toLowerCase().includes(q) && !item.exchange.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      const mul = sortDesc ? -1 : 1;
      if (sortBy === "symbol") return a.symbol.localeCompare(b.symbol) * mul;
      return (a[sortBy] - b[sortBy]) * mul;
    });
  }, [data, sector, exchange, pinnedOnly, pinned, search, sortBy, sortDesc]);

  const selectedQuote = useMemo(() => {
    if (!data) return null;
    return data.quotes.find((q) => q.symbol === selectedSymbol) ?? filteredQuotes[0] ?? null;
  }, [data, selectedSymbol, filteredQuotes]);

  const activeSectorOverview = useMemo(() => {
    if (!data) return null;
    const targetSector = sector !== "all" ? sector : selectedQuote?.sector;
    return data.sectors.find((s) => s.sector === targetSector) ?? null;
  }, [data, sector, selectedQuote]);

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-4 p-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold">Markets &amp; Sector Monitor</h1>
              {data && (
                <>
                  <Tag tone={data.mode === "synthetic" ? "demo" : "accent"}>
                    {data.mode === "synthetic" ? "Synthetic demo quotes" : `Live · ${data.provider}`}
                  </Tag>
                  <Tag tone={data.marketOpen ? "accent" : "default"}>
                    {data.marketOpen ? "US Market Open" : "US Market Closed"}
                  </Tag>
                </>
              )}
            </div>
            <p className="mt-1 text-sm text-muted">
              Track Defense, Medical, Tech, Education, Finance, and Hardware equities across NASDAQ, NYSE, NSE, BSE, Europe, Shanghai, and Singapore alongside SignalAtlas world activity.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1" role="group" aria-label="World activity window">
              {(["24h", "72h", "7d", "30d"] as const).map((w) => (
                <button
                  key={w}
                  aria-pressed={windowKey === w}
                  onClick={() => setWindowKey(w)}
                  className={`rounded border px-2 py-1 font-mono text-xs ${windowKey === w ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-fg"}`}
                >
                  {w}
                </button>
              ))}
            </div>
            <button className={btn} onClick={load} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
            <Link href="/" className={btnPrimary}>World Map →</Link>
          </div>
        </div>

        {error && <ErrorState message={error} onRetry={load} />}

        {/* World Activity Summary Banner */}
        {data && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-line bg-panel px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">World events ({data.window})</p>
              <p className="mt-1 font-mono text-xl font-semibold text-fg">{data.worldActivity.totalEvents}</p>
              <p className="text-xs text-muted">{data.worldActivity.highSeverityEvents} High/Critical across {data.worldActivity.activeCountries} countries</p>
            </div>
            <div className="rounded-lg border border-line bg-panel px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Tracked markets &amp; tickers</p>
              <p className="mt-1 font-mono text-xl font-semibold text-fg">{data.exchanges.length} exchanges · {data.quotes.length} stocks</p>
              <p className="text-xs text-muted">{data.sectors.length} sectors · {pinned.length} pinned</p>
            </div>
            <div className="rounded-lg border border-line bg-panel px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Quotes updated</p>
              <p className="mt-1 font-mono text-sm font-medium text-fg"><Time iso={data.asOf} /></p>
              <p className="text-xs text-muted">Source: {data.provider}</p>
            </div>
          </div>
        )}

        {/* Global Exchanges Filter Bar */}
        {data && (
          <div className="rounded-lg border border-line bg-panel p-3" aria-label="Global stock exchanges">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-faint">Global exchanges</h2>
              {exchange !== "all" && (
                <button className="text-xs text-accent hover:underline" onClick={() => selectExchange("all")}>Show all exchanges</button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={exchange === "all"}
                onClick={() => selectExchange("all")}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${exchange === "all" ? "border-accent bg-accent/15 text-accent" : "border-line bg-bg/60 text-muted hover:text-fg"}`}
              >
                All ({data.quotes.length})
              </button>
              {data.exchanges.map((ex) => {
                const active = exchange === ex.exchange;
                const up = ex.avgChangePct >= 0;
                return (
                  <button
                    key={ex.exchange}
                    type="button"
                    aria-pressed={active}
                    onClick={() => selectExchange(active ? "all" : ex.exchange)}
                    title={`${ex.name} (${ex.currency}) · ${ex.isOpen ? "Market Open" : "Market Closed"} · ${ex.gainers} up, ${ex.losers} down`}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs ${active ? "border-accent bg-accent/15 text-fg" : "border-line bg-bg/60 text-muted hover:border-line-strong hover:text-fg"}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${ex.isOpen ? "bg-ok" : "bg-faint"}`} aria-label={ex.isOpen ? "Open" : "Closed"} />
                    <span className="font-medium">{ex.shortName}</span>
                    <span className={`font-mono tabular-nums ${up ? "text-ok" : "text-bad"}`}>
                      {up ? "+" : ""}{ex.avgChangePct.toFixed(2)}%
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 6 Sector Cards */}
        {!data && loading ? (
          <Skeleton lines={6} />
        ) : data ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.sectors.map((s) => {
                const active = sector === s.sector;
                const up = s.avgChangePct >= 0;
                return (
                  <button
                    key={s.sector}
                    type="button"
                    onClick={() => selectSector(active ? "all" : s.sector)}
                    aria-pressed={active}
                    className={`rounded-lg border p-3.5 text-left transition ${active ? "border-accent bg-accent/10" : "border-line bg-panel hover:border-line-strong"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="flex items-center gap-2 text-sm font-semibold text-fg">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} aria-hidden />
                          {s.label}
                        </p>
                        <p className="mt-0.5 text-xs text-muted">{s.gainers} up · {s.losers} down · {s.tickerCount} tickers</p>
                      </div>
                      <span className={`font-mono text-sm font-semibold tabular-nums ${up ? "text-ok" : "text-bad"}`}>
                        {up ? "+" : ""}{s.avgChangePct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="mt-3 flex items-end justify-between gap-2">
                      <div className="space-y-0.5 text-[11px] text-faint">
                        {s.topMover && (
                          <p>
                            Top mover: <span className="font-mono text-fg">{s.topMover.symbol}</span>{" "}
                            <span className={s.topMover.changePct >= 0 ? "font-mono text-ok" : "font-mono text-bad"}>
                              {s.topMover.changePct >= 0 ? "+" : ""}{s.topMover.changePct.toFixed(2)}%
                            </span>
                          </p>
                        )}
                        <p>
                          World signals ({data.window}): <span className="font-mono text-fg">{s.relatedEventCount}</span>
                          {s.highSeverityEventCount > 0 && <span className="ml-1 text-warn">({s.highSeverityEventCount} High+)</span>}
                        </p>
                      </div>
                      <Sparkline values={s.sparkline} color={s.color} ariaLabel={`${s.shortLabel} 30-day trend`} />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Main Grid: Stock Table + Selected Stock & Geopolitical Context */}
            <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
              <Panel
                title={`${sector === "all" ? "All sectors" : SECTOR_META[sector].label}${exchange === "all" ? "" : ` · ${EXCHANGE_META[exchange].shortName}`} (${filteredQuotes.length})`}
                actions={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(sector !== "all" || exchange !== "all") && (
                      <button className={btn} onClick={() => { selectSector("all"); selectExchange("all"); }}>Reset filters</button>
                    )}
                    <button
                      aria-pressed={pinnedOnly}
                      onClick={() => setPinnedOnly((p) => !p)}
                      className={btn}
                    >
                      {pinnedOnly ? `★ Pinned (${pinned.length})` : `☆ Pinned (${pinned.length})`}
                    </button>
                  </div>
                }
              >
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <label htmlFor="market-search" className="sr-only">Filter tickers</label>
                  <input
                    id="market-search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search symbol, company, or exchange (e.g. NVDA, HAL.NS, SAP.DE, DBS)…"
                    className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                  {search && (
                    <button className={btn} onClick={() => setSearch("")}>Clear</button>
                  )}
                </div>

                {filteredQuotes.length === 0 ? (
                  <EmptyState title="No matching stocks">
                    <p>{pinnedOnly ? "Star stocks below to add them to your pinned watchlist." : "Try clearing your search or selecting another sector."}</p>
                  </EmptyState>
                ) : (
                  <div className="scroll-thin overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-line text-faint">
                        <tr>
                          <th className="py-2 pr-2 font-medium w-7"><span className="sr-only">Pin</span></th>
                          <th className="py-2 pr-3 font-medium">
                            <button onClick={() => toggleSort("symbol")} className="hover:text-fg">Symbol {sortBy === "symbol" ? (sortDesc ? "↓" : "↑") : ""}</button>
                          </th>
                          <th className="py-2 pr-3 font-medium">Sector</th>
                          <th className="py-2 pr-3 text-right font-medium">
                            <button onClick={() => toggleSort("price")} className="hover:text-fg">Price {sortBy === "price" ? (sortDesc ? "↓" : "↑") : ""}</button>
                          </th>
                          <th className="py-2 pr-3 text-right font-medium">
                            <button onClick={() => toggleSort("changePct")} className="hover:text-fg">Day % {sortBy === "changePct" ? (sortDesc ? "↓" : "↑") : ""}</button>
                          </th>
                          <th className="hidden py-2 pr-3 text-right font-medium sm:table-cell">
                            <button onClick={() => toggleSort("marketCapB")} className="hover:text-fg">Mkt Cap {sortBy === "marketCapB" ? (sortDesc ? "↓" : "↑") : ""}</button>
                          </th>
                          <th className="hidden py-2 text-right font-medium md:table-cell">30d</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/60">
                        {filteredQuotes.map((q) => {
                          const isSelected = selectedQuote?.symbol === q.symbol;
                          const isPinned = pinned.includes(q.symbol);
                          const up = q.changePct >= 0;
                          const sm = SECTOR_META[q.sector];
                          return (
                            <tr
                              key={q.symbol}
                              onClick={() => setSelectedSymbol(q.symbol)}
                              className={`cursor-pointer ${isSelected ? "bg-accent/10" : "hover:bg-panel-2/60"}`}
                            >
                              <td className="py-2 pr-2" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => togglePin(q.symbol)}
                                  aria-pressed={isPinned}
                                  aria-label={isPinned ? `Unpin ${q.symbol}` : `Pin ${q.symbol}`}
                                  className={`text-sm ${isPinned ? "text-accent" : "text-faint hover:text-fg"}`}
                                >
                                  {isPinned ? "★" : "☆"}
                                </button>
                              </td>
                              <td className="py-2 pr-3">
                                <p className="font-mono font-semibold text-fg">
                                  {q.symbol}{" "}
                                  <span className="rounded border border-line px-1 py-px text-[10px] font-normal text-faint">{EXCHANGE_META[q.exchange].shortName}</span>
                                </p>
                                <p className="truncate text-[11px] text-muted max-w-[160px]">{q.name}</p>
                              </td>
                              <td className="py-2 pr-3">
                                <span className="inline-flex items-center gap-1.5 text-muted">
                                  <span className="h-2 w-2 rounded-full" style={{ background: sm.color }} aria-hidden />
                                  {sm.shortLabel}
                                </span>
                              </td>
                              <td className="py-2 pr-3 text-right font-mono tabular-nums text-fg">{fmtPrice(q.price, q.currencySymbol)}</td>
                              <td className={`py-2 pr-3 text-right font-mono tabular-nums font-medium ${up ? "text-ok" : "text-bad"}`}>
                                {up ? "+" : ""}{q.changePct.toFixed(2)}%
                              </td>
                              <td className="hidden py-2 pr-3 text-right font-mono tabular-nums text-muted sm:table-cell">
                                {q.marketCapB >= 1000 ? `$${(q.marketCapB / 1000).toFixed(2)}T` : `$${q.marketCapB.toFixed(1)}B`}
                              </td>
                              <td className="hidden py-2 text-right md:table-cell">
                                <div className="inline-block">
                                  <Sparkline values={q.history30d.map((p) => p.close)} width={72} height={20} />
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>

              {/* Right Column: Selected Stock Detail + Related World Events */}
              <div className="space-y-4">
                {selectedQuote && (
                  <Panel
                    title={
                      <span className="flex items-center gap-2">
                        <span className="font-mono">{selectedQuote.symbol}</span>
                        <span className="text-xs font-normal text-muted">{selectedQuote.exchange}</span>
                      </span>
                    }
                    actions={
                      <button className={btn} onClick={() => togglePin(selectedQuote.symbol)}>
                        {pinned.includes(selectedQuote.symbol) ? "★ Pinned" : "☆ Pin"}
                      </button>
                    }
                  >
                    <p className="text-sm font-medium text-fg">{selectedQuote.name}</p>
                    <p className="mt-0.5 text-xs text-muted">{EXCHANGE_META[selectedQuote.exchange].name} ({selectedQuote.currency}) · {SECTOR_META[selectedQuote.sector].label}</p>
                    <div className="mt-3 flex items-baseline gap-2">
                      <span className="font-mono text-2xl font-semibold tabular-nums text-fg">{fmtPrice(selectedQuote.price, selectedQuote.currencySymbol)}</span>
                      <span className={`font-mono text-sm font-medium tabular-nums ${selectedQuote.change >= 0 ? "text-ok" : "text-bad"}`}>
                        {selectedQuote.change >= 0 ? "+" : ""}{selectedQuote.change.toFixed(2)} ({selectedQuote.changePct >= 0 ? "+" : ""}{selectedQuote.changePct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="mt-3">
                      <PriceChart quote={selectedQuote} />
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3 text-xs">
                      <div>
                        <dt className="text-faint">Day range</dt>
                        <dd className="font-mono text-fg">{fmtPrice(selectedQuote.dayLow, selectedQuote.currencySymbol)} – {fmtPrice(selectedQuote.dayHigh, selectedQuote.currencySymbol)}</dd>
                      </div>
                      <div>
                        <dt className="text-faint">Volume</dt>
                        <dd className="font-mono text-fg">{selectedQuote.volumeM.toFixed(2)}M</dd>
                      </div>
                      <div>
                        <dt className="text-faint">Market cap</dt>
                        <dd className="font-mono text-fg">
                          {selectedQuote.marketCapB >= 1000 ? `$${(selectedQuote.marketCapB / 1000).toFixed(2)}T` : `$${selectedQuote.marketCapB.toFixed(1)}B`}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-faint">Sector exposure</dt>
                        <dd className="text-muted">{SECTOR_META[selectedQuote.sector].relatedCategories.map((c) => CATEGORY_LABEL[c]).join(", ")}</dd>
                      </div>
                    </dl>
                  </Panel>
                )}

                {activeSectorOverview && (
                  <Panel
                    title={`World activity · ${activeSectorOverview.shortLabel}`}
                    actions={
                      <Link href={`/?window=${data.window}`} className="text-xs text-accent hover:underline">
                        Open map →
                      </Link>
                    }
                  >
                    <p className="text-xs text-muted">{activeSectorOverview.description}</p>
                    {activeSectorOverview.relatedEvents.length === 0 ? (
                      <p className="mt-3 text-xs text-faint">No matching world events in the last {data.window}.</p>
                    ) : (
                      <ul className="mt-3 divide-y divide-line/60">
                        {activeSectorOverview.relatedEvents.map((ev) => (
                          <li key={ev.id} className="py-2">
                            <Link href={`/?event=${ev.id}&window=30d`} className="block text-xs font-medium text-fg hover:text-accent">
                              {ev.title}
                            </Link>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-faint">
                              <SeverityBadge level={ev.severityLevel as SeverityLevel | null} />
                              <span>{CATEGORY_LABEL[ev.category]}</span>
                              {ev.countryCodes.length > 0 && <span>{ev.countryCodes.map(countryName).join(", ")}</span>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                )}
              </div>
            </div>

            <footer className="rounded-lg border border-line bg-panel px-4 py-3 text-xs text-faint">
              <p>
                {data.mode === "synthetic"
                  ? "Synthetic market quotes are shown because MARKET_DATA_PROVIDER and MARKET_DATA_API_KEY are not configured (set MARKET_DATA_PROVIDER=finnhub and MARKET_DATA_API_KEY to enable live quotes)."
                  : `Quotes provided by ${data.provider} (cached up to 60s).`}
                {" "}Co-occurrence between geopolitical events and sector price movement does not imply causation. Not financial advice.
              </p>
            </footer>
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function MarketsPage() {
  return <Suspense fallback={<Skeleton lines={8} />}><MarketsInner /></Suspense>;
}
