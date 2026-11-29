"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { SystemStatus } from "@/lib/domain/types";

export type Connection = "connecting" | "connected" | "reconnecting" | "offline";

interface LiveState {
  connection: Connection;
  status: SystemStatus | null;
  statusError: boolean;
  /** Increments whenever the server reports new data. */
  version: number;
  /** Timing of the last SSE change message (delivery delay = receivedAt - storedAt, approximate: clocks differ). */
  lastDelivery: { storedAt: string | null; sentAt: string; receivedAt: string; transport: string } | null;
  timezone: string;
  setTimezone: (tz: string) => void;
  refreshStatus: () => void;
}

const Ctx = createContext<LiveState | null>(null);

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch {}
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const [connection, setConnection] = useState<Connection>("connecting");
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [version, setVersion] = useState(0);
  const [timezone, setTz] = useState("UTC");
  const [lastDelivery, setLastDelivery] = useState<LiveState["lastDelivery"]>(null);
  const esRef = useRef<EventSource | null>(null);

  const refreshStatus = useCallback(() => {
    fetchJson<SystemStatus>("/api/status")
      .then((s) => { setStatus(s); setStatusError(false); })
      .catch(() => setStatusError(true));
  }, []);

  useEffect(() => {
    refreshStatus();
    fetchJson<{ preferences: { timezone: string } }>("/api/preferences")
      .then((p) => setTz(p.preferences.timezone || "UTC"))
      .catch(() => {});
    const id = setInterval(refreshStatus, 60_000); // keeps "stale" age honest
    return () => clearInterval(id);
  }, [refreshStatus]);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    const open = () => {
      const es = new EventSource("/api/stream");
      esRef.current = es;
      es.addEventListener("hello", () => setConnection("connected"));
      es.addEventListener("changed", (ev) => {
        setConnection("connected");
        try {
          const d = JSON.parse((ev as MessageEvent).data);
          setLastDelivery({ storedAt: d.storedAt ?? null, sentAt: d.sentAt, receivedAt: new Date().toISOString(), transport: d.transport ?? "poll" });
        } catch {}
        setVersion((v) => v + 1);
        refreshStatus();
      });
      es.addEventListener("db_error", () => setConnection("reconnecting"));
      es.onerror = () => {
        if (closed) return;
        setConnection(navigator.onLine ? "reconnecting" : "offline");
        if (es.readyState === EventSource.CLOSED) {
          retry = setTimeout(open, 10_000);
        }
      };
    };
    open();
    const onOffline = () => setConnection("offline");
    const onOnline = () => setConnection("reconnecting");
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      closed = true;
      clearTimeout(retry);
      esRef.current?.close();
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [refreshStatus]);

  return (
    <Ctx.Provider value={{ connection, status, statusError, version, lastDelivery, timezone, setTimezone: setTz, refreshStatus }}>
      {children}
    </Ctx.Provider>
  );
}

export function useLive() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useLive outside LiveProvider");
  return v;
}
