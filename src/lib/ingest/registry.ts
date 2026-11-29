// Source registry: code adapters + feed entries from config/sources.json.
import fs from "node:fs";
import path from "node:path";
import type { Dataset } from "@/lib/domain/types";
import { demoAdapter } from "./adapters/demo";
import { gdeltAdapter } from "./adapters/gdelt";
import { reliefwebAdapter } from "./adapters/reliefweb";
import { createRssAdapter, type RssFeedConfig } from "./adapters/rss";
import type { SourceAdapter } from "./types";

function loadFeeds(): RssFeedConfig[] {
  const file = process.env.SOURCES_CONFIG ?? path.resolve(process.cwd(), "config/sources.json");
  if (!fs.existsSync(file)) return [];
  const cfg = JSON.parse(fs.readFileSync(file, "utf8")) as { rss?: RssFeedConfig[] };
  const ids = new Set<string>();
  return (cfg.rss ?? []).filter((f) => {
    if (!/^[a-z0-9-]{3,48}$/.test(f.id) || ids.has(f.id) || !/^https:\/\//.test(f.url)) {
      console.error(`ignoring invalid feed entry ${JSON.stringify(f.id)}`);
      return false;
    }
    if (!(f.minRefreshSeconds >= 60) || !(f.refreshSeconds >= f.minRefreshSeconds)) {
      console.error(`ignoring feed ${f.id}: refreshSeconds must be >= minRefreshSeconds >= 60`);
      return false;
    }
    ids.add(f.id);
    return true;
  });
}

let cached: SourceAdapter[] | null = null;
export function allAdapters(): SourceAdapter[] {
  return (cached ??= [demoAdapter, gdeltAdapter, reliefwebAdapter, ...loadFeeds().map(createRssAdapter)]);
}
export const adaptersFor = (dataset: Dataset) => allAdapters().filter((a) => a.dataset === dataset);
export const adapterById = (id: string) => allAdapters().find((a) => a.id === id);
