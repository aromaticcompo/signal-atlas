import { z } from "zod";
import { filterSchema } from "@/lib/domain/filters";
import { assertSameOrigin, handler, parseJson, rateLimit } from "@/lib/server/api";
import { exportRows, toCsv, toMarkdown, toPdf } from "@/lib/server/exports";
import { currentUserId } from "@/lib/server/session";

const schema = z.object({ format: z.enum(["csv", "markdown", "pdf"]), filters: z.record(z.string(), z.unknown()).default({}) });

export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  rateLimit(req, "exports", 10);
  const body = await parseJson(req, schema);
  const filters = filterSchema.parse(body.filters);
  const data = await exportRows(filters, await currentUserId());
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const disposition = (ext: string) => `attachment; filename="signalatlas-${stamp}.${ext}"`;
  if (body.format === "csv") {
    return new Response(toCsv(filters, data), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": disposition("csv") } });
  }
  if (body.format === "markdown") {
    return new Response(toMarkdown(filters, data), { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": disposition("md") } });
  }
  return new Response(toPdf(filters, data) as BodyInit, { headers: { "content-type": "application/pdf", "content-disposition": disposition("pdf") } });
});
