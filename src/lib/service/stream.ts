// Supervisor for push (stream) sources: keeps a subscription open, reconnects
// with capped exponential backoff + jitter, and reports health. Records go
// through the same pipeline as polled ones. No stream provider is configured
// in this build; the supervisor is exercised by unit tests with a fake source.
import type { RawRecord, SourceAdapter } from "@/lib/ingest/types";

export interface StreamHooks {
  onRecord(raw: RawRecord): Promise<void>;
  onState(state: "connected" | "disconnected", error?: string): Promise<void> | void;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res) => {
    const t = setTimeout(res, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true });
  });

export async function superviseStream(adapter: SourceAdapter, hooks: StreamHooks, signal: AbortSignal, maxBackoffMs = 300_000) {
  if (!adapter.stream) throw new Error(`${adapter.id} is not a stream adapter`);
  let failures = 0;
  const sleep = hooks.sleep ?? defaultSleep;
  while (!signal.aborted) {
    try {
      await hooks.onState("connected");
      await adapter.stream.subscribe(async (raw) => {
        failures = 0; // healthy once data flows
        await hooks.onRecord(raw);
      }, signal);
      if (signal.aborted) break;
      throw new Error("stream ended");
    } catch (e) {
      if (signal.aborted) break;
      failures++;
      await hooks.onState("disconnected", e instanceof Error ? e.message : String(e));
      const base = Math.min(maxBackoffMs, 1000 * 2 ** Math.min(failures, 10));
      await sleep(base / 2 + Math.random() * (base / 2), signal);
    }
  }
}
