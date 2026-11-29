import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { assertSameOrigin, handler, HttpError, rateLimit } from "@/lib/server/api";
import { mode } from "@/lib/server/queries";
import { requireUser } from "@/lib/server/session";

async function eventExists(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return false;
  const [e] = await db()`SELECT 1 FROM events WHERE id = ${id} AND dataset = ${mode()}`;
  return !!e;
}

export const POST = handler(async (req: Request, ctx: RouteContext<"/api/events/[id]/bookmark">) => {
  assertSameOrigin(req);
  rateLimit(req, "bookmark", 60);
  const { id } = await ctx.params;
  if (!(await eventExists(id))) throw new HttpError(404, "Event not found");
  const userId = await requireUser();
  await db()`INSERT INTO bookmarks (user_id, event_id) VALUES (${userId}, ${id}) ON CONFLICT DO NOTHING`;
  return NextResponse.json({ bookmarked: true });
});

export const DELETE = handler(async (req: Request, ctx: RouteContext<"/api/events/[id]/bookmark">) => {
  assertSameOrigin(req);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(404, "Event not found");
  const userId = await requireUser();
  await db()`DELETE FROM bookmarks WHERE user_id = ${userId} AND event_id = ${id}`;
  return NextResponse.json({ bookmarked: false });
});
