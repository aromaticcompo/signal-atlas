import { NextResponse } from "next/server";
import { handler, rateLimit } from "@/lib/server/api";
import { getMarketTicks } from "@/lib/server/markets";

export const GET = handler(async (req: Request) => {
  rateLimit(req, "market-ticks", 300);
  const payload = await getMarketTicks();
  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, s-maxage=8, stale-while-revalidate=12",
    },
  });
});
