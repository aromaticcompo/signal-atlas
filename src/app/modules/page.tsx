"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchJson } from "@/components/live";
import { Panel, Skeleton, Tag } from "@/components/ui";
import type { ModuleStatus } from "@/lib/server/modules";

export default function ModulesPage() {
  const [mods, setMods] = useState<ModuleStatus[] | null>(null);
  useEffect(() => { fetchJson<{ modules: ModuleStatus[] }>("/api/modules").then((r) => setMods(r.modules)).catch(() => setMods([])); }, []);
  if (!mods) return <Skeleton />;
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        <div>
          <h1 className="text-xl font-semibold">Secondary modules</h1>
          <p className="mt-1 text-sm text-muted">Market sector monitoring is active (using synthetic demo quotes unless a live provider key is configured). Aircraft, maritime, and forecast modules remain unimplemented behind feature flags.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {mods.map((m) => (
            <Panel key={m.id} title={m.name} actions={<div className="flex gap-1"><Tag tone={m.enabled ? "accent" : "default"}>{m.flag}={m.enabled ? "on" : "off"}</Tag><Tag tone={m.implemented ? (m.configured ? "accent" : "demo") : "warn"}>{m.implemented ? (m.configured ? "live" : "demo fallback") : "not implemented"}</Tag></div>}>
              <p className="text-xs text-muted">{m.missingConfig.length ? <>Optional / live credentials: <span className="font-mono text-warn">{m.missingConfig.join(", ")}</span></> : "Configured."}</p>
              <p className="mt-2 text-xs text-faint">Candidate providers: {m.candidateProviders.join("; ")}</p>
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-muted">{m.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
              {m.id === "markets" && m.implemented && (
                <p className="mt-3"><Link href="/markets" className="text-xs font-medium text-accent hover:underline">Open Markets &amp; Sector Monitor →</Link></p>
              )}
            </Panel>
          ))}
        </div>
      </div>
    </div>
  );
}
