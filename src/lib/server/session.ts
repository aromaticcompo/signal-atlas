import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db/client";
import { serverConfig } from "./config";

// Lightweight signed-cookie sessions. Every visitor gets a private guest
// account; all user-owned rows are keyed by user_id and every query filters on
// the id from the verified cookie, never on a client-supplied id.
// Production deployments should put a real identity provider in front (see
// docs/deployment.md); this module is the single place to swap.

const COOKIE = "sa_session";

const sign = (v: string) => createHmac("sha256", serverConfig().sessionSecret).update(v).digest("base64url");

export function verifyToken(token: string | undefined): string | null {
  if (!token) return null;
  const [id, mac] = token.split(".");
  if (!id || !mac || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const expected = Buffer.from(sign(id));
  const got = Buffer.from(mac);
  return expected.length === got.length && timingSafeEqual(expected, got) ? id : null;
}

/** Current user id from a valid cookie, or null (does not create). */
export async function currentUserId(): Promise<string | null> {
  const jar = await cookies();
  const id = verifyToken(jar.get(COOKIE)?.value);
  if (!id) return null;
  const [u] = await db()<{ id: string }[]>`UPDATE users SET last_seen_at = now() WHERE id = ${id} RETURNING id`;
  return u?.id ?? null;
}

/** Current user id; creates a guest account + cookie when absent. Route handlers only. */
export async function requireUser(): Promise<string> {
  const existing = await currentUserId();
  if (existing) return existing;
  const [u] = await db()<{ id: string }[]>`INSERT INTO users (kind) VALUES ('guest') RETURNING id`;
  await db()`INSERT INTO user_preferences (user_id) VALUES (${u.id}) ON CONFLICT DO NOTHING`;
  const jar = await cookies();
  jar.set(COOKIE, `${u.id}.${sign(u.id)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: serverConfig().production,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return u.id;
}
