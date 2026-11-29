"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchJson, useLive } from "@/components/live";
import { EmptyState, ErrorState, Panel, SeverityBadge, Time, btn, btnPrimary, inputCls } from "@/components/ui";
import { COUNTRIES, countryName, REGIONS } from "@/lib/domain/geo";
import { CATEGORIES, CATEGORY_LABEL, SEVERITY_LABEL, type Category, type SeverityLevel } from "@/lib/domain/types";

interface Item { id: string; kind: "country" | "region" | "category"; value: string; min_severity: number; min_verification: string }
interface Notif { id: string; event_id: string | null; title: string; body: string; severity_level: SeverityLevel | null; created_at: string; read_at: string | null }
interface Prefs { timezone: string; quiet_hours_start: number | null; quiet_hours_end: number | null; email_enabled: boolean; push_enabled: boolean; digest_mode: "instant" | "hourly" | "daily" }

const label = (i: Pick<Item, "kind" | "value">) => (i.kind === "country" ? countryName(i.value) : i.kind === "category" ? CATEGORY_LABEL[i.value as Category] : i.value);

export default function WatchlistPage() {
  const { version, setTimezone } = useLive();
  const [items, setItems] = useState<Item[] | null>(null);
  const [notifs, setNotifs] = useState<Notif[] | null>(null);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [channels, setChannels] = useState({ email: false, push: false });
  const [error, setError] = useState<string | null>(null);
  const [watchNotice, setWatchNotice] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState({ kind: "country" as Item["kind"], value: "UA", minSeverity: 2, minVerification: "single_source" });
  const alreadyFollowed = items?.some((i) => i.kind === form.kind && i.value === form.value) ?? false;

  const loadItems = () => fetchJson<{ items: Item[] }>("/api/watchlist").then((r) => setItems(r.items)).catch((e) => setError(e.message));
  const loadNotifs = () => fetchJson<{ items: Notif[] }>("/api/notifications").then((r) => setNotifs(r.items)).catch((e) => setError(e.message));
  useEffect(() => { loadItems(); }, []);
  useEffect(() => { loadNotifs(); }, [version]);
  useEffect(() => {
    fetchJson<{ preferences: Prefs; channels: { email: boolean; push: boolean } }>("/api/preferences").then((r) => { setPrefs(r.preferences); setChannels(r.channels); }).catch((e) => setError(e.message));
  }, []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setWatchNotice(null);
    try {
      const r = await fetchJson<{ updated?: boolean }>("/api/watchlist", { method: "POST", body: JSON.stringify(form) });
      setWatchNotice(r.updated ? `Updated existing watchlist rule for ${label(form)}.` : `Added ${label(form)} to watchlist.`);
      loadItems();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const remove = async (id: string) => {
    setWatchNotice(null);
    await fetchJson(`/api/watchlist?id=${id}`, { method: "DELETE" });
    loadItems();
  };
  const savePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prefs) return;
    setSaved(false);
    setPrefsError(null);
    setError(null);
    if ((prefs.quiet_hours_start === null) !== (prefs.quiet_hours_end === null)) {
      setPrefsError("Set both quiet hours start and end, or set both to Off.");
      return;
    }
    try {
      await fetchJson("/api/preferences", { method: "PUT", body: JSON.stringify({
        timezone: prefs.timezone, quietHoursStart: prefs.quiet_hours_start, quietHoursEnd: prefs.quiet_hours_end,
        emailEnabled: prefs.email_enabled, pushEnabled: prefs.push_enabled, digestMode: prefs.digest_mode,
      }) });
      setTimezone(prefs.timezone);
      setSaved(true);
    } catch (err) {
      setPrefsError((err as Error).message);
    }
  };
  const valueOptions = form.kind === "country" ? COUNTRIES.map((c) => [c.iso2, c.name]) : form.kind === "region" ? REGIONS.map((r) => [r, r]) : CATEGORIES.filter((c) => c !== "other").map((c) => [c, CATEGORY_LABEL[c]]);
  const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["UTC"];

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto grid max-w-6xl gap-4 p-4 lg:grid-cols-2">
        {error && <div className="lg:col-span-2"><ErrorState message={error} /></div>}
        <Panel title="Watchlist">
          <form onSubmit={add} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="text-xs text-muted">Follow
              <select className={inputCls} value={form.kind} onChange={(e) => { const kind = e.target.value as Item["kind"]; setForm({ ...form, kind, value: kind === "country" ? "UA" : kind === "region" ? REGIONS[0] : "strike" }); }}>
                <option value="country">Country</option><option value="region">Region</option><option value="category">Category</option>
              </select>
            </label>
            <label className="text-xs text-muted">Value
              <select className={inputCls} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })}>
                {valueOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="text-xs text-muted">Alert at severity
              <select className={inputCls} value={form.minSeverity} onChange={(e) => setForm({ ...form, minSeverity: Number(e.target.value) })}>
                {[1, 2, 3, 4].map((l) => <option key={l} value={l}>{SEVERITY_LABEL[l as SeverityLevel]}+</option>)}
              </select>
            </label>
            <label className="text-xs text-muted">Verification
              <select className={inputCls} value={form.minVerification} onChange={(e) => setForm({ ...form, minVerification: e.target.value })}>
                <option value="single_source">Any report</option><option value="corroborated">Corroborated only</option>
              </select>
            </label>
            <button className={`${btnPrimary} col-span-2 sm:col-span-4`}>{alreadyFollowed ? "Update watchlist rule" : "Add to watchlist"}</button>
            {watchNotice && <p className="col-span-2 text-xs text-ok sm:col-span-4" role="status">{watchNotice}</p>}
          </form>
          {!items ? null : items.length === 0 ? <EmptyState title="Nothing followed yet">Follow countries, regions or categories to receive in-app alerts.</EmptyState> : (
            <ul className="mt-4 divide-y divide-line">
              {items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    {i.kind === "country" ? <Link className="text-accent hover:underline" href={`/regions/${i.value}`}>{label(i)}</Link> : label(i)}
                    <span className="ml-2 text-xs text-faint">{i.kind} · alerts at {SEVERITY_LABEL[i.min_severity as SeverityLevel]}+ · {i.min_verification === "corroborated" ? "corroborated only" : "any report"}</span>
                  </span>
                  <button className={btn} onClick={() => remove(i.id)} aria-label={`Remove ${label(i)}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={<span id="notifications">Notifications</span>} actions={notifs?.some((n) => !n.read_at) ? (
          <button className={btn} onClick={async () => { await fetchJson("/api/notifications", { method: "PATCH", body: JSON.stringify({ all: true }) }); loadNotifs(); }}>Mark all read</button>
        ) : null}>
          {!notifs ? null : notifs.length === 0 ? (
            <EmptyState title="No notifications">Alerts appear here when the worker ingests events matching your watchlist. Each event alerts once (again only if it becomes Critical or is retracted).</EmptyState>
          ) : (
            <ul className="-mx-4 divide-y divide-line">
              {notifs.map((n) => (
                <li key={n.id} className={`px-4 py-2 ${n.read_at ? "opacity-70" : ""}`}>
                  <div className="flex items-start gap-2">
                    {!n.read_at && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" aria-label="unread" />}
                    <div className="min-w-0 flex-1">
                      {n.event_id ? <Link href={`/?event=${n.event_id}&window=30d`} className="text-sm hover:text-accent">{n.title}</Link> : <p className="text-sm">{n.title}</p>}
                      <p className="text-xs text-muted">{n.body}</p>
                      <p className="mt-0.5 flex items-center gap-2 text-[11px] text-faint"><SeverityBadge level={n.severity_level} /><Time iso={n.created_at} /></p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={<span id="preferences">Notification preferences</span>} className="lg:col-span-2">
          {!prefs ? null : (
            <form onSubmit={savePrefs} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-xs text-muted">Display timezone
                <select className={inputCls} value={prefs.timezone} onChange={(e) => setPrefs({ ...prefs, timezone: e.target.value })}>
                  {["UTC", ...zones.filter((z) => z !== "UTC")].map((z) => <option key={z}>{z}</option>)}
                </select>
              </label>
              <fieldset className="min-w-0 text-xs text-muted">
                <legend>Quiet hours (your timezone)</legend>
                <div className="flex items-center gap-1">
                  <select aria-label="Quiet hours start" className={inputCls} value={prefs.quiet_hours_start ?? ""} onChange={(e) => { setPrefsError(null); setSaved(false); setPrefs({ ...prefs, quiet_hours_start: e.target.value === "" ? null : Number(e.target.value) }); }}>
                    <option value="">Off</option>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                  </select>
                  <span>to</span>
                  <select aria-label="Quiet hours end" className={inputCls} value={prefs.quiet_hours_end ?? ""} onChange={(e) => { setPrefsError(null); setSaved(false); setPrefs({ ...prefs, quiet_hours_end: e.target.value === "" ? null : Number(e.target.value) }); }}>
                    <option value="">Off</option>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                  </select>
                </div>
              </fieldset>
              <label className="text-xs text-muted">Delivery
                <select className={inputCls} value={prefs.digest_mode} onChange={(e) => setPrefs({ ...prefs, digest_mode: e.target.value as Prefs["digest_mode"] })}>
                  <option value="instant">Instant</option><option value="hourly">Hourly digest</option><option value="daily">Daily digest</option>
                </select>
              </label>
              <div className="space-y-1 text-xs text-muted">
                <label className="flex items-center gap-2"><input type="checkbox" disabled={!channels.email} checked={prefs.email_enabled} onChange={(e) => setPrefs({ ...prefs, email_enabled: e.target.checked })} />Email {channels.email ? "" : "(not configured: SMTP_URL, EMAIL_FROM)"}</label>
                <label className="flex items-center gap-2"><input type="checkbox" disabled checked={false} readOnly />Push (adapter not implemented)</label>
                <p>In-app notifications are always on.</p>
              </div>
              <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
                <button className={btnPrimary}>Save preferences</button>
                {saved && <span className="text-xs text-ok" role="status">Saved.</span>}
                {prefsError && <span className="text-xs text-bad" role="alert">{prefsError}</span>}
              </div>
            </form>
          )}
        </Panel>
      </div>
    </div>
  );
}
