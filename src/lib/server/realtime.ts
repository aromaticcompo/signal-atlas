import "server-only";
import { db } from "@/lib/db/client";

// Per web-process realtime state: one shared LISTEN connection (real Postgres
// only) fanned out to SSE clients, plus delivery-lag samples for /api/metrics.

type Listener = () => void;
const g = globalThis as unknown as {
  __saRealtime?: { listeners: Set<Listener>; listening: boolean; clients: number; pushLag: number[]; mode: "notify" | "poll" };
};
const state = (g.__saRealtime ??= { listeners: new Set(), listening: false, clients: 0, pushLag: [], mode: "poll" });

export function realtimeMode() {
  return state.mode;
}

/** Subscribe to change notifications. Falls back silently to polling-only. */
export async function subscribe(fn: Listener) {
  state.listeners.add(fn);
  if (!state.listening && process.env.DB_PREPARE !== "false") {
    state.listening = true;
    try {
      await db().listen("signalatlas_changes", () => { for (const l of state.listeners) l(); });
      state.mode = "notify";
    } catch {
      state.listening = false;
      state.mode = "poll";
    }
  }
  return () => state.listeners.delete(fn);
}

export function clientConnected(delta: 1 | -1) {
  state.clients = Math.max(0, state.clients + delta);
}

/** Seconds between data being stored (DB watermark) and the SSE message leaving this server. */
export function recordPushLag(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  state.pushLag.push(seconds);
  if (state.pushLag.length > 500) state.pushLag.splice(0, state.pushLag.length - 500);
}

export function realtimeStats() {
  const s = [...state.pushLag].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null);
  return { clients: state.clients, mode: state.mode, pushLagP50: q(0.5), pushLagP95: q(0.95), samples: s.length };
}
