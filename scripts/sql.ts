// Database connection for CLI scripts and the worker (no "server-only" guard).
import postgres from "postgres";
import { loadEnv } from "./env";

loadEnv();
export const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:54329/postgres";

export function connect() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? DATABASE_URL;
  return postgres(url, {
    max: 4,
    onnotice: () => {},
    connect_timeout: 15,
    prepare: process.env.DB_PREPARE !== "false" && !url.includes("-pooler"),
  });
}
