"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { mergeMarketTicks, type MarketsPayload, type MarketTicksPayload } from "@/lib/domain/markets";
import { fetchJson } from "./live";

export type RefreshIntervalSec = 5 | 8 | 15 | 30;
export type TickDirection = "up" | "down";

const INTERVAL_KEY = "sa-markets-interval-sec";

export function useRealtimeMarkets(windowKey: string, liveVersion: number) {
  const [data, setData] = useState<MarketsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [ticking, setTicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [intervalSec, setIntervalSecState] = useState<RefreshIntervalSec>(8);
  const [flashMap, setFlashMap] = useState<Record<string, TickDirection>>({});
  const [lastTickAt, setLastTickAt] = useState<number | null>(null);
  const [secondsAgo, setSecondsAgo] = useState(0);

  const prevPricesRef = useRef<Map<string, number>>(new Map());
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(INTERVAL_KEY));
      if (saved === 5 || saved === 8 || saved === 15 || saved === 30) {
        setIntervalSecState(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const setIntervalSec = useCallback((sec: RefreshIntervalSec) => {
    setIntervalSecState(sec);
    try { localStorage.setItem(INTERVAL_KEY, String(sec)); } catch { /* ignore */ }
  }, []);

  const loadFull = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJson<MarketsPayload>(`/api/markets?window=${windowKey}`);
      setData(res);
      const nextPrices = new Map<string, number>();
      for (const q of res.quotes) nextPrices.set(q.symbol, q.price);
      prevPricesRef.current = nextPrices;
      setLastTickAt(Date.now());
      setSecondsAgo(0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [windowKey]);

  const pollTicks = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    setTicking(true);
    try {
      const ticksPayload = await fetchJson<MarketTicksPayload>("/api/markets/ticks");
      const flashes: Record<string, TickDirection> = {};
      const nextPrices = new Map<string, number>();
      for (const t of ticksPayload.ticks) {
        const prev = prevPricesRef.current.get(t.symbol);
        if (prev !== undefined && t.price !== prev) {
          flashes[t.symbol] = t.price > prev ? "up" : "down";
        }
        nextPrices.set(t.symbol, t.price);
      }
      prevPricesRef.current = nextPrices;
      setData((prev) => (prev ? mergeMarketTicks(prev, ticksPayload) : prev));
      setLastTickAt(Date.now());
      setSecondsAgo(0);

      if (Object.keys(flashes).length > 0) {
        setFlashMap(flashes);
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
        flashTimerRef.current = setTimeout(() => setFlashMap({}), 950);
      }
    } catch {
      // Keep showing last known quotes on transient tick errors
    } finally {
      setTicking(false);
    }
  }, []);

  useEffect(() => {
    loadFull();
  }, [loadFull, liveVersion]);

  useEffect(() => {
    if (paused || !data) return;
    const id = setInterval(() => {
      void pollTicks();
    }, intervalSec * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void pollTicks();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [paused, intervalSec, data, pollTicks]);

  useEffect(() => {
    if (!lastTickAt) return;
    const id = setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastTickAt) / 1000)));
    }, 1000);
    return () => clearInterval(id);
  }, [lastTickAt]);

  useEffect(() => () => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
  }, []);

  return {
    data,
    loading,
    ticking,
    error,
    paused,
    setPaused,
    intervalSec,
    setIntervalSec,
    flashMap,
    secondsAgo,
    refresh: loadFull,
    pollTicks,
  };
}
