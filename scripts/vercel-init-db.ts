// Runs during Vercel builds when DATABASE_URL is configured: applies any
// pending SQL migrations and seeds the demo dataset once if the database is empty.
import { demoAdapter } from "../src/lib/ingest/adapters/demo";
import { runSource } from "../src/lib/ingest/runner";
import { generateDueBriefings } from "../src/lib/server/briefings-core";
import { migrate } from "./migrate";
import { connect } from "./sql";

async function main() {
  if (!process.env.VERCEL || !process.env.DATABASE_URL) {
    return;
  }
  console.log("Vercel build: verifying database migrations and seed data...");
  await migrate();
  const sql = connect();
  try {
    const [recent] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM events
      WHERE dataset = 'demo' AND coalesce(last_published_at, first_seen_at) > now() - interval '72 hours'`;
    if (recent.n === 0) {
      console.log("Vercel build: no recent (72h) demo events; seeding latest 72 hours...");
      const s = await runSource(sql, demoAdapter, { lookbackHours: 72 });
      const b = await generateDueBriefings(sql, "demo");
      console.log(`Vercel build: seeded ${s.eventsCreated} events (${s.inserted} docs) and ${b} briefings.`);
    } else {
      console.log(`Vercel build: database already has ${recent.n} recent (72h) demo events; skipping seed.`);
      const [br] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM briefings WHERE dataset = 'demo'`;
      if (br.n === 0) {
        const b = await generateDueBriefings(sql, "demo");
        console.log(`Vercel build: generated ${b} initial briefings.`);
      }
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Vercel DB init warning:", err);
    process.exit(0);
  });
