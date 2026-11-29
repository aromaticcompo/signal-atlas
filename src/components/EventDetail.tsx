"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { countryName } from "@/lib/domain/geo";
import { CATEGORY_LABEL, VERIFICATION_LABEL, type Claim, type EventDetail as Detail, type EvidenceRef } from "@/lib/domain/types";
import { FeedRow, locationText } from "./Feed";
import { fetchJson, useLive } from "./live";
import { ErrorState, SeverityBadge, Skeleton, Tag, Time, VerificationBadge } from "./ui";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line px-4 py-3">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint">{title}</h3>
      {children}
    </section>
  );
}

function EvidenceList({ evidence }: { evidence: EvidenceRef[] }) {
  return (
    <ul className="mt-1 space-y-1">
      {evidence.map((ev) => (
        <li key={ev.documentId} className="text-xs">
          <a href={ev.url} target="_blank" rel="noopener noreferrer nofollow" className={`text-accent hover:underline ${ev.isRetracted ? "line-through" : ""}`}>
            {ev.publisher}
          </a>
          {ev.stance === "disputes" && <span className="ml-1 text-warn">(disputes)</span>}
          {ev.stance === "retracts" && <span className="ml-1 text-bad">(retraction)</span>}
          {ev.syndicatedFrom && <span className="ml-1 text-faint">(syndicated from {ev.syndicatedFrom})</span>}
          {ev.isRetracted && <span className="ml-1 text-bad">(withdrawn)</span>}
          <span className="ml-1 text-faint">· <Time iso={ev.publishedAt} /></span>
          {ev.excerpt && <p className="mt-0.5 border-l border-line pl-2 text-muted">“{ev.excerpt}”</p>}
        </li>
      ))}
    </ul>
  );
}

function ClaimItem({ c }: { c: Claim }) {
  const isCasualty = c.claimType === "casualty";
  return (
    <li className="rounded-md border border-line bg-bg/40 p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <VerificationBadge status={c.status} />
        <Tag>{c.claimType === "official_position" ? "official position (attributed)" : c.claimType === "casualty" ? "casualty figure (attributed)" : c.claimType === "attributed" ? "attributed" : "occurrence"}</Tag>
      </div>
      <p className="mt-1.5 text-sm">
        {isCasualty ? <>Reported: <strong>{c.text}</strong></> : c.text}
        {c.attributedTo && <span className="text-muted"> — according to {c.attributedTo}{c.evidence.length > 1 ? " and others" : ""}</span>}
      </p>
      {isCasualty && (
        <p className="mt-0.5 text-[11px] text-faint">
          As of <Time iso={c.asOf} /> · unverified figure; {c.casualtyMax === null ? "open-ended lower bound" : c.casualtyMin === c.casualtyMax ? "single figure" : "range"} · never summed across sources
        </p>
      )}
      <EvidenceList evidence={c.evidence} />
    </li>
  );
}

export function EventDetail({ id, onClose, onSelect, headingId }: { id: string; onClose(): void; onSelect(id: string): void; headingId: string }) {
  const { version } = useLive();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetchJson<Detail>(`/api/events/${id}`)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) setError((e as Error).message); });
    return () => { cancelled = true; };
  }, [id, version]);

  useEffect(() => {
    if (data?.id === id) heading.current?.focus();
  }, [data?.id, id]);

  if (error) return <ErrorState message={error} />;
  if (!data || data.id !== id) return <Skeleton lines={10} />;

  const est = data.claims.filter((c) => c.status === "corroborated");
  const unc = data.claims.filter((c) => c.status === "single_source");
  const dis = data.claims.filter((c) => c.status === "disputed");
  const ret = data.claims.filter((c) => c.status === "retracted");
  const occurrence = data.claims.find((c) => c.claimType === "occurrence");

  return (
    <article aria-labelledby={headingId} className="pb-6">
      <header className="sticky top-0 z-10 border-b border-line bg-panel px-4 pb-3 pt-3">
        <div className="flex items-start gap-2">
          <h2 id={headingId} ref={heading} tabIndex={-1} className={`flex-1 text-base font-semibold leading-snug focus:outline-none ${data.verificationStatus === "retracted" ? "line-through decoration-bad/70" : ""}`}>
            {data.title}
          </h2>
          <button onClick={onClose} className="rounded px-1.5 text-lg text-muted hover:text-fg" aria-label="Close event details">✕</button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <SeverityBadge level={data.severityLevel} />
          <VerificationBadge status={data.verificationStatus} />
          <Tag>{CATEGORY_LABEL[data.category]}</Tag>
          {data.hasCorrection && <Tag tone="warn">updated · rev {data.revisionNumber}</Tag>}
        </div>
      </header>

      <Section title="Summary">
        <p className="text-sm leading-relaxed text-fg">{data.neutralSummary}</p>
        {data.uncertaintyNotes && <p className="mt-2 rounded-md border border-line bg-bg/40 p-2 text-xs text-muted"><strong className="text-fg">Uncertainty:</strong> {data.uncertaintyNotes}</p>}
        {data.severityRationale && <p className="mt-2 text-xs text-faint">Severity rationale: {data.severityRationale}</p>}
      </Section>

      <Section title="What is established, uncertain, disputed">
        <dl className="space-y-1.5 text-sm">
          <div><dt className="inline font-medium text-ok">Established (corroborated): </dt><dd className="inline text-muted">{est.length ? est.map((c) => c.text).join("; ") : "Nothing yet — no claim has two independent originating reports."}</dd></div>
          <div><dt className="inline font-medium text-fg">Uncertain (single source): </dt><dd className="inline text-muted">{unc.length ? unc.map((c) => c.text).join("; ") : "—"}</dd></div>
          <div><dt className="inline font-medium text-warn">Disputed: </dt><dd className="inline text-muted">{dis.length ? dis.map((c) => c.text).join("; ") : "No source disputes the reports."}</dd></div>
          {ret.length > 0 && <div><dt className="inline font-medium text-bad">Retracted: </dt><dd className="inline text-muted">{ret.map((c) => c.text).join("; ")}</dd></div>}
        </dl>
        {occurrence && (
          <p className="mt-2 text-[11px] text-faint">
            Verification counts independent originating reports ({data.independentOriginCount}), not total articles ({data.documentCount}). Syndicated copies share an origin and count once. Official statements are attributed claims.
          </p>
        )}
      </Section>

      <Section title="Claims and evidence">
        <ul className="space-y-2">{data.claims.map((c) => <ClaimItem key={c.id} c={c} />)}</ul>
      </Section>

      <Section title="Time">
        <dl className="grid grid-cols-[8.5rem_1fr] gap-y-1 text-xs">
          <dt className="text-faint">Event time</dt>
          <dd>{data.eventTimeStart ? <><Time iso={data.eventTimeStart} /> <span className="text-faint">({data.eventTimePrecision} precision)</span></> : <span className="text-muted">Not stated by sources</span>}</dd>
          <dt className="text-faint">Latest publication</dt><dd><Time iso={data.lastPublishedAt} /></dd>
          <dt className="text-faint">First retrieved</dt><dd><Time iso={data.firstSeenAt} /> <span className="text-faint">(when SignalAtlas first ingested it)</span></dd>
          <dt className="text-faint">Last updated</dt><dd><Time iso={data.updatedAt} /></dd>
        </dl>
      </Section>

      <Section title="Location">
        <p className="text-sm">{locationText(data)}</p>
        {data.location && (
          <dl className="mt-1 grid grid-cols-[8.5rem_1fr] gap-y-1 text-xs">
            <dt className="text-faint">Precision</dt><dd>{data.location.precision}</dd>
            <dt className="text-faint">Coordinates</dt>
            <dd className="font-mono">{data.location.latitude !== null ? `${data.location.latitude.toFixed(2)}, ${data.location.longitude!.toFixed(2)}` : "none (not fabricated)"}</dd>
            <dt className="text-faint">Provenance</dt><dd className="text-muted">{data.location.provenance}</dd>
            <dt className="text-faint">Method</dt><dd className="font-mono text-muted">{data.location.geocodingMethod}</dd>
          </dl>
        )}
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {data.countryCodes.map((c) => <Link key={c} href={`/regions/${c}`} className="text-accent hover:underline">{countryName(c)} overview →</Link>)}
        </div>
      </Section>

      {data.actors.length > 0 && (
        <Section title="Actors (as described in reporting)">
          <ul className="space-y-0.5 text-sm text-muted">{data.actors.map((a) => <li key={a.name + a.role}>{a.name} <span className="text-faint">· {a.role}</span></li>)}</ul>
        </Section>
      )}

      <Section title={`Original reporting (${data.documents.length})`}>
        <ul className="space-y-2">
          {data.documents.map((d) => (
            <li key={d.documentId} className="text-xs">
              <a href={d.url} target="_blank" rel="noopener noreferrer nofollow" className={`text-sm text-accent hover:underline ${d.isRetracted ? "line-through" : ""}`}>{d.title}</a>
              <p className="text-faint">
                {d.publisher} · {d.sourceType.replace("_", " ")} · published <Time iso={d.publishedAt} /> · retrieved <Time iso={d.retrievedAt} />
                {d.publishedAt && <span title="Publication to storage; includes waiting for the next scheduled poll"> · ingestion delay {Math.max(0, Math.round((Date.parse(d.retrievedAt) - Date.parse(d.publishedAt)) / 60000))} min</span>}
                {d.relation !== "reports" && <span className="text-warn"> · {d.relation}</span>}
                {d.syndicatedFrom && <span> · syndicated copy</span>}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Update and correction history">
        <ol className="space-y-1.5 text-xs">
          {data.revisions.map((r) => (
            <li key={r.revisionNumber} className="flex gap-2">
              <span className="font-mono text-faint">r{r.revisionNumber}</span>
              <span className={r.changeType === "retraction" ? "text-bad" : r.changeType === "correction" ? "text-warn" : "text-muted"}>{r.changeType}</span>
              <span className="flex-1 text-muted">{r.reason}</span>
              <Time iso={r.changedAt} className="text-faint" />
            </li>
          ))}
        </ol>
      </Section>

      {data.related.length > 0 && (
        <Section title="Related events (same country, ±4 days)">
          <ul className="-mx-4">{data.related.map((e) => <FeedRow key={e.id} e={e} selected={false} onSelect={() => onSelect(e.id)} />)}</ul>
        </Section>
      )}
      <p className="px-4 pt-2 text-[11px] text-faint">Verification label: {VERIFICATION_LABEL[data.verificationStatus]}. SignalAtlas summarizes public reporting; it is not an intelligence product.</p>
    </article>
  );
}
