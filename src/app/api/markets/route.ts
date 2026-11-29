import { NextResponse } from "next/server";
import { isExchange, isSector } from "@/lib/domain/markets";
import { handler, rateLimit } from "@/lib/server/api";
import { getMarketsOverview } from "@/lib/server/markets";

export const GET = handler(async (req: Request) => {
  rateLimit(req, "markets", 120);
  const sp = new URL(req.url).searchParams;
  const rawSector = sp.get("sector");
  const rawExchange = sp.get("exchange");
  const sector = isSector(rawSector) ? rawSector : undefined;
  const exchange = isExchange(rawExchange) ? rawExchange : undefined;
  const q = sp.get("q") ?? undefined;
  const window = sp.get("window") ?? "72h";
  const data = await getMarketsOverview({ sector, exchange, q, window });
  return NextResponse.json(data);
});
