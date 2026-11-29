import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { handler, HttpError, rateLimit } from "@/lib/server/api";
import { requireUser } from "@/lib/server/session";

// Only the owner can read a chat session.
export const GET = handler(async (req: Request, ctx: RouteContext<"/api/analyst/[sessionId]">) => {
  rateLimit(req, "analyst-session", 60);
  const userId = await requireUser();
  const { sessionId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(sessionId)) throw new HttpError(404, "Not found");
  const [s] = await db()`SELECT id, title FROM chat_sessions WHERE id = ${sessionId} AND user_id = ${userId}`;
  if (!s) throw new HttpError(404, "Not found");
  const messages = await db()`SELECT id, role, content, payload, created_at FROM chat_messages WHERE session_id = ${sessionId} ORDER BY created_at`;
  return NextResponse.json({ session: s, messages });
});
