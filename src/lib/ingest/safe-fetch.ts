// Outbound HTTP for ingestion with SSRF protection, limits and polite retries.
//  - only http(s), default ports; optional host allowlist per adapter
//  - DNS resolved and every address checked against private/reserved ranges
//  - redirects followed manually (max 3) and re-validated at each hop
//  - timeout, response size cap, content-type allowlist
//  - bounded retries with exponential backoff + jitter; honours 429/503 Retry-After
//  - conditional requests (If-None-Match / If-Modified-Since)
import dns from "node:dns/promises";
import net from "node:net";

export class FetchError extends Error {
  constructor(message: string, readonly status?: number, readonly retryable = false, readonly retryAfterMs: number | null = null) {
    super(message);
  }
}

export interface SafeFetchOptions {
  allowedHosts?: string[];
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string[]; // allowed content-type prefixes
  retries?: number;
  etag?: string | null;
  lastModified?: string | null;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Base delay for exponential backoff (providers with spacing rules need more). */
  backoffBaseMs?: number;
  /** Test hook: override DNS lookup. */
  lookup?: (host: string) => Promise<string[]>;
}

export interface SafeResponse {
  status: number;
  notModified: boolean;
  body: string;
  contentType: string;
  etag: string | null;
  lastModified: string | null;
  cacheControl: string | null;
  url: string;
}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v) || v.startsWith("64:ff9b:") || v.startsWith("2001:db8");
  }
  return true; // unparseable -> reject
}

async function defaultLookup(host: string): Promise<string[]> {
  const res = await dns.lookup(host, { all: true, verbatim: true });
  return res.map((r) => r.address);
}

export async function assertPublicUrl(raw: string, opts: Pick<SafeFetchOptions, "allowedHosts" | "lookup"> = {}): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new FetchError(`invalid URL`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new FetchError(`blocked scheme ${u.protocol}`);
  if (u.username || u.password) throw new FetchError("credentials in URL are not allowed");
  if (u.port && !["80", "443"].includes(u.port)) throw new FetchError(`blocked port ${u.port}`);
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (opts.allowedHosts && !opts.allowedHosts.some((h) => host === h || host.endsWith("." + h))) {
    throw new FetchError(`host ${host} not in adapter allowlist`);
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new FetchError(`blocked host ${host}`);
  }
  const addrs = net.isIP(host) ? [host] : await (opts.lookup ?? defaultLookup)(host);
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new FetchError(`host ${host} resolves to a private or reserved address`);
  return u;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); rej(new FetchError("aborted")); }, { once: true });
  });

export function backoffMs(attempt: number, retryAfter?: string | null, base = 1000, cap = 60_000): number {
  base = base || 1000;
  if (retryAfter) {
    const secs = Number(retryAfter);
    const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(ms) && ms > 0) return Math.min(ms, 5 * 60_000);
  }
  const exp = Math.min(cap, base * 2 ** attempt);
  return Math.round(exp / 2 + Math.random() * (exp / 2)); // "equal jitter"
}

async function readLimited(res: Response, maxBytes: number): Promise<string> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new FetchError(`response too large (${len} bytes)`);
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FetchError(`response exceeded ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<SafeResponse> {
  const { timeoutMs = 15_000, maxBytes = 5_000_000, retries = 3, accept = ["application/json", "text/", "application/xml", "application/rss+xml", "application/atom+xml"] } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      let url = rawUrl;
      for (let hop = 0; hop <= 3; hop++) {
        const target = await assertPublicUrl(url, opts);
        const headers: Record<string, string> = {
          "user-agent": "SignalAtlas/0.1 (+self-hosted geopolitical monitor)",
          accept: accept.join(", "),
          ...opts.headers,
        };
        if (opts.etag) headers["if-none-match"] = opts.etag;
        if (opts.lastModified) headers["if-modified-since"] = opts.lastModified;
        const ctrl = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(opts.signal ? [opts.signal] : [])]);
        const res = await fetch(target, { headers, redirect: "manual", signal: ctrl });
        if (res.status >= 300 && res.status < 400 && res.status !== 304) {
          const loc = res.headers.get("location");
          if (!loc) throw new FetchError(`redirect without location`, res.status);
          url = new URL(loc, target).toString();
          continue; // re-validated at the top of the loop
        }
        if (res.status === 304) {
          return { status: 304, notModified: true, body: "", contentType: "", etag: opts.etag ?? null, lastModified: opts.lastModified ?? null, cacheControl: res.headers.get("cache-control"), url };
        }
        if (res.status === 429 || res.status === 503 || res.status >= 500) {
          const wait = backoffMs(attempt, res.headers.get("retry-after"), opts.backoffBaseMs);
          const ra = res.headers.get("retry-after");
          const raMs = ra ? (Number.isFinite(Number(ra)) ? Number(ra) * 1000 : Date.parse(ra) - Date.now()) : null;
          lastErr = new FetchError(`HTTP ${res.status}`, res.status, true, raMs && raMs > 0 ? raMs : null);
          if (attempt < retries) await sleep(wait, opts.signal);
          break; // retry outer loop
        }
        if (!res.ok) throw new FetchError(`HTTP ${res.status}`, res.status, false);
        const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
        if (!accept.some((a) => contentType.startsWith(a))) throw new FetchError(`unexpected content-type ${contentType || "(none)"}`);
        const body = await readLimited(res, maxBytes);
        return { status: res.status, notModified: false, body, contentType, etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified"), cacheControl: res.headers.get("cache-control"), url };
      }
      if (lastErr instanceof FetchError && lastErr.retryable) continue;
      throw new FetchError("too many redirects");
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof FetchError ? e.retryable : e instanceof Error && (e.name === "TimeoutError" || e.name === "TypeError");
      if (!retryable || attempt === retries) break;
      await sleep(backoffMs(attempt, null, opts.backoffBaseMs), opts.signal);
    }
  }
  throw lastErr instanceof Error ? lastErr : new FetchError(String(lastErr));
}
