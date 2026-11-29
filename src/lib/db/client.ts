import "server-only";
import postgres from "postgres";
import { serverConfig } from "@/lib/server/config";

type Sql = ReturnType<typeof postgres>;
const g = globalThis as unknown as { __signalatlasSql?: Sql };

/** Shared postgres.js pool (one per process; reused across hot reloads). */
export function db(): Sql {
  if (!g.__signalatlasSql) {
    g.__signalatlasSql = postgres(serverConfig().databaseUrl, {
      max: 5,
      idle_timeout: 30,
      connect_timeout: 10,
      onnotice: () => {},
      // The embedded local DB (PGlite) shares one session across connections, so
      // named prepared statements would collide. Real Postgres keeps them on.
      prepare: process.env.DB_PREPARE !== "false",
      // timestamptz -> JS Date; bigint counts -> number
      types: { bigint: postgres.BigInt },
    });
  }
  return g.__signalatlasSql;
}
