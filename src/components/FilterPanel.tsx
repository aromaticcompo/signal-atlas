"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { EventFilters } from "@/lib/domain/filters";
import { countryName, REGIONS } from "@/lib/domain/geo";
import { CATEGORIES, CATEGORY_LABEL, SEVERITY_LABEL, TIME_WINDOWS, VERIFICATION, VERIFICATION_LABEL, type Category, type SeverityLevel, type Verification } from "@/lib/domain/types";
import { fetchJson, useLive } from "./live";
import { SeverityIcon, btn } from "./ui";

interface Meta { countries: { iso2: string; name: string; region: string }[]; publishers: string[] }
interface WatchItem { id: string; kind: string; value: string }

const WINDOW_LABEL: Record<string, string> = { "6h": "6 h", "24h": "24 h", "72h": "72 h", "7d": "7 d", "14d": "14 d", "30d": "30 d" };

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0 border-b border-line px-3 py-3">
      <legend className="mb-2 px-0 text-[11px] font-semibold uppercase tracking-wider text-faint">{title}</legend>
      {children}
    </fieldset>
  );
}

function toggle<T>(xs: T[], x: T) {
  return xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x];
}

export function FilterPanel({ filters, setFilters }: { filters: EventFilters; setFilters: (p: Partial<EventFilters>) => void }) {
  const { version } = useLive();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [watch, setWatch] = useState<WatchItem[]>([]);
  const [country, setCountry] = useState("");
  const [countryError, setCountryError] = useState<string | null>(null);

  useEffect(() => {
    fetchJson<Meta>("/api/meta").then(setMeta).catch(() => {});
  }, [version]);
  useEffect(() => {
    fetchJson<{ items: WatchItem[] }>("/api/watchlist").then((r) => setWatch(r.items)).catch(() => {});
  }, []);

  const active =
    filters.country.length + filters.category.length + filters.verification.length + filters.source.length + (filters.region ? 1 : 0) + (filters.minSeverity ? 1 : 0) + (filters.q ? 1 : 0) + (filters.bookmarked ? 1 : 0);

  const addWatch = async (kind: "country" | "region", value: string) => {
    const r = await fetchJson<{ item: WatchItem }>("/api/watchlist", { method: "POST", body: JSON.stringify({ kind, value }) });
    setWatch((w) => [...w.filter((x) => x.id !== r.item.id), r.item]);
  };

  return (
    <div className="text-sm">
      <div className="flex items-center justify-between px-3 py-2.5">
        <h2 className="text-sm font-semibold">Filters {active > 0 && <span className="ml-1 rounded bg-accent/20 px-1.5 font-mono text-[11px] text-accent">{active}</span>}</h2>
        {active > 0 && (
          <button className="text-xs text-accent hover:underline" onClick={() => setFilters({ q: undefined, country: [], region: undefined, category: [], verification: [], source: [], minSeverity: undefined, bookmarked: false })}>
            Clear all
          </button>
        )}
      </div>

      <Group title="Time window (reported)">
        <div className="grid grid-cols-3 gap-1">
          {Object.keys(TIME_WINDOWS).map((w) => (
            <button key={w} aria-pressed={filters.window === w} onClick={() => setFilters({ window: w as EventFilters["window"] })}
              className={`rounded border px-2 py-1 font-mono text-xs ${filters.window === w ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-fg"}`}>
              {WINDOW_LABEL[w]}
            </button>
          ))}
        </div>
      </Group>

      <Group title="Geography">
        <label htmlFor="f-region" className="sr-only">Region</label>
        <select id="f-region" value={filters.region ?? ""} onChange={(e) => setFilters({ region: (e.target.value || undefined) as EventFilters["region"] })}
          className="mb-2 w-full rounded-md border border-line bg-bg px-2 py-1.5 text-sm">
          <option value="">All regions</option>
          {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <form className="flex gap-1" onSubmit={(e) => {
          e.preventDefault();
          const trimmed = country.trim();
          if (!trimmed) { setCountryError("Enter a country name or ISO code."); return; }
          const c = meta?.countries.find((x) => x.name.toLowerCase() === trimmed.toLowerCase() || x.iso2 === trimmed.toUpperCase());
          if (!c) { setCountryError(`No matching country for "${trimmed}".`); return; }
          setCountryError(null);
          setFilters({ country: [...new Set([...filters.country, c.iso2])] });
          setCountry("");
        }}>
          <label htmlFor="f-country" className="sr-only">Add country</label>
          <input id="f-country" list="f-country-list" value={country} onChange={(e) => { setCountry(e.target.value); if (countryError) setCountryError(null); }} placeholder="Add country…"
            aria-invalid={countryError ? true : undefined}
            className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1 text-sm placeholder:text-faint" />
          <datalist id="f-country-list">{meta?.countries.map((c) => <option key={c.iso2} value={c.name} />)}</datalist>
          <button className={btn} type="submit">Add</button>
        </form>
        {countryError && <p className="mt-1 text-xs text-bad" role="alert">{countryError}</p>}
        {filters.country.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1">
            {filters.country.map((c) => (
              <li key={c} className="inline-flex items-center gap-1 rounded border border-accent/40 bg-accent/10 py-0.5 pl-2 pr-1 text-xs text-accent">
                <Link href={`/regions/${c}`} className="hover:underline">{countryName(c)}</Link>
                <button aria-label={`Remove ${countryName(c)}`} onClick={() => setFilters({ country: filters.country.filter((x) => x !== c) })} className="px-1 hover:text-fg">✕</button>
              </li>
            ))}
          </ul>
        )}
        {filters.region && <Link href={`/regions/${filters.region.toLowerCase().replace(/[^a-z]+/g, "-")}`} className="mt-2 block text-xs text-accent hover:underline">{filters.region} overview →</Link>}
      </Group>

      <Group title="Category">
        <div className="space-y-1">
          {CATEGORIES.filter((c) => c !== "other").map((c) => (
            <label key={c} className="flex cursor-pointer items-center gap-2 text-sm text-muted hover:text-fg">
              <input type="checkbox" className="accent-cyan-400" checked={filters.category.includes(c)} onChange={() => setFilters({ category: toggle<Category>(filters.category, c) })} />
              {CATEGORY_LABEL[c]}
            </label>
          ))}
        </div>
      </Group>

      <Group title="Minimum severity">
        <div className="grid grid-cols-2 gap-1">
          <button aria-pressed={!filters.minSeverity} onClick={() => setFilters({ minSeverity: undefined })}
            className={`rounded border px-2 py-1 text-xs ${!filters.minSeverity ? "border-accent bg-accent/15 text-accent" : "border-line text-muted"}`}>Any</button>
          {([1, 2, 3, 4] as SeverityLevel[]).map((l) => (
            <button key={l} aria-pressed={filters.minSeverity === l} onClick={() => setFilters({ minSeverity: l })}
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs ${filters.minSeverity === l ? "border-accent bg-accent/15 text-fg" : "border-line text-muted"}`}>
              <SeverityIcon level={l} size={10} />{SEVERITY_LABEL[l]}+
            </button>
          ))}
        </div>
      </Group>

      <Group title="Verification">
        <div className="space-y-1">
          {VERIFICATION.map((v) => (
            <label key={v} className="flex cursor-pointer items-center gap-2 text-sm text-muted hover:text-fg">
              <input type="checkbox" className="accent-cyan-400" checked={filters.verification.includes(v)} onChange={() => setFilters({ verification: toggle<Verification>(filters.verification, v) })} />
              {VERIFICATION_LABEL[v]}
            </label>
          ))}
        </div>
      </Group>

      <Group title="Source / publisher">
        <label htmlFor="f-source" className="sr-only">Publisher</label>
        <select id="f-source" value="" onChange={(e) => e.target.value && setFilters({ source: [...new Set([...filters.source, e.target.value])] })}
          className="w-full rounded-md border border-line bg-bg px-2 py-1.5 text-sm">
          <option value="">Add publisher…</option>
          {meta?.publishers.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        {filters.source.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1">
            {filters.source.map((s) => (
              <li key={s} className="inline-flex items-center gap-1 rounded border border-line py-0.5 pl-2 pr-1 text-xs text-muted">
                {s}<button aria-label={`Remove ${s}`} onClick={() => setFilters({ source: filters.source.filter((x) => x !== s) })} className="px-1 hover:text-fg">✕</button>
              </li>
            ))}
          </ul>
        )}
      </Group>

      <Group title="Watchlist">
        {watch.length === 0 ? (
          <p className="text-xs text-muted">Nothing followed yet.</p>
        ) : (
          <ul className="space-y-1">
            {watch.filter((w) => w.kind !== "category").map((w) => (
              <li key={w.id}>
                <button className="text-left text-sm text-muted hover:text-accent"
                  onClick={() => (w.kind === "country" ? setFilters({ country: [w.value], region: undefined }) : setFilters({ region: w.value as EventFilters["region"], country: [] }))}>
                  {w.kind === "country" ? countryName(w.value) : w.value}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap gap-1">
          {filters.country.map((c) => !watch.some((w) => w.kind === "country" && w.value === c) && (
            <button key={c} className={btn} onClick={() => addWatch("country", c)}>+ Follow {countryName(c)}</button>
          ))}
          {filters.region && !watch.some((w) => w.kind === "region" && w.value === filters.region) && (
            <button className={btn} onClick={() => addWatch("region", filters.region!)}>+ Follow {filters.region}</button>
          )}
        </div>
        <Link href="/watchlist" className="mt-2 block text-xs text-accent hover:underline">Manage watchlist & alerts →</Link>
      </Group>
    </div>
  );
}
