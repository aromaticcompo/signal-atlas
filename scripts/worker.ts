// SignalAtlas ingestion worker: a long-running process, separate from the web server.
//
//   npm run worker          run until stopped (SIGINT/SIGTERM): schedule + process jobs
//   npm run worker:once     schedule what is due, drain the queue, exit (cron-style hosts)
//
// Several workers may run against one database: jobs are leased with
// FOR UPDATE SKIP LOCKED, and only the holder of a Postgres advisory lock runs
// the scheduler. Nothing runs when no worker process is running: polling
// stops, and the dashboard shows the worker as offline and data as stale.
import os from "node:os";
import { randomBytes } from "node:crypto";
import { connect } from "./sql";
import { adaptersFor, adapterById, allAdapters } from "../src/lib/ingest/registry";
import { log, notifyChange, runSource } from "../src/lib/ingest/runner";
import { processDocument, upsertSourceRegistry } from "../src/lib/ingest/pipeline";
import { generateDueBriefings } from "../src/lib/server/briefings-core";
import { refreshCredentials } from "../src/lib/service/credentials";
import { enrichDocument } from "../src/lib/service/enrich";
import { complete, fail, lease, pruneJobs, reapExpiredLeases, type Job } from "../src/lib/service/queue";
import { acquireSchedulerLock, retireUnregistered, scheduleAfterPoll, scheduleDue } from "../src/lib/service/scheduler";
import { superviseStream } from "../src/lib/service/stream";

const mode = (process.env.APP_MODE ?? "demo") as "demo" | "connected";
const once = process.argv.includes("--once");
const sql = connect();
const adapters = adaptersFor(mode);
const workerId = `${os.hostname()}-${process.pid}-${randomBytes(3).toString("hex")}`;
const ctrl = new AbortController();
let stopping = false;
let currentJob: Job | null = null;
let isScheduler = false;

const stop = (sig: string) => {
  if (stopping) return;
  stopping = true;
  log("info", "shutdown requested; finishing current job", { signal: sig, workerId });
  ctrl.abort();
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); ctrl.signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true }); });

async function heartbeat() {
  await sql`INSERT INTO worker_heartbeats (worker_id, host, pid, mode, started_at, last_beat_at, is_scheduler, current_job, version)
    VALUES (${workerId}, ${os.hostname()}, ${process.pid}, ${mode}, ${new Date()}, now(), ${isScheduler}, ${currentJob ? `${currentJob.kind}:${currentJob.source_id ?? currentJob.id}` : null}, ${"sai-worker-2"})
    ON CONFLICT (worker_id) DO UPDATE SET last_beat_at = now(), is_scheduler = EXCLUDED.is_scheduler, current_job = EXCLUDED.current_job`;
}

async function handle(job: Job) {
  switch (job.kind) {
    case "poll": {
      const a = adapterById(job.source_id ?? "");
      if (!a || a.dataset !== mode) return complete(sql, job.id); // stale job for another mode
      const s = await runSource(sql, a, { signal: ctrl.signal, enrich: mode === "connected", lookbackHours: mode === "demo" ? 24 * 36 : 24 });
      // Poll failures are retried by the schedule (backoff on next_run_at), not by job retries.
      await scheduleAfterPoll(sql, a, s.retryAfterSeconds);
      return complete(sql, job.id);
    }
    case "enrich": {
      const p = job.payload as { documentId: string; reasons: string[] };
      const r = await enrichDocument(sql, p.documentId, p.reasons);
      if (r.status === "applied") await notifyChange(sql, mode, "enrich");
      log("info", "enrichment", { documentId: p.documentId, ...r });
      return complete(sql, job.id);
    }
    case "briefings": {
      const dataset = (job.payload as { dataset?: string }).dataset ?? mode;
      if (dataset !== mode) return complete(sql, job.id); // belongs to a worker in the other mode
      const n = await generateDueBriefings(sql, mode);
      if (n) log("info", "briefings generated", { count: n });
      return complete(sql, job.id);
    }
    case "maintenance": {
      const reaped = await reapExpiredLeases(sql);
      await pruneJobs(sql, 7);
      await sql`DELETE FROM worker_heartbeats WHERE last_beat_at < now() - interval '1 day'`;
      if (reaped) log("warn", "returned expired job leases to queue", { reaped });
      return complete(sql, job.id);
    }
  }
}

async function runJob(job: Job) {
  currentJob = job;
  const t0 = Date.now();
  try {
    await handle(job);
    log("info", "job done", { id: job.id, kind: job.kind, source: job.source_id, ms: Date.now() - t0 });
  } catch (e) {
    if (stopping) {
      // interrupted by shutdown: hand the job back without consuming an attempt
      await sql`UPDATE jobs SET state = 'queued', attempts = greatest(attempts - 1, 0), locked_by = NULL, locked_until = NULL WHERE id = ${job.id}`;
      log("warn", "job interrupted by shutdown; requeued", { id: job.id, kind: job.kind });
      return;
    }
    const retryAfter = (e as { headers?: Headers })?.headers?.get?.("retry-after");
    const outcome = await fail(sql, job, String(e).slice(0, 1000), retryAfter ? Number(retryAfter) * 1000 : null);
    log("error", "job failed", { id: job.id, kind: job.kind, source: job.source_id, attempt: job.attempts, outcome, error: String(e) });
  } finally {
    currentJob = null;
  }
}

function startStreams() {
  for (const a of adapters.filter((x) => x.getUsagePolicy().mode === "stream" && x.stream && x.getHealth().configured)) {
    log("info", "starting stream supervisor", { source: a.id });
    void superviseStream(a, {
      onRecord: async (raw) => {
        const doc = a.normalize(raw);
        if (!doc) return;
        await sql.begin((tx) => processDocument(tx, a, doc));
        await notifyChange(sql, mode, "stream");
      },
      onState: async (state, error) => {
        await sql`UPDATE source_health SET status = ${state === "connected" ? "ok" : "degraded"}, last_attempt_at = now(),
          last_success_at = CASE WHEN ${state === "connected"} THEN now() ELSE last_success_at END, last_error = ${error ?? null} WHERE source_id = ${a.id}`;
      },
    }, ctrl.signal);
  }
}

async function main() {
  log("info", "worker starting", { workerId, mode, once, sources: adapters.map((a) => a.id) });
  await upsertSourceRegistry(sql, adapters);
  const retired = await retireUnregistered(sql, allAdapters().map((a) => a.id));
  if (retired) log("info", "retired sources no longer in the registry", { retired });
  await refreshCredentials(sql, true);
  const lockConn = await acquireSchedulerLock(sql);
  isScheduler = !!lockConn;
  log("info", isScheduler ? "this worker is the scheduler" : "another worker holds the scheduler lock; processing jobs only", { workerId });
  await heartbeat();
  const beat = setInterval(() => void heartbeat().catch(() => {}), 15_000);
  if (!once) startStreams();

  let lastSchedule = 0;
  while (!stopping) {
    await refreshCredentials(sql);
    if (isScheduler && Date.now() - lastSchedule >= 10_000) {
      await scheduleDue(sql, adapters, mode);
      lastSchedule = Date.now();
    }
    const [job] = await lease(sql, workerId, 1, 600);
    if (job) {
      await runJob(job);
      continue;
    }
    if (once) break; // queue drained
    await sleep(3_000);
  }
  clearInterval(beat);
  await sql`DELETE FROM worker_heartbeats WHERE worker_id = ${workerId}`;
  if (lockConn) lockConn.release();
  await sql.end({ timeout: 5 });
  log("info", "worker stopped", { workerId });
}

main().catch(async (e) => {
  log("error", "worker crashed", { workerId, error: String(e) });
  await sql.end({ timeout: 5 }).catch(() => {});
  process.exit(1);
});
