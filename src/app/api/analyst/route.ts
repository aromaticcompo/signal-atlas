import { NextResponse } from "next/server";
import { z } from "zod";
import { answerQuestion } from "@/lib/analyst/analyst";
import { db } from "@/lib/db/client";
import { filterSchema } from "@/lib/domain/filters";
import { assertSameOrigin, handler, HttpError, parseJson, rateLimit } from "@/lib/server/api";
import { mode } from "@/lib/server/queries";
import { requireUser } from "@/lib/server/session";

const askSchema = z.object({
  question: z.string().trim().min(3).max(1000),
  sessionId: z.string().uuid().optional(),
  filters: filterSchema.partial().optional(),
});

export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  rateLimit(req, "analyst", 10);
  const userId = await requireUser();
  const body = await parseJson(req, askSchema);
  const sql = db();
  let sessionId = body.sessionId;
  let history: { role: "user" | "assistant"; content: string }[] = [];
  if (sessionId) {
    // Ownership check: a session id from another user is indistinguishable from a missing one.
    const [s] = await sql`SELECT id FROM chat_sessions WHERE id = ${sessionId} AND user_id = ${userId} AND dataset = ${mode()}`;
    if (!s) throw new HttpError(404, "Session not found");
    history = await sql<{ role: "user" | "assistant"; content: string }[]>`SELECT role, content FROM chat_messages WHERE session_id = ${sessionId} ORDER BY created_at`;
  } else {
    const [s] = await sql<{ id: string }[]>`INSERT INTO chat_sessions (user_id, dataset, title) VALUES (${userId}, ${mode()}, ${body.question.slice(0, 80)}) RETURNING id`;
    sessionId = s.id;
  }
  const answer = await answerQuestion(body.question, body.filters ?? {}, history);
  await sql`INSERT INTO chat_messages (session_id, role, content) VALUES (${sessionId}, 'user', ${body.question})`;
  await sql`INSERT INTO chat_messages (session_id, role, content, payload) VALUES (${sessionId}, 'assistant', ${answer.summary}, ${sql.json(answer as never)})`;
  await sql`UPDATE chat_sessions SET updated_at = now() WHERE id = ${sessionId}`;
  return NextResponse.json({ sessionId, answer });
});

export const GET = handler(async (req: Request) => {
  rateLimit(req, "analyst-sessions", 60);
  const userId = await requireUser();
  const rows = await db()`SELECT id, title, updated_at FROM chat_sessions WHERE user_id = ${userId} AND dataset = ${mode()} ORDER BY updated_at DESC LIMIT 30`;
  return NextResponse.json({ items: rows });
});
