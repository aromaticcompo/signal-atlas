// Server-side credential storage.
// Resolution order: process environment (platform secret manager) first, then
// the encrypted `credentials` table. Values are encrypted with AES-256-GCM
// using CREDENTIALS_KEY (32 random bytes, base64), which lives only in the
// worker/web environment, never in the database or the client bundle.
// No API returns credential values; only names and "configured" flags.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type postgres from "postgres";

type Sql = postgres.Sql | postgres.TransactionSql;

/** Names adapters may read. Anything else is refused. */
export const CREDENTIAL_NAMES = ["RELIEFWEB_APPNAME", "ANTHROPIC_API_KEY", "AIRCRAFT_API_KEY", "AIS_API_KEY", "MARKET_DATA_API_KEY", "SMTP_URL"] as const;
export type CredentialName = (typeof CREDENTIAL_NAMES)[number];

const cache = new Map<string, string>();
let loadedAt = 0;

function key(): { key: Buffer; id: string } | null {
  const raw = process.env.CREDENTIALS_KEY;
  if (!raw) return null;
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("CREDENTIALS_KEY must be 32 bytes, base64-encoded");
  return { key: k, id: createHash("sha256").update(k).digest("hex").slice(0, 12) };
}

export function encryptSecret(plaintext: string, k = key()) {
  if (!k) throw new Error("CREDENTIALS_KEY is not set; cannot store credentials");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k.key, iv);
  const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return { ciphertext: ct.toString("base64"), iv: iv.toString("base64"), authTag: c.getAuthTag().toString("base64"), keyId: k.id };
}

export function decryptSecret(row: { ciphertext: string; iv: string; auth_tag: string; key_id: string }, k = key()) {
  if (!k) throw new Error("CREDENTIALS_KEY is not set");
  if (row.key_id !== k.id) throw new Error("credential was encrypted with a different CREDENTIALS_KEY");
  const d = createDecipheriv("aes-256-gcm", k.key, Buffer.from(row.iv, "base64"));
  d.setAuthTag(Buffer.from(row.auth_tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(row.ciphertext, "base64")), d.final()]).toString("utf8");
}

export async function setCredential(sql: Sql, name: CredentialName, value: string) {
  if (!CREDENTIAL_NAMES.includes(name)) throw new Error(`unknown credential ${name}`);
  const e = encryptSecret(value);
  await sql`INSERT INTO credentials (name, ciphertext, iv, auth_tag, key_id) VALUES (${name}, ${e.ciphertext}, ${e.iv}, ${e.authTag}, ${e.keyId})
    ON CONFLICT (name) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, auth_tag = EXCLUDED.auth_tag, key_id = EXCLUDED.key_id, updated_at = now()`;
  cache.set(name, value);
}

export async function deleteCredential(sql: Sql, name: string) {
  await sql`DELETE FROM credentials WHERE name = ${name}`;
  cache.delete(name);
}

/** Load stored credentials into memory (call at worker tick; cheap, cached 60 s). */
export async function refreshCredentials(sql: Sql, force = false) {
  if (!force && Date.now() - loadedAt < 60_000) return;
  loadedAt = Date.now();
  const k = key();
  if (!k) return;
  const rows = await sql<{ name: string; ciphertext: string; iv: string; auth_tag: string; key_id: string }[]>`SELECT * FROM credentials`;
  for (const r of rows) {
    try {
      cache.set(r.name, decryptSecret(r, k));
    } catch {
      cache.delete(r.name); // wrong key / tampered: treat as missing, never crash
    }
  }
}

/** Synchronous lookup used by adapters: env first, then decrypted store. */
export function credential(name: CredentialName): string | null {
  return process.env[name] || cache.get(name) || null;
}

/** All secret values currently known (for log redaction only). */
export function knownSecretValues(): string[] {
  return [...cache.values(), ...CREDENTIAL_NAMES.map((n) => process.env[n] ?? "")].filter((v) => v.length >= 6);
}
