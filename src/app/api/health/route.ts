import { connection, NextResponse } from "next/server";
import { db } from "@/lib/db/client";

// Liveness/readiness probe for load balancers. No secrets, no details.
export async function GET() {
  await connection();
  try {
    await db()`SELECT 1`;
    return NextResponse.json({ ok: true, db: "up" });
  } catch {
    return NextResponse.json({ ok: false, db: "down" }, { status: 503 });
  }
}
