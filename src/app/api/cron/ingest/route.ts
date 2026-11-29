import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { demoAdapter } from "@/lib/ingest/adapters/demo";
import { runSource } from "@/lib/ingest/runner";
import { handler, HttpError } from "@/lib/server/api";
import { generateDueBriefings } from "@/lib/server/briefings-core";
import { mode } from "@/lib/server/queries";

// Vercel Cron endpoint (configured in vercel.json) to keep the demo dataset
// and daily briefings fresh in serverless production.
export const GET = handler(async (req: Request) => {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    throw new HttpError(401, "Unauthorized");
  }
  const sp = new URL(req.url).searchParams;
  const hours = Math.min(72, Math.max(6, Number(sp.get("hours") ?? 48) || 48));
  const sql = db();
  const s = await runSource(sql, demoAdapter, { lookbackHours: hours });
  const briefings = await generateDueBriefings(sql, mode());
  return NextResponse.json({
    ok: true,
    inserted: s.inserted,
    duplicates: s.duplicates,
    eventsCreated: s.eventsCreated,
    briefings,
  });
});
