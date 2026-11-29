import { NextResponse } from "next/server";
import { COUNTRIES, REGIONS } from "@/lib/domain/geo";
import { handler } from "@/lib/server/api";
import { publishers, sourceHealth } from "@/lib/server/queries";

export const GET = handler(async () => {
  const sources = await sourceHealth();
  return NextResponse.json({
    regions: REGIONS,
    countries: COUNTRIES.map((c) => ({ iso2: c.iso2, name: c.name, region: c.region })),
    publishers: await publishers(),
    sources: sources.map((s) => ({ id: s.id, name: s.name })),
  });
});
