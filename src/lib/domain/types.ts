// Client-safe domain types shared by API routes, worker and UI.

export const CATEGORIES = [
  "armed_clash",
  "strike",
  "protest",
  "diplomacy",
  "sanctions",
  "humanitarian",
  "infrastructure",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  armed_clash: "Armed clashes",
  strike: "Strikes",
  protest: "Protests",
  diplomacy: "Diplomacy",
  sanctions: "Sanctions",
  humanitarian: "Humanitarian",
  infrastructure: "Infrastructure disruption",
  other: "Other",
};

export const VERIFICATION = ["single_source", "corroborated", "disputed", "retracted"] as const;
export type Verification = (typeof VERIFICATION)[number];
export const VERIFICATION_LABEL: Record<Verification, string> = {
  single_source: "Single source",
  corroborated: "Corroborated",
  disputed: "Disputed",
  retracted: "Retracted",
};

/** 1 = low, 2 = elevated, 3 = high, 4 = critical. Null = not assessed. */
export type SeverityLevel = 1 | 2 | 3 | 4;
export const SEVERITY_LABEL: Record<SeverityLevel, string> = {
  1: "Low",
  2: "Elevated",
  3: "High",
  4: "Critical",
};

export type Precision = "exact" | "city" | "admin1" | "country" | "region" | "unknown";
export type TimePrecision = "exact" | "hour" | "day" | "week" | "unknown";
export type Dataset = "demo" | "connected";
export type SourceType = "news" | "wire" | "official_statement" | "humanitarian_report" | "dataset_record";

export const TIME_WINDOWS = { "6h": 6, "24h": 24, "72h": 72, "7d": 168, "14d": 336, "30d": 720 } as const;
export type TimeWindow = keyof typeof TIME_WINDOWS;

export interface EventLocation {
  latitude: number | null;
  longitude: number | null;
  locationName: string | null;
  countryCode: string | null;
  precision: Precision;
  provenance: string;
  geocodingMethod: string;
}

export interface EventSummary {
  id: string;
  title: string;
  category: Category;
  countryCodes: string[];
  region: string | null;
  eventTimeStart: string | null;
  eventTimePrecision: TimePrecision;
  firstSeenAt: string;
  lastPublishedAt: string | null;
  updatedAt: string;
  severityLevel: SeverityLevel | null;
  verificationStatus: Verification;
  documentCount: number;
  publisherCount: number;
  independentOriginCount: number;
  hasCorrection: boolean;
  revisionNumber: number;
  location: EventLocation | null;
  bookmarked?: boolean;
}

export interface EvidenceRef {
  documentId: string;
  title: string;
  url: string;
  publisher: string;
  sourceType: SourceType;
  publishedAt: string | null;
  retrievedAt: string;
  stance: "supports" | "disputes" | "retracts";
  excerpt: string | null;
  originGroup: string | null;
  syndicatedFrom: string | null;
  isRetracted: boolean;
}

export interface Claim {
  id: string;
  claimType: "occurrence" | "attributed" | "casualty" | "official_position";
  text: string;
  attributedTo: string | null;
  status: Verification;
  casualtyKind: "killed" | "injured" | "displaced" | null;
  casualtyMin: number | null;
  casualtyMax: number | null;
  asOf: string | null;
  evidence: EvidenceRef[];
}

export interface Revision {
  revisionNumber: number;
  changeType: "created" | "update" | "correction" | "retraction" | "merge";
  reason: string;
  changedAt: string;
}

export interface EventDetail extends EventSummary {
  neutralSummary: string | null;
  severityRationale: string | null;
  uncertaintyNotes: string | null;
  eventTimeEnd: string | null;
  claims: Claim[];
  documents: (EvidenceRef & { relation: string })[];
  revisions: Revision[];
  actors: { name: string; actorType: string; role: string }[];
  related: EventSummary[];
}

export interface FeedPage {
  items: EventSummary[];
  nextCursor: string | null;
  total: number;
  asOf: string;
}

export interface SourceHealth {
  id: string;
  name: string;
  kind: string;
  dataset: Dataset;
  enabled: boolean;
  status: "unknown" | "ok" | "degraded" | "down" | "disabled" | "unconfigured";
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  missingConfig: string[];
  policy: {
    documentationUrl: string;
    authRequired: string;
    allowedUses: string;
    redistribution: string;
    attribution: string;
    rateLimit: string;
    refreshSeconds: number;
    expectedDelay: string;
    retention: string;
    storeRawContent: boolean;
    exportAllowed: boolean;
  } | null;
  stale: boolean;
}

export interface SystemStatus {
  mode: Dataset;
  lastIngestionAt: string | null;
  lastEventUpdateAt: string | null;
  degradedSources: string[];
  stale: boolean;
  aiConfigured: boolean;
  /** A worker process has sent a heartbeat recently; without one nothing is being collected. */
  workerOnline: boolean;
  workerLastBeatAt: string | null;
}
