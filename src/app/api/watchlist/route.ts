import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { COUNTRY_BY_ISO2, REGIONS } from "@/lib/domain/geo";
import { CATEGORIES } from "@/lib/domain/types";
import { assertSameOrigin, handler, HttpError, parseJson, rateLimit } from "@/lib/server/api";
import { requireUser } from "@/lib/server/session";

async function defaultWatchlist(userId: string) {
  const sql = db();
  const [w] = await sql<{ id: string }[]>`SELECT id FROM watchlists WHERE user_id = ${userId} ORDER BY created_at LIMIT 1`;
  if (w) return w.id;
  const [n] = await sql<{ id: string }[]>`INSERT INTO watchlists (user_id, name) VALUES (${userId}, ${"My watchlist"}) RETURNING id`;
  return n.id;
}

export const GET = handler(async (req: Request) => {
  rateLimit(req, "watchlist", 120);
  const userId = await requireUser();
  const items = await db()`SELECT i.id, i.kind, i.value, i.min_severity, i.min_verification, i.created_at
    FROM watchlist_items i JOIN watchlists w ON w.id = i.watchlist_id WHERE w.user_id = ${userId} ORDER BY i.created_at`;
  return NextResponse.json({ items });
});

const itemSchema = z
  .object({
    kind: z.enum(["country", "region", "category"]),
    value: z.string().max(64),
    minSeverity: z.number().int().min(1).max(4).default(2),
    minVerification: z.enum(["single_source", "corroborated"]).default("single_source"),
  })
  .refine(
    (i) =>
      i.kind === "country"
        ? COUNTRY_BY_ISO2.has(i.value)
        : i.kind === "region"
          ? (REGIONS as readonly string[]).includes(i.value)
          : (CATEGORIES as readonly string[]).includes(i.value),
    { message: "Unknown watchlist value" },
  );

export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  rateLimit(req, "watchlist-write", 30);
  const userId = await requireUser();
  const body = await parseJson(req, itemSchema);
  const wl = await defaultWatchlist(userId);
  const [{ n }] = await db()<{ n: number }[]>`SELECT count(*)::int AS n FROM watchlist_items WHERE watchlist_id = ${wl}`;
  if (n >= 100) throw new HttpError(400, "Watchlist limit reached (100 items)");
  const [existing] = await db()<{ id: string }[]>`SELECT id FROM watchlist_items WHERE watchlist_id = ${wl} AND kind = ${body.kind} AND value = ${body.value}`;
  const [item] = await db()`INSERT INTO watchlist_items (watchlist_id, kind, value, min_severity, min_verification)
    VALUES (${wl}, ${body.kind}, ${body.value}, ${body.minSeverity}, ${body.minVerification})
    ON CONFLICT (watchlist_id, kind, value) DO UPDATE SET min_severity = EXCLUDED.min_severity, min_verification = EXCLUDED.min_verification
    RETURNING id, kind, value, min_severity, min_verification`;
  return NextResponse.json({ item, updated: Boolean(existing) }, { status: existing ? 200 : 201 });
});

// DELETE /api/watchlist?id=<item id> — only deletes items owned by the caller.
export const DELETE = handler(async (req: Request) => {
  assertSameOrigin(req);
  const userId = await requireUser();
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, "Invalid id");
  const res = await db()`DELETE FROM watchlist_items i USING watchlists w
    WHERE i.id = ${id} AND w.id = i.watchlist_id AND w.user_id = ${userId}`;
  if (!res.count) throw new HttpError(404, "Not found");
  return NextResponse.json({ deleted: true });
});
