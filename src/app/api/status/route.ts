import { NextResponse } from "next/server";
import { handler } from "@/lib/server/api";
import { systemStatus } from "@/lib/server/queries";

export const GET = handler(async () => NextResponse.json(await systemStatus()));
