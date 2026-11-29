// Seeds the DEMO dataset by running the synthetic adapter through the real
// ingestion pipeline (dedupe, syndication, correlation, claims, revisions).
//   npm run db:seed            idempotent: re-running creates no duplicates
//   npm run db:seed -- --reset delete all demo data first
import { connect } from "./sql";
import { migrate } from "./migrate";
import { demoAdapter } from "../src/lib/ingest/adapters/demo";
import { runSource } from "../src/lib/ingest/runner";
import { generateDueBriefings } from "../src/lib/server/briefings-core";

async function main() {
  await migrate();
  const sql = connect();
  try {
    if (process.argv.includes("--reset")) {
      await sql`DELETE FROM events WHERE dataset = 'demo'`;
      await sql`DELETE FROM source_documents WHERE dataset = 'demo'`;
      await sql`DELETE FROM briefings WHERE dataset = 'demo'`;
      await sql`DELETE FROM ingestion_runs WHERE dataset = 'demo'`;
      await sql`UPDATE source_health SET checkpoint = NULL, last_success_at = NULL, next_run_at = NULL WHERE source_id = ${demoAdapter.id}`;
      console.log("demo dataset cleared");
    }
    // Backfill 36 days so the activity index has a 28-day baseline.
    const t0 = Date.now();
    const s = await runSource(sql, demoAdapter, { lookbackHours: 24 * 36 });
    console.log(`demo ingestion: ${s.inserted} new docs, ${s.duplicates} duplicates, ${s.eventsCreated} events created, ${s.failed} failed (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    const b = await generateDueBriefings(sql, "demo");
    const [c] = await sql<{ events: number; docs: number }[]>`SELECT (SELECT count(*)::int FROM events WHERE dataset='demo') AS events, (SELECT count(*)::int FROM source_documents WHERE dataset='demo') AS docs`;
    console.log(`briefings generated: ${b}; totals: ${c.events} events from ${c.docs} documents`);
  } finally {
    await sql.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
