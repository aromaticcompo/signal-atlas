"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { fetchJson, useLive } from "@/components/live";
import { ErrorState, SeverityBadge, Tag, Time, VerificationBadge, btn, btnPrimary } from "@/components/ui";
import type { AnalystAnswer } from "@/lib/analyst/analyst";
import { countryName } from "@/lib/domain/geo";

const EXAMPLES = [
  "What changed in Sudan over the last 72 hours?",
  "Which recent reports describe diplomatic developments?",
  "Compare current reporting on Ukraine with the previous seven days.",
  "Which events this week are disputed or retracted?",
];

interface Msg { role: "user" | "assistant"; content: string; payload?: AnalystAnswer | null }

function Cites({ refs, turnId, onCite }: { refs: string[]; turnId: string; onCite: () => void }) {
  if (!refs.length) return null;
  return (
    <span className="ml-1 whitespace-nowrap">
      {refs.map((r) => (
        <a key={r} href={`#ev-${turnId}-${r}`} onClick={onCite}
          className="mr-0.5 rounded bg-accent/15 px-1 font-mono text-[10px] text-accent hover:bg-accent/30">{r}</a>
      ))}
    </span>
  );
}

function Answer({ a, turnId }: { a: AnalystAnswer; turnId: string }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const openEvidence = () => { if (detailsRef.current) detailsRef.current.open = true; };
  return (
    <div className="space-y-3 break-words">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {a.dataset === "demo" && <Tag tone="demo">synthetic demo data</Tag>}
        <Tag tone={a.mode === "llm" ? "accent" : "default"}>{a.mode === "llm" ? `model: ${a.model}` : "evidence only · no model configured"}</Tag>
        <span className="text-faint">Evidence cutoff <Time iso={a.evidenceCutoff} /> · retrieved <Time iso={a.retrievedAt} /> · {a.retrieval.matched} matching {a.retrieval.matched === 1 ? "event" : "events"} (window {a.retrieval.window})</span>
      </div>
      {a.insufficientEvidence && <p className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">Insufficient evidence to answer fully.</p>}
      <p className="text-sm leading-relaxed">{a.summary}</p>
      {a.facts.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-faint">What the records show</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{a.facts.map((f, i) => <li key={i}>{f.text}<Cites refs={f.citations} turnId={turnId} onCite={openEvidence} /></li>)}</ul>
        </div>
      )}
      {a.attributedClaims.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-faint">Attributed claims (not verified facts)</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{a.attributedClaims.map((f, i) => <li key={i}><span className="text-muted">{f.attributedTo}:</span> {f.text}<Cites refs={f.citations} turnId={turnId} onCite={openEvidence} /></li>)}</ul>
        </div>
      )}
      {a.inferences.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-faint">Analytical inferences (interpretation)</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm italic text-muted">{a.inferences.map((f, i) => <li key={i}>{f.text}<Cites refs={f.citations} turnId={turnId} onCite={openEvidence} /></li>)}</ul>
        </div>
      )}
      {a.gaps.length > 0 && <p className="text-xs text-faint">Gaps: {a.gaps.join(" ")}</p>}
      {a.evidence.length > 0 && (
        <details ref={detailsRef} className="rounded-md border border-line">
          <summary className="cursor-pointer px-3 py-2 text-xs text-muted">Retrieved evidence ({a.evidence.length})</summary>
          <ol className="divide-y divide-line/60">
            {a.evidence.map((e) => (
              <li key={e.ref} id={`ev-${turnId}-${e.ref}`} className="scroll-mt-20 px-3 py-2 text-xs target:bg-accent/10">
                <p><span className="mr-1 font-mono text-accent">{e.ref}</span><Link href={`/?event=${e.eventId}&window=30d`} className="text-sm text-fg hover:text-accent">{e.title}</Link></p>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-faint">
                  <SeverityBadge level={e.severity} /><VerificationBadge status={e.verification} />
                  {e.countries.map(countryName).join(", ")} · last report <Time iso={e.lastPublishedAt} />
                </p>
                <ul className="mt-1 space-y-0.5">{e.sources.map((s) => <li key={s.url} className="break-words"><a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="text-accent hover:underline">{s.publisher}</a> <span className="text-faint">— {s.title}</span></li>)}</ul>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function AnalystInner() {
  const sp = useSearchParams();
  const { status } = useLive();
  const [sessions, setSessions] = useState<{ id: string; title: string; updated_at: string }[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [busy, setBusy] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const openSeq = useRef(0);

  const loadSessions = () => fetchJson<{ items: typeof sessions }>("/api/analyst").then((r) => setSessions(r.items)).catch(() => {});
  useEffect(() => { loadSessions(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);

  const open = async (id: string) => {
    const seq = ++openSeq.current;
    setSessionId(id);
    setSidebarOpen(false);
    setLoadingSession(true);
    setError(null);
    try {
      const r = await fetchJson<{ messages: Msg[] }>(`/api/analyst/${id}`);
      if (openSeq.current === seq) setMessages(r.messages);
    } catch (e) {
      if (openSeq.current === seq) setError((e as Error).message);
    } finally {
      if (openSeq.current === seq) setLoadingSession(false);
    }
  };

  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(true);
    setError(null);
    setMessages((m) => [...m, { role: "user", content: question }]);
    setQ("");
    try {
      const r = await fetchJson<{ sessionId: string; answer: AnalystAnswer }>("/api/analyst", { method: "POST", body: JSON.stringify({ question, sessionId: sessionId ?? undefined }) });
      setSessionId(r.sessionId);
      setMessages((m) => [...m, { role: "assistant", content: r.answer.summary, payload: r.answer }]);
      loadSessions();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sidebarContent = (
    <>
      <button className={`${btnPrimary} w-full`} onClick={() => { openSeq.current++; setSessionId(null); setMessages([]); setLoadingSession(false); setError(null); setSidebarOpen(false); }}>New conversation</button>
      <h2 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-faint">Your conversations</h2>
      <ul className="mt-1 space-y-0.5">
        {sessions.map((s) => (
          <li key={s.id}><button onClick={() => open(s.id)} className={`w-full truncate rounded px-2 py-1.5 text-left text-sm ${s.id === sessionId ? "bg-panel-2 text-fg" : "text-muted hover:text-fg"}`}>{s.title}</button></li>
        ))}
        {!sessions.length && <li className="px-2 text-xs text-faint">None yet. Conversations are private to your account.</li>}
      </ul>
    </>
  );

  return (
    <div className="relative flex h-full w-full overflow-hidden">
      <aside className="scroll-thin hidden w-64 shrink-0 overflow-y-auto border-r border-line bg-panel p-3 md:block" aria-label="Conversations">
        {sidebarContent}
      </aside>
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Conversations">
          <button className="absolute inset-0 bg-black/60" aria-label="Close conversations" onClick={() => setSidebarOpen(false)} />
          <div className="scroll-thin absolute inset-y-0 left-0 w-[85%] max-w-xs overflow-y-auto border-r border-line bg-panel p-3">
            <div className="mb-2 flex justify-end"><button onClick={() => setSidebarOpen(false)} className="rounded px-2 py-1 text-xs text-muted hover:text-fg">Close</button></div>
            {sidebarContent}
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-panel px-3 py-1.5 md:hidden">
          <button className={btn} onClick={() => setSidebarOpen(true)} aria-haspopup="dialog">Conversations ({sessions.length})</button>
          <button className={btn} onClick={() => { openSeq.current++; setSessionId(null); setMessages([]); setLoadingSession(false); setError(null); }}>New</button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl space-y-5 p-4">
            {loadingSession ? (
              <p className="text-sm text-muted" role="status">Loading conversation…</p>
            ) : messages.length === 0 ? (
              <div className="rounded-lg border border-line bg-panel p-5">
                <h1 className="text-lg font-semibold">AI analyst</h1>
                <p className="mt-1 text-sm text-muted">
                  Answers are composed only from events SignalAtlas has stored, retrieved before each answer and cited by reference. Facts, attributed claims and inferences are kept separate.
                  It has no access to classified or comprehensive intelligence, and reported volume reflects source coverage.
                </p>
                {status && !status.aiConfigured && <p className="mt-2 rounded border border-line bg-bg/40 px-2 py-1.5 text-xs text-muted">No model is configured (ANTHROPIC_API_KEY unset): answers will list retrieved evidence without synthesis.</p>}
                <div className="mt-4 flex flex-wrap gap-2">{EXAMPLES.map((e) => <button key={e} className={`${btn} text-left`} onClick={() => ask(e)}>{e}</button>)}</div>
              </div>
            ) : null}
            {!loadingSession && messages.map((m, i) => m.role === "user" ? (
              <div key={i} className="ml-auto w-fit max-w-[85%] break-words rounded-lg bg-accent/15 px-3 py-2 text-sm">{m.content}</div>
            ) : (
              <div key={i} className="rounded-lg border border-line bg-panel p-4">{m.payload ? <Answer a={m.payload} turnId={`t${i}`} /> : <p className="text-sm break-words">{m.content}</p>}</div>
            ))}
            {busy && <p className="text-sm text-muted" role="status">Retrieving evidence and composing an answer…</p>}
            {error && <ErrorState message={error} />}
            <div ref={end} />
          </div>
        </div>
        <form className="shrink-0 border-t border-line bg-panel p-3" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
          <div className="mx-auto flex max-w-3xl gap-2">
            <label htmlFor="ask" className="sr-only">Ask a question</label>
            <input id="ask" value={q} onChange={(e) => setQ(e.target.value)} maxLength={1000} placeholder="Ask about recent reporting…"
              className="min-w-0 flex-1 rounded-md border border-line bg-bg px-3 py-2 text-sm placeholder:text-faint focus:border-accent focus:outline-none" />
            <button className={btnPrimary} disabled={busy || q.trim().length < 3}>Ask</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function AnalystPage() {
  return <Suspense fallback={null}><AnalystInner /></Suspense>;
}
