import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { COUNTRY_BY_ISO2, REGIONS } from "@/lib/domain/geo";
import { assertSameOrigin, handler, HttpError, parseJson, rateLimit } from "@/lib/server/api";
import { generateBriefing } from "@/lib/server/briefings-core";
import { mode } from "@/lib/server/queries";
import { requireUser } from "@/lib/server/session";

export const GET = handler(async (req: Request) => {
  rateLimit(req, "briefings", 120);
  const sql = db();
  const sp = new URL(req.url).searchParams;
  const scope = sp.get("scope");
  const value = sp.get("value");
  const rows = await sql`
    SELECT id, scope, scope_value, period_start, period_end, generated_at, generator,
      content->>'title' AS title, content->>'overview' AS overview, snapshot_hash
    FROM briefings WHERE dataset = ${mode()}
      ${scope ? sql`AND scope = ${scope}` : sql``}
      ${value ? sql`AND scope_value = ${value}` : sql``}
    ORDER BY generated_at DESC LIMIT 50`;
  return NextResponse.json({ items: rows });
});

const genSchema = z.object({
  scope: z.enum(["global", "region", "country"]),
  value: z.string().max(64).nullable().optional(),
});

// POST generates an on-demand briefing for the last 24h (rate limited).
export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  rateLimit(req, "briefing-generate", 6);
  await requireUser();
  const body = await parseJson(req, genSchema);
  const value = body.value ?? null;
  if (body.scope === "region" && !(REGIONS as readonly string[]).includes(value ?? "")) throw new HttpError(400, "Unknown region");
  if (body.scope === "country" && !COUNTRY_BY_ISO2.has(value ?? "")) throw new HttpError(400, "Unknown country");
  const id = await generateBriefing(db(), mode(), body.scope, body.scope === "global" ? null : value);
  return NextResponse.json({ id }, { status: 201 });
});
