// Server-side configuration. Never import from client components: it reads
// secrets from process.env. (Next only inlines NEXT_PUBLIC_* vars into the
// client bundle; nothing here uses that prefix.)
import { z } from "zod";

if (typeof window !== "undefined") throw new Error("server config imported in the browser");

const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

const schema = z.object({
  APP_MODE: z.enum(["demo", "connected"]).default("demo"),
  DATABASE_URL: z.string().default("postgres://postgres:postgres@127.0.0.1:54329/postgres"),
  SESSION_SECRET: z.string().optional(),
  WORKER_TOKEN: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANALYST_MODEL: z.string().default("claude-opus-5-5"),
  ANALYST_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  STALE_AFTER_MINUTES: z.coerce.number().int().positive().default(90),
  FEATURE_AIRCRAFT: bool.default(false),
  FEATURE_MARITIME: bool.default(false),
  FEATURE_MARKETS: bool.default(false),
  FEATURE_FORECASTS: bool.default(false),
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  NODE_ENV: z.string().default("development"),
});

export type ServerConfig = ReturnType<typeof serverConfig>;
let cached: ReturnType<typeof build> | null = null;

function build() {
  const env = schema.parse(process.env);
  const prod = env.NODE_ENV === "production";
  if (prod && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
    throw new Error("SESSION_SECRET (>= 32 chars) is required in production");
  }
  return {
    mode: env.APP_MODE,
    databaseUrl: env.DATABASE_URL,
    sessionSecret: env.SESSION_SECRET ?? "dev-only-insecure-session-secret-change-me-0000",
    workerToken: env.WORKER_TOKEN ?? null,
    anthropicApiKey: env.ANTHROPIC_API_KEY ?? null,
    analystModel: env.ANALYST_MODEL,
    analystEffort: env.ANALYST_EFFORT,
    staleAfterMinutes: env.STALE_AFTER_MINUTES,
    features: {
      aircraft: env.FEATURE_AIRCRAFT,
      maritime: env.FEATURE_MARITIME,
      markets: env.FEATURE_MARKETS,
      forecasts: env.FEATURE_FORECASTS,
    },
    email: env.SMTP_URL && env.EMAIL_FROM ? { smtpUrl: env.SMTP_URL, from: env.EMAIL_FROM } : null,
    production: prod,
  };
}

export function serverConfig() {
  return (cached ??= build());
}
