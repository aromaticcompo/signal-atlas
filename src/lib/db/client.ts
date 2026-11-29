import "server-only";
import postgres from "postgres";
import { serverConfig } from "@/lib/server/config";

type Sql = ReturnType<typeof postgres>;
const g = globalThis as unknown as { __signalatlasSql?: Sql };

/** Shared postgres.js pool (one per process; reused across hot reloads). */
export function db(): Sql {
  if (!g.__signalatlasSql) {
    const url = serverConfig().databaseUrl;
    g.__signalatlasSql = postgres(url, {
      max: 5,
      idle_timeout: 30,
      connect_timeout: 10,
      onnotice: () => {},
      // Embedded PGlite and PgBouncer/Neon transaction poolers (-pooler)
      // cannot share named prepared statements across sessions.
      prepare: process.env.DB_PREPARE !== "false" && !url.includes("-pooler"),
      // timestamptz -> JS Date; bigint counts -> number
      types: { bigint: postgres.BigInt },
    });
  }
  return g.__signalatlasSql;
}
