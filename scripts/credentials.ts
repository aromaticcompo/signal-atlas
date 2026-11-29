// Manage encrypted provider credentials (requires CREDENTIALS_KEY).
//   npm run credentials -- gen-key                 print a new random CREDENTIALS_KEY
//   <secret source> | npm run credentials -- set RELIEFWEB_APPNAME
//   npm run credentials -- list                    names + update times, never values
//   npm run credentials -- delete RELIEFWEB_APPNAME
// The value is read from stdin so it never appears in argv or shell history.
import { randomBytes } from "node:crypto";
import { connect } from "./sql";
import { CREDENTIAL_NAMES, deleteCredential, setCredential, type CredentialName } from "../src/lib/service/credentials";

const [cmd, name] = process.argv.slice(2);

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new Error("pipe the secret on stdin, e.g. from your secret manager CLI");
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function main() {
  if (cmd === "gen-key") {
    console.log(randomBytes(32).toString("base64"));
    return;
  }
  const sql = connect();
  try {
    if (cmd === "set") {
      if (!CREDENTIAL_NAMES.includes(name as CredentialName)) throw new Error(`name must be one of: ${CREDENTIAL_NAMES.join(", ")}`);
      const value = await readStdin();
      if (!value) throw new Error("empty value on stdin");
      await setCredential(sql, name as CredentialName, value);
      console.log(`stored ${name} (encrypted). Workers pick it up within 60 s.`);
    } else if (cmd === "list") {
      const rows = await sql<{ name: string; key_id: string; updated_at: Date }[]>`SELECT name, key_id, updated_at FROM credentials ORDER BY name`;
      for (const n of CREDENTIAL_NAMES) {
        const r = rows.find((x) => x.name === n);
        const env = process.env[n] ? "env" : "";
        console.log(`${n.padEnd(22)} ${r ? `stored (key ${r.key_id}, ${r.updated_at.toISOString()})` : "-"} ${env ? "| overridden by environment" : ""}`);
      }
    } else if (cmd === "delete") {
      await deleteCredential(sql, name);
      console.log(`deleted ${name}`);
    } else {
      console.log("usage: gen-key | set <NAME> (value on stdin) | list | delete <NAME>");
    }
  } finally {
    await sql.end();
  }
}
main().catch((e) => { console.error(String(e instanceof Error ? e.message : e)); process.exit(1); });
