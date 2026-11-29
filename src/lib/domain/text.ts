// Text normalization, URL canonicalization and similarity used by the
// ingestion pipeline. Pure functions (no I/O) so they can be unit tested.
import { createHash } from "node:crypto";

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_|ref$|ref_src$|cmpid$|ocid$|smid$|s$|share$)/i;

/** Canonical URL: https, lowercase host, no www/fragment/tracking params, sorted query. */
export function canonicalizeUrl(raw: string): string {
  const u = new URL(raw.trim());
  u.protocol = "https:";
  u.hostname = u.hostname.toLowerCase().replace(/^www\.|^m\.|^amp\./, "");
  u.hash = "";
  const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAMS.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = keep.length ? "?" + new URLSearchParams(keep).toString() : "";
  u.pathname = u.pathname.replace(/\/amp\/?$/, "/").replace(/\/+$/, "") || "/";
  return u.toString();
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const STOP = new Set(
  "a an and are as at be by for from has have in into is it its of on or over says said than that the their there this to was were will with after amid near new report reports reported update live latest".split(" "),
);

export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokens(s: string): string[] {
  return normalizeText(s)
    .split(" ")
    .filter((t) => t.length > 2 && !STOP.has(t))
    .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t));
}

export function jaccard(a: Iterable<string>, b: Iterable<string>): number {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Word 3-shingles for near-duplicate (syndication) detection on body text. */
export function shingles(s: string, k = 3): Set<string> {
  const w = normalizeText(s).split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + k <= w.length; i++) out.add(w.slice(i, i + k).join(" "));
  if (!out.size && w.length) out.add(w.join(" "));
  return out;
}

/** Hash of normalized title+excerpt: identical rewrites of the same copy collide. */
export function contentHash(title: string, excerpt: string | null | undefined): string {
  return sha256(normalizeText(`${title} ${excerpt ?? ""}`));
}

/** Strip HTML tags/entities and control chars from untrusted provider text. */
export function sanitizeText(s: string | null | undefined, max = 2000): string | null {
  if (!s) return null;
  const out = s
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return out ? out.slice(0, max) : null;
}

/** Extract `(Wire Name)` / `- Wire Name` style syndication credits. */
export function syndicationCredit(text: string, knownWires: string[]): string | null {
  for (const wire of knownWires) {
    const re = new RegExp(`(\\(${wire}\\)|\\b${wire}\\s*[-–—:]|via ${wire}|${wire} reported)`, "i");
    if (re.test(text)) return wire;
  }
  return null;
}
