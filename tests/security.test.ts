import { describe, expect, it } from "vitest";
import { assertPublicUrl, backoffMs, isPrivateAddress } from "@/lib/ingest/safe-fetch";
import { redact } from "@/lib/ingest/runner";
import { planRetrieval as planRetrievalForTest } from "@/lib/analyst/plan";

describe("SSRF protection", () => {
  it("classifies private and reserved addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it("rejects dangerous URLs before any request", async () => {
    const lookup = async () => ["93.184.216.34"];
    await expect(assertPublicUrl("file:///etc/passwd", { lookup })).rejects.toThrow(/scheme/);
    await expect(assertPublicUrl("http://localhost/x", { lookup })).rejects.toThrow(/blocked host/);
    await expect(assertPublicUrl("http://user:pw@example.com/", { lookup })).rejects.toThrow(/credentials/);
    await expect(assertPublicUrl("http://example.com:8080/", { lookup })).rejects.toThrow(/port/);
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(/private/);
    await expect(assertPublicUrl("https://api.gdeltproject.org/x", { lookup, allowedHosts: ["reliefweb.int"] })).rejects.toThrow(/allowlist/);
  });
  it("rejects hostnames that resolve to private addresses (DNS rebinding to internal)", async () => {
    await expect(assertPublicUrl("https://evil.example/", { lookup: async () => ["10.0.0.5"] })).rejects.toThrow(/private/);
    await expect(assertPublicUrl("https://ok.example/", { lookup: async () => ["93.184.216.34"] })).resolves.toBeInstanceOf(URL);
  });
});

describe("retry policy", () => {
  it("honours Retry-After and applies jittered exponential backoff", () => {
    expect(backoffMs(0, "7")).toBe(7000);
    const b = backoffMs(3);
    expect(b).toBeGreaterThanOrEqual(4000);
    expect(b).toBeLessThanOrEqual(8000);
    expect(backoffMs(20)).toBeLessThanOrEqual(60_000);
  });
});

describe("secret redaction", () => {
  it("removes configured secrets and credential-looking values from logs", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-1234567890abcdef";
    const out = redact("failed https://api.reliefweb.int/v2/reports?appname=myapp&x=1 key sk-ant-test-1234567890abcdef postgres://u:p@h/db");
    expect(out).not.toMatch(/myapp|1234567890abcdef|u:p@/);
    delete process.env.ANTHROPIC_API_KEY;
  });
});

describe("analyst retrieval planning", () => {
  it("derives windows, places and categories from the question", () => {
    const p = planRetrievalForTest("What changed in Sudan over the last 24 hours?");
    expect(p.filters.window).toBe("24h");
    expect(p.filters.country).toEqual(["SD"]);
    const p72 = planRetrievalForTest("What changed in Sudan over the last 72 hours?");
    expect(p72.filters.window).toBe("72h");
    expect(p72.filters.country).toEqual(["SD"]);
    expect(p72.compare).toBe(true);
    const pCompareDefault = planRetrievalForTest("What changed in Sudan?");
    expect(pCompareDefault.filters.window).toBe("7d");
    expect(pCompareDefault.compare).toBe(true);
    const d = planRetrievalForTest("Which recent reports describe diplomatic developments?");
    expect(d.filters.category).toContain("diplomacy");
    expect(planRetrievalForTest("Compare current reporting with the previous seven days").compare).toBe(true);
  });
});
