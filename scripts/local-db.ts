// Embedded Postgres (PGlite, WASM) + PostGIS on the Postgres wire protocol, so
// SignalAtlas runs locally without Docker. Data persists in .data/pglite.
// Production uses real PostgreSQL + PostGIS (see docker-compose.yml).
//
// PGlite has ONE backend session. This server multiplexes client connections
// onto it safely by executing each connection's message batch (everything up
// to Sync / Query) atomically, and by letting only the connection that opened
// a transaction run until it commits or rolls back.
import fs from "node:fs";
import net from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";

const port = Number(process.env.LOCAL_DB_PORT ?? 54329);
fs.mkdirSync(".data", { recursive: true });
console.log("starting embedded Postgres (first start can take ~20s)...");
const db = await PGlite.create({ dataDir: "./.data/pglite", extensions: { postgis } });

interface Job { conn: number; bytes: Uint8Array; types: string; write: (b: Uint8Array) => void; done: () => void }
const queue: Job[] = [];
let busy = false;
// Connection that currently owns the session: inside a transaction, or between
// a Parse/Describe round and its Bind/Execute round (postgres.js does both).
let owner: number | null = null;
let pendingDescribe = false;
let ownedAt = 0;

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const locked = owner !== null && (db.isInTransaction() || pendingDescribe);
    const idx = locked ? queue.findIndex((j) => j.conn === owner) : 0;
    if (idx === -1) {
      // A describe round whose Execute never comes (e.g. it errored) must not block others forever.
      if (!db.isInTransaction() && Date.now() - ownedAt > 2000) { owner = null; pendingDescribe = false; continue; }
      setTimeout(() => void pump(), 250);
      break; // wait for the owning connection's next batch
    }
    const job = queue.splice(idx, 1)[0];
    try {
      await db.runExclusive(() => db.execProtocolRawStream(job.bytes, { onRawData: (d) => d.length && job.write(d) }));
    } catch (e) {
      console.error("protocol error", e);
    }
    if (job.types.includes("P") && !job.types.includes("E")) pendingDescribe = true;
    else if (job.types.includes("E") || job.types.includes("Q")) pendingDescribe = false;
    owner = db.isInTransaction() || pendingDescribe ? job.conn : null;
    ownedAt = Date.now();
    job.done();
  }
  busy = false;
}

let nextId = 1;
const server = net.createServer((socket) => {
  const id = nextId++;
  let buf = Buffer.alloc(0);
  let started = false;
  let chain = Promise.resolve();
  socket.setNoDelay(true);

  const submit = (bytes: Buffer, types = "") => {
    chain = chain.then(() => new Promise<void>((resolve) => {
      queue.push({ conn: id, bytes: new Uint8Array(bytes), types, write: (d) => socket.writable && socket.write(Buffer.from(d)), done: resolve });
      void pump();
    }));
  };

  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (!started) {
        if (buf.length < 8) return;
        const len = buf.readInt32BE(0);
        const code = buf.readInt32BE(4);
        if (code === 80877103) { socket.write("N"); buf = buf.subarray(8); continue; } // SSLRequest: no TLS
        if (buf.length < len) return;
        submit(buf.subarray(0, len));
        buf = buf.subarray(len);
        started = true;
        continue;
      }
      // Collect complete messages up to and including a batch boundary.
      let off = 0;
      let boundary = -1;
      let types = "";
      while (off + 5 <= buf.length) {
        const type = String.fromCharCode(buf[off]);
        types += type;
        const len = buf.readInt32BE(off + 1);
        if (off + 1 + len > buf.length) break;
        off += 1 + len;
        if (type === "S" || type === "Q" || type === "H") { boundary = off; break; }
        if (type === "X") { socket.end(); return; }
      }
      if (boundary === -1) return;
      submit(buf.subarray(0, boundary), types);
      buf = buf.subarray(boundary);
    }
  });
  const cleanup = () => {
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].conn === id) { queue[i].done(); queue.splice(i, 1); }
    if (owner === id) {
      owner = null;
      pendingDescribe = false;
      if (db.isInTransaction()) void db.exec("ROLLBACK").then(pump);
      else void pump();
    }
  };
  socket.on("close", cleanup);
  socket.on("error", cleanup);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`embedded Postgres listening on postgres://postgres:postgres@127.0.0.1:${port}/postgres`);
});

const stop = async () => {
  server.close();
  await db.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
// Windows-friendly graceful stop: `npm run db:stop` creates this file.
const STOP_FILE = ".data/shutdown";
fs.rmSync(STOP_FILE, { force: true });
setInterval(() => {
  if (fs.existsSync(STOP_FILE)) {
    fs.rmSync(STOP_FILE, { force: true });
    console.log("shutdown requested; closing embedded Postgres cleanly");
    void stop();
  }
}, 1000);
