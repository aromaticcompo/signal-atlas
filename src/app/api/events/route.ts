import { NextResponse } from "next/server";
import { filterSchema } from "@/lib/domain/filters";
import { handler, rateLimit } from "@/lib/server/api";
import { listEvents, mapEvents } from "@/lib/server/queries";
import { currentUserId } from "@/lib/server/session";

// GET /api/events?window=72h&country=UA&category=strike&cursor=...&view=map
export const GET = handler(async (req: Request) => {
  rateLimit(req, "events", 240);
  const sp = new URL(req.url).searchParams;
  const filters = filterSchema.parse(Object.fromEntries(sp.entries()));
  const userId = await currentUserId();
  const headers = { "Cache-Control": "no-store" };
  if (sp.get("view") === "map") {
    return NextResponse.json({ items: await mapEvents(filters, userId), asOf: new Date().toISOString() }, { headers });
  }
  const limit = Math.min(100, Math.max(1, Number(sp.get("limit") ?? 30) || 30));
  return NextResponse.json(await listEvents(filters, userId, sp.get("cursor"), limit), { headers });
});
