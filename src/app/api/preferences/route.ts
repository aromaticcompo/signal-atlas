import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { assertSameOrigin, handler, parseJson, rateLimit } from "@/lib/server/api";
import { serverConfig } from "@/lib/server/config";
import { requireUser } from "@/lib/server/session";

export const GET = handler(async (req: Request) => {
  rateLimit(req, "prefs", 120);
  const userId = await requireUser();
  const [p] = await db()`INSERT INTO user_preferences (user_id) VALUES (${userId})
    ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
    RETURNING timezone, quiet_hours_start, quiet_hours_end, email_enabled, push_enabled, digest_mode`;
  return NextResponse.json({ preferences: p, channels: { email: !!serverConfig().email, push: false } });
});

const validTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const schema = z.object({
  timezone: z.string().max(64).refine(validTz, "Unknown timezone"),
  quietHoursStart: z.number().int().min(0).max(23).nullable(),
  quietHoursEnd: z.number().int().min(0).max(23).nullable(),
  emailEnabled: z.boolean(),
  pushEnabled: z.boolean(),
  digestMode: z.enum(["instant", "hourly", "daily"]),
}).refine(
  (b) => (b.quietHoursStart === null) === (b.quietHoursEnd === null),
  { message: "Set both quiet hours start and end, or leave both off." },
);

export const PUT = handler(async (req: Request) => {
  assertSameOrigin(req);
  const userId = await requireUser();
  const b = await parseJson(req, schema);
  const cfg = serverConfig();
  // Channels without a configured adapter cannot be switched on.
  await db()`INSERT INTO user_preferences (user_id, timezone, quiet_hours_start, quiet_hours_end, email_enabled, push_enabled, digest_mode, updated_at)
    VALUES (${userId}, ${b.timezone}, ${b.quietHoursStart}, ${b.quietHoursEnd}, ${b.emailEnabled && !!cfg.email}, ${false}, ${b.digestMode}, now())
    ON CONFLICT (user_id) DO UPDATE SET timezone = EXCLUDED.timezone, quiet_hours_start = EXCLUDED.quiet_hours_start,
      quiet_hours_end = EXCLUDED.quiet_hours_end, email_enabled = EXCLUDED.email_enabled, push_enabled = EXCLUDED.push_enabled,
      digest_mode = EXCLUDED.digest_mode, updated_at = now()`;
  return NextResponse.json({ ok: true });
});
