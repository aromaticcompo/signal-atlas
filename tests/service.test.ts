import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { maxAgeSeconds, parseFeed } from "@/lib/ingest/adapters/rss";
import type { SourceAdapter } from "@/lib/ingest/types";
import { decryptSecret, encryptSecret } from "@/lib/service/credentials";
import { needsEnrichment } from "@/lib/service/enrich-policy";
import { validateForPublication, type PublishableEvent } from "@/lib/service/publication";
import { retryDelayMs } from "@/lib/service/queue";
import { effectiveIntervalSeconds, jitter, nextRunDelaySeconds } from "@/lib/service/schedule-policy";
import { superviseStream } from "@/lib/service/stream";

describe("polling interval policy", () => {
  it("never polls faster than the provider floor or provider-signalled minimum", () => {
    expect(effectiveIntervalSeconds({ defaultSeconds: 900, minSeconds: 300 })).toBe(900);
    expect(effectiveIntervalSeconds({ defaultSeconds: 900, minSeconds: 300, overrideSeconds: 120 })).toBe(300);
    expect(effectiveIntervalSeconds({ defaultSeconds: 900, minSeconds: 300, overrideSeconds: 3600 })).toBe(3600);
    expect(effectiveIntervalSeconds({ defaultSeconds: 900, minSeconds: 300, providerMinSeconds: 1800 })).toBe(1800);
    expect(effectiveIntervalSeconds({ defaultSeconds: 10, minSeconds: 10 })).toBe(60); // global floor
  });
  it("backs off after failures, honours Retry-After, caps at 6 h", () => {
    expect(nextRunDelaySeconds(900, 0)).toBe(900);
    expect(nextRunDelaySeconds(900, 1)).toBe(1800);
    expect(nextRunDelaySeconds(900, 10)).toBe(6 * 3600);
    expect(nextRunDelaySeconds(900, 1, 7200)).toBe(7200);
  });
  it("jitter only lengthens the interval", () => {
    expect(jitter(600, 0)).toBe(600);
    expect(jitter(600, 0.999)).toBeLessThanOrEqual(660);
    expect(jitter(600, 0.5)).toBeGreaterThanOrEqual(600);
  });
  it("job retry delays grow and respect provider delays", () => {
    expect(retryDelayMs(1)).toBeGreaterThanOrEqual(15_000);
    expect(retryDelayMs(4)).toBeGreaterThanOrEqual(120_000);
    expect(retryDelayMs(1, 600_000)).toBe(600_000);
  });
});

describe("encrypted credentials", () => {
  const key = { key: randomBytes(32), id: "test" };
  it("round-trips and never stores plaintext", () => {
    const e = encryptSecret("my-appname-123", key);
    expect(e.ciphertext).not.toContain("my-appname");
    expect(decryptSecret({ ciphertext: e.ciphertext, iv: e.iv, auth_tag: e.authTag, key_id: e.keyId }, key)).toBe("my-appname-123");
  });
  it("rejects tampering and wrong keys", () => {
    const e = encryptSecret("secret-value", key);
    const flipped = Buffer.from(e.ciphertext, "base64");
    flipped[0] ^= 1;
    expect(() => decryptSecret({ ciphertext: flipped.toString("base64"), iv: e.iv, auth_tag: e.authTag, key_id: e.keyId }, key)).toThrow();
    expect(() => decryptSecret({ ciphertext: e.ciphertext, iv: e.iv, auth_tag: e.authTag, key_id: e.keyId }, { key: randomBytes(32), id: "other" })).toThrow(/different/);
  });
});

describe("publication gate", () => {
  const ok: PublishableEvent = {
    title: "Drone strike reported near Kharkiv", category: "strike", countries: ["UA"], severity: 2, verification: "corroborated",
    independentOrigins: 2, publisherCount: 3, documentCount: 4, eventStart: new Date(Date.now() - 3600e3), lastPublished: new Date(),
    location: { lat: 49.99, lng: 36.23, precision: "city" }, summary: "Two reports describe a strike near Kharkiv.", hasRationale: true,
  };
  it("passes a valid event", () => expect(validateForPublication(ok)).toEqual([]));
  it("quarantines centroid coordinates, inconsistent verification and future times", () => {
    expect(validateForPublication({ ...ok, location: { lat: 49, lng: 31, precision: "country" } }).join()).toMatch(/centroid/);
    expect(validateForPublication({ ...ok, independentOrigins: 1 }).join()).toMatch(/corroborated/);
    expect(validateForPublication({ ...ok, lastPublished: new Date(Date.now() + 3 * 3600e3) }).join()).toMatch(/future/);
    expect(validateForPublication({ ...ok, countries: ["ZZ"] }).join()).toMatch(/unknown country/);
    expect(validateForPublication({ ...ok, location: { lat: 1, lng: null, precision: "city" } }).join()).toMatch(/partial/);
  });
});

describe("LLM enrichment is used only where needed", () => {
  const meta = { category: "strike" as const, countries: ["UA"] };
  it("skips well-understood English documents and all synthetic data", () => {
    expect(needsEnrichment({ language: "en", excerpt: "x", metadata: {} }, meta)).toEqual([]);
    expect(needsEnrichment({ language: "fr", excerpt: null, metadata: { synthetic: true } }, { category: "other", countries: [] })).toEqual([]);
  });
  it("flags translation, classification, location and headline-only summaries", () => {
    expect(needsEnrichment({ language: "fr", excerpt: "x", metadata: {} }, meta)).toEqual(["translation"]);
    expect(needsEnrichment({ language: "en", excerpt: null, metadata: {} }, { category: "other", countries: [] })).toEqual(["classification", "location_extraction", "summary"]);
  });
});

describe("RSS provider signals", () => {
  it("reads <ttl> and Cache-Control max-age as polling floors", () => {
    const xml = `<rss><channel><title>Feed</title><ttl>30</ttl><item><title>A</title><link>https://x.example/a</link><guid>a</guid><pubDate>Sat, 28 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
    const f = parseFeed(xml, "fallback");
    expect(f.ttlSeconds).toBe(1800);
    expect(f.items[0]).toMatchObject({ title: "A", link: "https://x.example/a", source: "Feed" });
    expect(maxAgeSeconds("public, max-age=600")).toBe(600);
    expect(maxAgeSeconds(null)).toBeNull();
  });
});

describe("stream supervisor", () => {
  it("reconnects with backoff after the stream drops and stops on abort", async () => {
    const ctrl = new AbortController();
    let connects = 0;
    const got: string[] = [];
    const states: string[] = [];
    const fake = {
      id: "fake-stream", getUsagePolicy: () => ({ mode: "stream" }),
      stream: {
        async subscribe(onRecord: (r: { externalId: string; payload: unknown }) => Promise<void>) {
          connects++;
          await onRecord({ externalId: `r${connects}`, payload: {} });
          if (connects >= 3) ctrl.abort();
          throw new Error("socket closed");
        },
      },
    } as unknown as SourceAdapter;
    const sleeps: number[] = [];
    await superviseStream(fake, {
      onRecord: async (r) => { got.push(r.externalId); },
      onState: (s) => { states.push(s); },
      sleep: async (ms) => { sleeps.push(ms); },
    }, ctrl.signal);
    expect(got).toEqual(["r1", "r2", "r3"]);
    expect(connects).toBe(3);
    expect(states.filter((s) => s === "disconnected").length).toBe(2);
    expect(sleeps.every((ms) => ms > 0)).toBe(true);
  });
});
