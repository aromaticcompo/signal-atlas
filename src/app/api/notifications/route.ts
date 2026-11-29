import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { assertSameOrigin, handler, parseJson, rateLimit } from "@/lib/server/api";
import { mode } from "@/lib/server/queries";
import { requireUser } from "@/lib/server/session";

export const GET = handler(async (req: Request) => {
  rateLimit(req, "notifications", 120);
  const userId = await requireUser();
  // Quiet hours: a notification becomes visible once deliver_after has passed.
  const items = await db()<{ id: string; read_at: Date | null }[]>`
    SELECT n.id, n.event_id, n.title, n.body, n.severity_level, n.created_at, n.read_at
    FROM notifications n LEFT JOIN events e ON e.id = n.event_id
    WHERE n.user_id = ${userId} AND n.deliver_after <= now() AND (e.id IS NULL OR e.dataset = ${mode()})
    ORDER BY n.created_at DESC LIMIT 100`;
  const unread = items.filter((i) => !i.read_at).length;
  return NextResponse.json({ items, unread });
});

const patchSchema = z.object({ ids: z.array(z.string().uuid()).max(200).optional(), all: z.boolean().optional() });

export const PATCH = handler(async (req: Request) => {
  assertSameOrigin(req);
  const userId = await requireUser();
  const body = await parseJson(req, patchSchema);
  const sql = db();
  if (body.all) await sql`UPDATE notifications SET read_at = now() WHERE user_id = ${userId} AND read_at IS NULL`;
  else if (body.ids?.length) await sql`UPDATE notifications SET read_at = now() WHERE user_id = ${userId} AND id IN ${sql(body.ids)}`;
  return NextResponse.json({ ok: true });
});
