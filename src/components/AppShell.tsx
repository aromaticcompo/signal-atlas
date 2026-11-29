"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { fetchJson, LiveProvider, useLive, type Connection } from "./live";
import { relativeTime } from "./ui";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/markets", label: "Markets" },
  { href: "/analyst", label: "Analyst" },
  { href: "/briefings", label: "Briefings" },
  { href: "/watchlist", label: "Watchlist" },
  { href: "/sources", label: "Sources" },
  { href: "/modules", label: "Modules" },
];

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <LiveProvider>
      <Shell>{children}</Shell>
    </LiveProvider>
  );
}

const CONN: Record<Connection, { label: string; cls: string; dot: string }> = {
  connected: { label: "Connected", cls: "text-ok", dot: "bg-ok" },
  connecting: { label: "Connecting", cls: "text-muted", dot: "bg-faint" },
  reconnecting: { label: "Reconnecting", cls: "text-warn", dot: "bg-warn" },
  offline: { label: "Offline", cls: "text-bad", dot: "bg-bad" },
};

function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const sp = useSearchParams();
  const { connection, status, statusError, version } = useLive();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [, tick] = useState(0);

  useEffect(() => setQ(sp.get("q") ?? ""), [sp]);
  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const p = new URLSearchParams(pathname === "/" ? sp.toString() : "");
    if (q.trim()) p.set("q", q.trim());
    else p.delete("q");
    p.delete("event");
    setMobileSearchOpen(false);
    router.push(`/?${p.toString()}`);
  };
  useEffect(() => {
    fetchJson<{ unread: number }>("/api/notifications").then((r) => setUnread(r.unread)).catch(() => {});
  }, [version, pathname]);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 30_000); // refresh relative ages
    return () => clearInterval(id);
  }, []);

  const c = CONN[connection];
  const demo = status?.mode === "demo";

  return (
    <div className="flex h-full flex-col">
      <a href="#main" className="sr-only-focusable absolute left-2 top-2 z-50 rounded bg-accent px-3 py-1 text-sm text-bg">Skip to content</a>
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight" aria-label="SignalAtlas home">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--color-accent)" strokeWidth="1.5" />
            <ellipse cx="12" cy="12" rx="4" ry="9.5" fill="none" stroke="var(--color-accent)" strokeWidth="1" opacity="0.7" />
            <path d="M2.5 12h19" stroke="var(--color-accent)" strokeWidth="1" opacity="0.7" />
            <circle cx="16" cy="8" r="2" fill="var(--color-sev-high)" />
          </svg>
          <span className="hidden sm:inline">SignalAtlas</span>
        </Link>
        {status && (
          <span
            className={`rounded border px-1.5 py-px font-mono text-[10px] font-semibold uppercase tracking-wider ${demo ? "border-demo/60 text-demo" : "border-accent/50 text-accent"}`}
            title={demo ? "Synthetic demonstration data. Nothing shown is real reporting." : "Data retrieved from configured providers"}
          >
            {demo ? "Demo · synthetic" : "Connected"}
          </span>
        )}
        <nav aria-label="Primary" className="ml-2 hidden items-center gap-0.5 lg:flex">
          {NAV.map((n) => {
            const active = n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined}
                className={`rounded px-2 py-1 text-sm ${active ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <form
          role="search"
          className="ml-auto hidden max-w-xs flex-1 md:block"
          onSubmit={submitSearch}
        >
          <label htmlFor="global-search" className="sr-only">Search events</label>
          <input id="global-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search events…"
            className="w-full rounded-md border border-line bg-bg px-2.5 py-1 text-sm placeholder:text-faint focus:border-accent focus:outline-none" />
        </form>
        <div className="ml-auto flex items-center gap-2 sm:gap-3 md:ml-0">
          <button type="button" onClick={() => setMobileSearchOpen((v) => !v)} aria-expanded={mobileSearchOpen} aria-label="Search events"
            className="rounded p-1 text-muted hover:text-fg md:hidden">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
            </svg>
          </button>
          <span className={`hidden items-center gap-1.5 text-xs sm:flex ${c.cls}`} role="status" aria-live="polite">
            <span className={`h-2 w-2 rounded-full ${c.dot}`} aria-hidden />
            {c.label}
          </span>
          <span className="hidden text-xs text-muted xl:inline"
            title={`Sources are polled on a schedule, not streamed instantly. Last completed ingestion run: ${status?.lastIngestionAt ?? "none"}.`}>
            Last poll <span className="font-mono text-fg">{status?.lastIngestionAt ? relativeTime(status.lastIngestionAt) : "never"}</span>
          </span>
          <Link href="/watchlist#notifications" className="relative rounded p-1 text-muted hover:text-fg" aria-label={`Notifications: ${unread} unread`}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
            {unread > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-accent px-1 text-center font-mono text-[10px] font-bold text-bg">{unread > 99 ? "99+" : unread}</span>}
          </Link>
          <Link href="/watchlist#preferences" className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:text-fg" title="Private guest account stored in a signed cookie">
            Guest
          </Link>
        </div>
      </header>
      {mobileSearchOpen && (
        <form role="search" onSubmit={submitSearch} className="flex shrink-0 gap-1.5 border-b border-line bg-panel px-3 py-2 md:hidden">
          <label htmlFor="mobile-global-search" className="sr-only">Search events</label>
          <input id="mobile-global-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search events…" autoFocus
            className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2.5 py-1 text-sm placeholder:text-faint focus:border-accent focus:outline-none" />
          <button type="submit" className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-bg">Search</button>
        </form>
      )}
      <nav aria-label="Primary mobile" className="flex shrink-0 flex-wrap gap-1 border-b border-line bg-panel px-2 py-1 lg:hidden">
        {NAV.map((n) => {
          const active = n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
          return (
            <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined}
              className={`whitespace-nowrap rounded px-2 py-1 text-xs sm:px-2.5 sm:py-1.5 sm:text-sm ${active ? "bg-panel-2 text-fg" : "text-muted"}`}>
              {n.label}
            </Link>
          );
        })}
      </nav>
      {statusError && (
        <div role="alert" className="shrink-0 border-b border-bad/40 bg-bad/10 px-3 py-1.5 text-xs text-fg">
          Cannot reach the SignalAtlas server or database. Data shown may be out of date.
        </div>
      )}
      {status && !status.workerOnline && (
        <div role="status" className="shrink-0 border-b border-bad/40 bg-bad/10 px-3 py-1.5 text-xs text-fg">
          <strong className="text-bad">Ingestion worker offline.</strong>{" "}
          {status.workerLastBeatAt ? `Last heartbeat ${relativeTime(status.workerLastBeatAt)}.` : "No worker has reported in."}{" "}
          No new reports are being collected until a worker process runs (npm run worker).{" "}
          <Link href="/sources" className="text-accent underline">Operations</Link>
        </div>
      )}
      {status && status.stale && (
        <div role="status" className="shrink-0 border-b border-warn/40 bg-warn/10 px-3 py-1.5 text-xs text-fg">
          <strong className="text-warn">Stale data.</strong>{" "}
          {status.lastIngestionAt ? `Last successful ingestion ${relativeTime(status.lastIngestionAt)}.` : "No successful ingestion yet."}{" "}
          {demo ? "Run the worker (npm run worker) to advance the synthetic timeline." : "Check that the worker is running and providers are configured."}{" "}
          <Link href="/sources" className="text-accent underline">Source health</Link>
        </div>
      )}
      {status && !status.stale && status.degradedSources.length > 0 && (
        <div role="status" className="shrink-0 border-b border-warn/40 bg-warn/10 px-3 py-1.5 text-xs text-fg">
          <strong className="text-warn">Degraded coverage:</strong> {status.degradedSources.join(", ")}. Recent events from these sources may be missing.{" "}
          <Link href="/sources" className="text-accent underline">Details</Link>
        </div>
      )}
      <main id="main" className="min-h-0 flex-1 overflow-x-hidden">{children}</main>
    </div>
  );
}
