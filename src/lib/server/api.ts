import "server-only";
import { connection, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { redact } from "@/lib/ingest/runner";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// In-memory token buckets (per process). Use a shared store (e.g. Redis) when
// running more than one web instance.
const buckets = new Map<string, { tokens: number; at: number }>();
export function rateLimit(req: Request, key: string, perMinute: number) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
  const id = `${key}:${ip}`;
  const now = Date.now();
  const b = buckets.get(id) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  if (b.tokens < 1) throw new HttpError(429, "Rate limit exceeded; try again shortly.");
  b.tokens -= 1;
  buckets.set(id, b);
  if (buckets.size > 10_000) for (const [k, v] of buckets) if (now - v.at > 120_000) buckets.delete(k);
}

/** Wraps a route handler with consistent JSON errors and no secret leakage. */
export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    await connection(); // always per-request; must stay outside try (it signals prerender bail-out)
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status, headers: e.status === 429 ? { "retry-after": "30" } : {} });
      if (e instanceof ZodError) return NextResponse.json({ error: "Invalid request", issues: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
      console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "request failed", error: redact(String(e instanceof Error ? e.stack ?? e.message : e)) }));
      return NextResponse.json({ error: "Internal error" }, { status: 500 });
    }
  };
}

export async function parseJson<T extends z.ZodType>(req: Request, schema: T, maxBytes = 20_000): Promise<z.infer<T>> {
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "Request body too large");
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, "Malformed JSON");
  }
  return schema.parse(body);
}

/** Reject cross-site state-changing requests (defence in depth on top of SameSite cookies). */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host && new URL(origin).host !== host) throw new HttpError(403, "Cross-origin request rejected");
}
