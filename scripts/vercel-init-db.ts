// Runs during Vercel builds when DATABASE_URL is configured: applies any
// pending SQL migrations only (keeps builds fast; data is populated by /api/cron/ingest).
import { migrate } from "./migrate";

async function main() {
  if (!process.env.VERCEL || !process.env.DATABASE_URL) {
    return;
  }
  console.log("Vercel build: verifying database migrations...");
  await migrate();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Vercel DB migrate warning:", err);
    process.exit(0);
  });
