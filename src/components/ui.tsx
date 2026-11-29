"use client";
import type { ReactNode } from "react";
import { SEVERITY_LABEL, VERIFICATION_LABEL, type SeverityLevel, type Verification } from "@/lib/domain/types";
import { useLive } from "./live";

export const SEVERITY_COLOR: Record<SeverityLevel, string> = {
  4: "var(--color-sev-critical)",
  3: "var(--color-sev-high)",
  2: "var(--color-sev-elevated)",
  1: "var(--color-sev-low)",
};

/** Severity never relies on colour alone: shape + text label + colour. */
export function SeverityIcon({ level, size = 12 }: { level: SeverityLevel | null; size?: number }) {
  const c = level ? SEVERITY_COLOR[level] : "var(--color-faint)";
  const s = size;
  if (level === 4) return <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden><path d="M6 0.5 11.5 11H0.5Z" fill={c} /></svg>;
  if (level === 3) return <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden><path d="M6 0.5 11.5 6 6 11.5 0.5 6Z" fill={c} /></svg>;
  if (level === 2) return <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden><rect x="1.5" y="1.5" width="9" height="9" fill={c} /></svg>;
  if (level === 1) return <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden><circle cx="6" cy="6" r="4.5" fill={c} /></svg>;
  return <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden><circle cx="6" cy="6" r="4.5" fill="none" stroke={c} strokeWidth="1.5" strokeDasharray="2 2" /></svg>;
}

export function SeverityBadge({ level, compact = false }: { level: SeverityLevel | null; compact?: boolean }) {
  const label = level ? SEVERITY_LABEL[level] : "Not assessed";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: level ? SEVERITY_COLOR[level] : "var(--color-muted)" }} title={`Severity: ${label}`}>
      <SeverityIcon level={level} />
      {compact ? <span className="sr-only">Severity: {label}</span> : <span>{label}</span>}
    </span>
  );
}

const VER_STYLE: Record<Verification, string> = {
  corroborated: "border-ok/40 text-ok",
  single_source: "border-line-strong text-muted",
  disputed: "border-warn/50 text-warn",
  retracted: "border-bad/50 text-bad line-through decoration-1",
};
const VER_ICON: Record<Verification, string> = { corroborated: "✓✓", single_source: "✓", disputed: "⇄", retracted: "✕" };

export function VerificationBadge({ status }: { status: Verification }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-px text-[11px] font-medium ${VER_STYLE[status]}`} title={`Verification: ${VERIFICATION_LABEL[status]}`}>
      <span aria-hidden className="font-mono text-[10px] no-underline">{VER_ICON[status]}</span>
      {VERIFICATION_LABEL[status]}
    </span>
  );
}

export function Tag({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "accent" | "warn" | "demo" }) {
  const cls = { default: "border-line text-muted", accent: "border-accent/40 text-accent", warn: "border-warn/50 text-warn", demo: "border-demo/50 text-demo" }[tone];
  return <span className={`inline-flex items-center rounded border px-1.5 py-px text-[11px] ${cls}`}>{children}</span>;
}

export function formatTime(iso: string | null | undefined, tz: string, opts: { date?: boolean; seconds?: boolean } = {}) {
  if (!iso) return "—";
  const d = new Date(iso);
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, year: opts.date === false ? undefined : "numeric", month: opts.date === false ? undefined : "short", day: opts.date === false ? undefined : "2-digit",
      hour: "2-digit", minute: "2-digit", second: opts.seconds ? "2-digit" : undefined, hourCycle: "h23",
    }).format(d);
    return parts;
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ") + "Z";
  }
}

export function relativeTime(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "unknown";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 0) return "in the future";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** Timestamp in the user's timezone, monospace, with full UTC in the tooltip. */
export function Time({ iso, relative = false, className = "" }: { iso: string | null | undefined; relative?: boolean; className?: string }) {
  const { timezone } = useLive();
  if (!iso) return <span className={`font-mono text-faint ${className}`}>—</span>;
  return (
    <time dateTime={iso} title={`${iso.replace("T", " ").slice(0, 19)} UTC`} className={`font-mono tabular-nums ${className}`}>
      {relative ? relativeTime(iso) : formatTime(iso, timezone)}
    </time>
  );
}

export function Panel({ title, children, actions, className = "" }: { title?: ReactNode; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-line bg-panel ${className}`}>
      {title && (
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h2 className="text-sm font-semibold text-fg">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-10 text-center">
      <p className="text-sm font-medium text-fg">{title}</p>
      {children && <div className="max-w-sm text-xs text-muted">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-3 rounded-md border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-fg">
      <p>{message}</p>
      {onRetry && <button onClick={onRetry} className="mt-1 text-xs text-accent underline">Retry</button>}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-2 p-3" aria-hidden>
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="h-3 animate-pulse rounded bg-panel-2" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

export const btn = "inline-flex items-center justify-center gap-1.5 rounded-md border border-line bg-panel-2 px-2.5 py-1.5 text-xs font-medium text-fg hover:border-line-strong hover:bg-line disabled:opacity-50";
export const btnPrimary = "inline-flex items-center justify-center gap-1.5 rounded-md border border-accent/60 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-50";
export const inputCls = "w-full rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm text-fg placeholder:text-faint focus:border-accent focus:outline-none";
