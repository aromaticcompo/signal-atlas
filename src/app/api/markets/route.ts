import { NextResponse } from "next/server";
import { isSector } from "@/lib/domain/markets";
import { handler, rateLimit } from "@/lib/server/api";
import { getMarketsOverview } from "@/lib/server/markets";

export const GET = handler(async (req: Request) => {
  rateLimit(req, "markets", 120);
  const sp = new URL(req.url).searchParams;
  const rawSector = sp.get("sector");
  const sector = isSector(rawSector) ? rawSector : undefined;
  const q = sp.get("q") ?? undefined;
  const window = sp.get("window") ?? "72h";
  const data = await getMarketsOverview({ sector, q, window });
  return NextResponse.json(data);
});
