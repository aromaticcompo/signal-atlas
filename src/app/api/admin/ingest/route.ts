import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { adapterById } from "@/lib/ingest/registry";
import { handler, HttpError, parseJson } from "@/lib/server/api";
import { serverConfig } from "@/lib/server/config";
import { enqueue } from "@/lib/service/queue";

// Secured job endpoint: ENQUEUES one poll of one source for the worker to run
// (it never runs ingestion inside the web request). The provider's minimum
// refresh interval is respected: the job is scheduled no earlier than
// last attempt + floor. Requires `Authorization: Bearer $WORKER_TOKEN`.
export const POST = handler(async (req: Request) => {
  const token = serverConfig().workerToken;
  if (!token) throw new HttpError(503, "Job endpoint disabled: WORKER_TOKEN not configured");
  const got = Buffer.from(req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "");
  const want = Buffer.from(token);
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "Unauthorized");
  const { sourceId } = await parseJson(req, z.object({ sourceId: z.string().max(64) }));
  const adapter = adapterById(sourceId);
  if (!adapter || adapter.dataset !== serverConfig().mode) throw new HttpError(404, "Unknown source for this mode");
  const [h] = await db()<{ last_attempt_at: Date | null }[]>`SELECT last_attempt_at FROM source_health WHERE source_id = ${sourceId}`;
  const floorMs = adapter.getUsagePolicy().minRefreshSeconds * 1000;
  const runAfter = new Date(Math.max(Date.now(), (h?.last_attempt_at?.getTime() ?? 0) + floorMs));
  const jobId = await enqueue(db(), "poll", { sourceId, dedupeKey: `poll:${sourceId}`, maxAttempts: 1, priority: 2, runAfter });
  return NextResponse.json({ enqueued: !!jobId, jobId, runAfter, note: jobId ? "A running worker will execute it." : "A poll for this source is already queued or running." }, { status: jobId ? 202 : 200 });
});
