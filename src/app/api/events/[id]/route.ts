import { NextResponse } from "next/server";
import { handler, HttpError, rateLimit } from "@/lib/server/api";
import { getEvent } from "@/lib/server/queries";
import { currentUserId } from "@/lib/server/session";

export const GET = handler(async (req: Request, ctx: RouteContext<"/api/events/[id]">) => {
  rateLimit(req, "event", 240);
  const { id } = await ctx.params;
  const ev = await getEvent(id, await currentUserId());
  if (!ev) throw new HttpError(404, "Event not found");
  return NextResponse.json(ev);
});
