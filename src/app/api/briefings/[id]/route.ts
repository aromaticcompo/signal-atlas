import { NextResponse } from "next/server";
import { db } from "@/lib/db/client";
import { handler, HttpError, rateLimit } from "@/lib/server/api";
import { canonicalJson, hashSnapshot, renderBriefing, type EvidenceSnapshot } from "@/lib/server/briefings-core";
import { mode } from "@/lib/server/queries";

export const GET = handler(async (req: Request, ctx: RouteContext<"/api/briefings/[id]">) => {
  rateLimit(req, "briefing", 120);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(404, "Not found");
  const [b] = await db()<{ id: string; generator: string; generated_at: Date; content: unknown; evidence_snapshot: EvidenceSnapshot; snapshot_hash: string; scope: string; scope_value: string | null }[]>`
    SELECT id, generator, generated_at, content, evidence_snapshot, snapshot_hash, scope, scope_value
    FROM briefings WHERE id = ${id} AND dataset = ${mode()}`;
  if (!b) throw new HttpError(404, "Not found");
  // Reproducibility check: re-render from the stored snapshot and compare.
  const reproducible =
    hashSnapshot(b.evidence_snapshot) === b.snapshot_hash &&
    canonicalJson(renderBriefing(b.evidence_snapshot)) === canonicalJson(b.content);
  // Correction propagation: briefings are immutable snapshots, so flag events revised since generation.
  const ids = b.evidence_snapshot.events.map((e) => e.id);
  const current = ids.length
    ? await db()<{ id: string; revision_number: number; verification_status: string; publication_state: string; last_change: string | null; last_reason: string | null }[]>`
        SELECT e.id, e.revision_number, e.verification_status, e.publication_state, r.change_type AS last_change, r.reason AS last_reason
        FROM events e LEFT JOIN event_revisions r ON r.event_id = e.id AND r.revision_number = e.revision_number WHERE e.id IN ${db()(ids)}`
    : [];
  const byId = new Map(current.map((c) => [c.id, c]));
  const revisedSince = b.evidence_snapshot.events.flatMap((e) => {
    const c = byId.get(e.id);
    if (!c) return [{ id: e.id, title: e.title, change: "removed", reason: "Event no longer exists" }];
    if (c.revision_number <= e.revision) return [];
    return [{ id: e.id, title: e.title, change: c.verification_status === "retracted" ? "retraction" : c.last_change ?? "update", reason: c.last_reason ?? "", fromRevision: e.revision, toRevision: c.revision_number }];
  });
  return NextResponse.json({
    revisedSince,
    id: b.id, scope: b.scope, scopeValue: b.scope_value, generator: b.generator, generatedAt: b.generated_at, content: b.content,
    snapshotHash: b.snapshot_hash, reproducible, evidenceCount: b.evidence_snapshot.events.length,
    periodStart: b.evidence_snapshot.periodStart, periodEnd: b.evidence_snapshot.periodEnd,
  });
});
