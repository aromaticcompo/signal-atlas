import "server-only";
import { db } from "@/lib/db/client";
import type { EventFilters } from "@/lib/domain/filters";
import { countryName } from "@/lib/domain/geo";
import { CATEGORY_LABEL, SEVERITY_LABEL, VERIFICATION_LABEL, type Category, type SeverityLevel, type Verification } from "@/lib/domain/types";
import { eventWhere, mode } from "./queries";

interface ExportRow {
  id: string; title: string; category: Category; country_codes: string[]; severity_level: SeverityLevel | null; verification_status: Verification;
  independent_origin_count: number; event_time_start: Date | null; last_published_at: Date | null; location_name: string | null; geographic_precision: string | null;
  latitude: number | null; longitude: number | null;
  sources: { publisher: string; url: string; title: string; export_allowed: boolean; source_id: string }[];
}

export async function exportRows(f: EventFilters, userId: string | null, cap = 5000) {
  const sql = db();
  const rows = await sql<ExportRow[]>`
    SELECT e.id, e.title, e.category, e.country_codes, e.severity_level, e.verification_status, e.independent_origin_count, e.event_time_start,
      e.last_published_at, l.location_name, l.geographic_precision, l.latitude, l.longitude,
      coalesce((SELECT json_agg(json_build_object('publisher', d.publisher, 'url', d.url, 'title', d.title, 'source_id', d.source_id,
        'export_allowed', coalesce(p.export_allowed, false)) ORDER BY d.published_at)
        FROM event_documents ed JOIN source_documents d ON d.id = ed.document_id LEFT JOIN source_policies p ON p.source_id = d.source_id
        WHERE ed.event_id = e.id), '[]') AS sources
    FROM events e LEFT JOIN event_locations l ON l.event_id = e.id AND l.is_primary
    WHERE ${eventWhere(f, userId)} ORDER BY coalesce(e.last_published_at, e.first_seen_at) DESC LIMIT ${cap}`;
  const withheld = new Set<string>();
  for (const r of rows) for (const s of r.sources) if (!s.export_allowed) { withheld.add(s.source_id); s.title = "[title withheld: provider does not permit redistribution]"; }
  return { rows, withheldSources: [...withheld] };
}

function header(f: EventFilters, n: number, withheld: string[]) {
  return [
    `SignalAtlas export — ${mode() === "demo" ? "DEMO (synthetic data, not real reporting)" : "CONNECTED provider data"}`,
    `Generated: ${new Date().toISOString()}`,
    `Filters: window=${f.window}${f.country.length ? ` countries=${f.country.join(",")}` : ""}${f.region ? ` region=${f.region}` : ""}${f.category.length ? ` categories=${f.category.join(",")}` : ""}${f.minSeverity ? ` minSeverity=${f.minSeverity}` : ""}${f.verification.length ? ` verification=${f.verification.join(",")}` : ""}${f.q ? ` q="${f.q}"` : ""}`,
    `Events: ${n}`,
    "Caveats: Severity is reported impact; verification counts independent originating reports and is not proof. Casualty figures are attributed claims. Coordinates, when present, are city-level unless stated.",
    ...(withheld.length ? [`Redistribution: titles from ${withheld.join(", ")} are withheld per provider terms; links are retained.`] : []),
  ];
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // neutralise spreadsheet formula injection
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(f: EventFilters, data: Awaited<ReturnType<typeof exportRows>>) {
  const datasetLabel = mode() === "demo" ? "demo (synthetic)" : "connected";
  const lines: string[] = [
    ["event_id", "title", "category", "countries", "location", "location_precision", "latitude", "longitude", "event_time_utc", "last_report_utc", "severity", "verification", "independent_origins", "source_urls", "dataset", "filter_window"].join(","),
  ];
  for (const r of data.rows) {
    lines.push([r.id, r.title, CATEGORY_LABEL[r.category], r.country_codes.join(" "), r.location_name, r.geographic_precision, r.latitude, r.longitude,
      r.event_time_start?.toISOString(), r.last_published_at?.toISOString(), r.severity_level ? SEVERITY_LABEL[r.severity_level] : "not assessed",
      VERIFICATION_LABEL[r.verification_status], r.independent_origin_count, r.sources.map((s) => s.url).join(" "), datasetLabel, f.window].map(csvCell).join(","));
  }
  return lines.join("\n");
}

export function toMarkdown(f: EventFilters, data: Awaited<ReturnType<typeof exportRows>>) {
  const md = header(f, data.rows.length, data.withheldSources).map((l, i) => (i === 0 ? `# ${l}` : `- ${l}`));
  for (const r of data.rows) {
    md.push("", `## ${r.title.replace(/[#*_`[\]]/g, "")}`,
      `- ${CATEGORY_LABEL[r.category]} · ${r.country_codes.map(countryName).join(", ") || "location unknown"}${r.location_name ? ` · ${r.location_name} (${r.geographic_precision})` : ""}`,
      `- Severity: ${r.severity_level ? SEVERITY_LABEL[r.severity_level] : "not assessed"} · Verification: ${VERIFICATION_LABEL[r.verification_status]} (${r.independent_origin_count} independent origins)`,
      `- Event time: ${r.event_time_start?.toISOString() ?? "not stated"} · Last report: ${r.last_published_at?.toISOString() ?? "unknown"}`,
      ...r.sources.slice(0, 8).map((s) => `  - ${s.publisher}: [${s.title.replace(/[[\]]/g, "")}](${s.url})`));
  }
  return md.join("\n");
}

/** Minimal text PDF (Helvetica, A4, paginated) with no external dependencies. */
export function toPdf(f: EventFilters, data: Awaited<ReturnType<typeof exportRows>>): Uint8Array {
  const lines: string[] = [...header(f, data.rows.length, data.withheldSources), ""];
  for (const r of data.rows) {
    lines.push(`${r.title}`, `   ${CATEGORY_LABEL[r.category]} | ${r.country_codes.map(countryName).join(", ") || "location unknown"} | severity ${r.severity_level ? SEVERITY_LABEL[r.severity_level] : "n/a"} | ${VERIFICATION_LABEL[r.verification_status]} | last report ${r.last_published_at?.toISOString().slice(0, 16) ?? "?"}`);
    for (const s of r.sources.slice(0, 3)) lines.push(`   - ${s.publisher}: ${s.url}`);
    lines.push("");
  }
  const wrap = (s: string) => {
    const ascii = s.normalize("NFKD").replace(/[^\x20-\x7e]/g, "");
    const out: string[] = [];
    for (let i = 0; i < ascii.length; i += 98) out.push(ascii.slice(i, i + 98));
    return out.length ? out : [""];
  };
  const all = lines.flatMap(wrap);
  const perPage = 60;
  const pages: string[][] = [];
  for (let i = 0; i < all.length; i += perPage) pages.push(all.slice(i, i + perPage));
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 4 + i * 2);
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((p, i) => {
    const content = `BT /F1 9 Tf 40 800 Td 12 TL ${p.map((l) => `(${esc(l)}) '`).join(" ")} ET`;
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
  });
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
