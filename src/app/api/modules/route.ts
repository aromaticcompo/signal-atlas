import { NextResponse } from "next/server";
import { handler } from "@/lib/server/api";
import { moduleStatus } from "@/lib/server/modules";

export const GET = handler(async () => NextResponse.json({ modules: moduleStatus() }));
