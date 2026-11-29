// Inspect and configure sources.
//   npm run sources -- list
//   npm run sources -- set-interval <sourceId> <seconds>   (clamped to the provider minimum)
//   npm run sources -- reset-interval <sourceId>
//   npm run sources -- enable|disable <sourceId>
//   npm run sources -- poll-now <sourceId>                 (enqueue; respects the queue, not the floor check)
import { connect } from "./sql";
import { allAdapters, adapterById } from "../src/lib/ingest/registry";
import { upsertSourceRegistry } from "../src/lib/ingest/pipeline";
import { enqueue } from "../src/lib/service/queue";
import { effectiveIntervalSeconds } from "../src/lib/service/schedule-policy";
import { retireUnregistered } from "../src/lib/service/scheduler";

const [cmd, id, arg] = process.argv.slice(2);

async function main() {
  const sql = connect();
  try {
    await upsertSourceRegistry(sql, allAdapters());
    await retireUnregistered(sql, allAdapters().map((a) => a.id));
    if (cmd === "list" || !cmd) {
      const rows = await sql<{ id: string; dataset: string; status: string; interval_seconds: number | null; enabled: boolean | null; min: number; def: number; provider_min: number | null; next_run_at: Date | null; last_success_at: Date | null }[]>`
        SELECT s.id, s.dataset, coalesce(h.status, 'unknown') AS status, st.interval_seconds, st.enabled, p.min_refresh_seconds AS min, p.refresh_seconds AS def,
          h.provider_min_interval_seconds AS provider_min, h.next_run_at, h.last_success_at
        FROM sources s JOIN source_policies p ON p.source_id = s.id LEFT JOIN source_health h ON h.source_id = s.id LEFT JOIN source_settings st ON st.source_id = s.id ORDER BY s.dataset, s.id`;
      for (const r of rows) {
        const eff = effectiveIntervalSeconds({ defaultSeconds: r.def, minSeconds: r.min, overrideSeconds: r.interval_seconds, providerMinSeconds: r.provider_min });
        console.log(`${r.dataset.padEnd(9)} ${r.id.padEnd(22)} ${(r.enabled === false ? "disabled" : r.status).padEnd(12)} every ${eff}s (default ${r.def}s, floor ${r.min}s${r.provider_min ? `, provider ${r.provider_min}s` : ""}${r.interval_seconds ? `, override ${r.interval_seconds}s` : ""})  next ${r.next_run_at?.toISOString() ?? "-"}`);
      }
      return;
    }
    const a = adapterById(id ?? "");
    if (!a) throw new Error(`unknown source ${id}`);
    const p = a.getUsagePolicy();
    if (cmd === "set-interval") {
      const want = Number(arg);
      if (!Number.isInteger(want) || want < 60) throw new Error("seconds must be an integer >= 60");
      const stored = Math.max(want, p.minRefreshSeconds);
      await sql`INSERT INTO source_settings (source_id, interval_seconds, updated_by) VALUES (${a.id}, ${stored}, 'cli')
        ON CONFLICT (source_id) DO UPDATE SET interval_seconds = EXCLUDED.interval_seconds, updated_at = now(), updated_by = 'cli'`;
      await sql`UPDATE source_health SET next_run_at = LEAST(next_run_at, now() + make_interval(secs => ${stored})) WHERE source_id = ${a.id}`;
      console.log(stored > want ? `requested ${want}s is below the provider floor; stored ${stored}s` : `interval set to ${stored}s`);
    } else if (cmd === "reset-interval") {
      await sql`UPDATE source_settings SET interval_seconds = NULL, updated_at = now() WHERE source_id = ${a.id}`;
      console.log(`interval reset to default ${p.refreshSeconds}s`);
    } else if (cmd === "enable" || cmd === "disable") {
      await sql`INSERT INTO source_settings (source_id, enabled, updated_by) VALUES (${a.id}, ${cmd === "enable"}, 'cli')
        ON CONFLICT (source_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now(), updated_by = 'cli'`;
      console.log(`${a.id} ${cmd}d`);
    } else if (cmd === "poll-now") {
      const [h] = await sql<{ last_attempt_at: Date | null }[]>`SELECT last_attempt_at FROM source_health WHERE source_id = ${a.id}`;
      const earliest = h?.last_attempt_at ? h.last_attempt_at.getTime() + p.minRefreshSeconds * 1000 : 0;
      const runAfter = new Date(Math.max(Date.now(), earliest));
      const jobId = await enqueue(sql, "poll", { sourceId: a.id, dedupeKey: `poll:${a.id}`, maxAttempts: 1, priority: 2, runAfter });
      console.log(jobId ? `poll enqueued (job ${jobId}), runs at ${runAfter.toISOString()} (provider floor respected)` : "a poll for this source is already queued or running");
    } else {
      console.log("usage: list | set-interval <id> <s> | reset-interval <id> | enable <id> | disable <id> | poll-now <id>");
    }
  } finally {
    await sql.end();
  }
}
main().catch((e) => { console.error(String(e instanceof Error ? e.message : e)); process.exit(1); });
