// SignalAtlas Activity Index (SAI), method version sai-1 — EXPERIMENTAL.
// A descriptive aggregate of *reported* activity over a stated window. It is
// not a probability of war, escalation or any future event. See
// docs/activity-index.md for the full method.
import type { Category, SeverityLevel, Verification } from "./types";

export const SAI_VERSION = "sai-1";

export interface IndexEventInput {
  eventTime: Date; // event_time_start, else first_seen_at
  severity: SeverityLevel | null;
  verification: Verification;
  category: Category;
  documentCount: number;
  publisherCount: number;
}

export interface IndexComponent {
  key: string;
  label: string;
  weight: number;
  value: number; // 0..1
  points: number; // weight * value * 100
  explanation: string;
}

export type ActivityIndexResult =
  | {
      status: "ok";
      version: string;
      score: number;
      components: IndexComponent[];
      windowDays: number;
      baselineDays: number;
      calculatedAt: string;
      coverage: Coverage;
    }
  | {
      status: "insufficient_data";
      version: string;
      reason: string;
      windowDays: number;
      baselineDays: number;
      calculatedAt: string;
      coverage: Coverage;
    };

interface Coverage {
  windowEvents: number;
  baselineEvents: number;
  documents: number;
  maxPublishersPerEvent: number;
}

const SEVERITY_WEIGHT: Record<string, number> = { "1": 0.5, "2": 1, "3": 2, "4": 4, null: 0.25 };
const CONFIDENCE_WEIGHT: Record<Verification, number> = {
  corroborated: 1,
  single_source: 0.6,
  disputed: 0.5,
  retracted: 0,
};

export const SAI_WEIGHTS = { intensity: 0.35, change: 0.25, harm: 0.2, kinetic: 0.2 } as const;
export const SAI_MIN_DOCUMENTS = 8;
export const SAI_MIN_EVENTS = 4;

export function computeActivityIndex(
  events: IndexEventInput[],
  now: Date,
  windowDays = 7,
  baselineDays = 28,
): ActivityIndexResult {
  const dayMs = 86_400_000;
  const wStart = now.getTime() - windowDays * dayMs;
  const bStart = wStart - baselineDays * dayMs;
  const live = events.filter((e) => e.verification !== "retracted");
  const win = live.filter((e) => e.eventTime.getTime() >= wStart && e.eventTime.getTime() <= now.getTime());
  const base = live.filter((e) => e.eventTime.getTime() >= bStart && e.eventTime.getTime() < wStart);
  const coverage: Coverage = {
    windowEvents: win.length,
    baselineEvents: base.length,
    documents: [...win, ...base].reduce((s, e) => s + e.documentCount, 0),
    maxPublishersPerEvent: Math.max(0, ...[...win, ...base].map((e) => e.publisherCount)),
  };
  const calculatedAt = now.toISOString();
  const common = { version: SAI_VERSION, windowDays, baselineDays, calculatedAt, coverage };

  if (coverage.documents < SAI_MIN_DOCUMENTS || win.length + base.length < SAI_MIN_EVENTS) {
    return {
      status: "insufficient_data",
      ...common,
      reason: `Needs at least ${SAI_MIN_EVENTS} events and ${SAI_MIN_DOCUMENTS} source documents across the ${windowDays + baselineDays}-day span; found ${win.length + base.length} events and ${coverage.documents} documents. Low counts usually reflect source coverage, not calm.`,
    };
  }

  const weighted = (list: IndexEventInput[]) =>
    list.reduce((s, e) => s + SEVERITY_WEIGHT[String(e.severity)] * CONFIDENCE_WEIGHT[e.verification], 0);
  const wPerDay = weighted(win) / windowDays;
  const bPerDay = weighted(base) / baselineDays;

  const intensity = 1 - Math.exp(-wPerDay / 3);
  const ratio = (wPerDay + 0.25) / (bPerDay + 0.25);
  const change = Math.min(1, Math.max(0, (Math.log2(ratio) + 2) / 4)); // ratio 1 -> 0.5
  const harm = win.length ? win.filter((e) => (e.severity ?? 0) >= 3).length / win.length : 0;
  const kinetic = win.length ? win.filter((e) => e.category === "armed_clash" || e.category === "strike").length / win.length : 0;

  const mk = (key: keyof typeof SAI_WEIGHTS, label: string, value: number, explanation: string): IndexComponent => ({
    key, label, weight: SAI_WEIGHTS[key], value: round(value, 3), points: round(SAI_WEIGHTS[key] * value * 100, 1), explanation,
  });
  const components = [
    mk("intensity", "Reported intensity", intensity, `${wPerDay.toFixed(2)} severity- and confidence-weighted events/day in the window (saturating curve, k=3).`),
    mk("change", "Change vs. baseline", change, `Window rate is ${ratio.toFixed(2)}× the preceding ${baselineDays}-day baseline (1.0× scores 0.5).`),
    mk("harm", "Share with reported harm", harm, `${Math.round(harm * 100)}% of window events have severity High or Critical.`),
    mk("kinetic", "Kinetic share", kinetic, `${Math.round(kinetic * 100)}% of window events are armed clashes or strikes.`),
  ];
  const score = Math.round(components.reduce((s, c) => s + c.points, 0));
  return { status: "ok", ...common, score, components };
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
