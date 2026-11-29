import { NextResponse } from "next/server";
import { handler, HttpError, rateLimit } from "@/lib/server/api";
import { regionOverview } from "@/lib/server/queries";
import { currentUserId } from "@/lib/server/session";

export const GET = handler(async (req: Request, ctx: RouteContext<"/api/regions/[code]">) => {
  rateLimit(req, "region", 120);
  const { code } = await ctx.params;
  const p = Number(new URL(req.url).searchParams.get("period"));
  const period = [7, 30, 90].includes(p) ? p : 30;
  const data = await regionOverview(decodeURIComponent(code), period, await currentUserId());
  if (!data) throw new HttpError(404, "Unknown country or region");
  return NextResponse.json(data);
});
