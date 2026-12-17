import { describe, expect, test } from "bun:test";
import {
  filterSources,
  formatBriefingDate,
  groupSourcesByTier,
} from "../briefingUtils";
import type { BriefingSource } from "../api";

function source(overrides: Partial<BriefingSource>): BriefingSource {
  return {
    id: "s",
    instanceId: "inst-1",
    name: "Fonte",
    url: "https://example.test/feed.xml",
    kind: "rss",
    tier: "normal",
    category: null,
    active: true,
    addedAt: "2026-12-01T00:00:00.000Z",
    lastFetchAt: null,
    etag: null,
    lastModified: null,
    lastError: null,
    lastErrorAt: null,
    ...overrides,
  };
}

describe("briefingUtils (pannello Fonti, ticket 187)", () => {
  const sources = [
    source({ id: "a", name: "Quotidiano AI", tier: "important", category: "AI" }),
    source({ id: "b", name: "Canale YouTube", kind: "youtube", url: "https://youtube.com/@x" }),
    source({ id: "c", name: "Blog di cucina", tier: "important" }),
  ];

  test("filterSources cerca in nome, URL e categoria (senza maiuscole)", () => {
    expect(filterSources(sources, "").map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(filterSources(sources, "AI").map((s) => s.id)).toEqual(["a"]);
    expect(filterSources(sources, "youtube").map((s) => s.id)).toEqual(["b"]);
    expect(filterSources(sources, "  cucina ").map((s) => s.id)).toEqual(["c"]);
    expect(filterSources(sources, "niente")).toEqual([]);
  });

  test("groupSourcesByTier mette gli importanti prima e i normali dopo, senza perdere nessuno", () => {
    const groups = groupSourcesByTier(sources);
    expect(groups.important.map((s) => s.id)).toEqual(["a", "c"]);
    expect(groups.normal.map((s) => s.id)).toEqual(["b"]);
    expect([...groups.important, ...groups.normal]).toHaveLength(sources.length);
  });

  test("formatBriefingDate è tollerante: null su date assenti o illeggibili", () => {
    expect(formatBriefingDate(null)).toBeNull();
    expect(formatBriefingDate("non-una-data")).toBeNull();
    const formatted = formatBriefingDate("2026-12-17T06:00:00.000Z");
    expect(typeof formatted).toBe("string");
    expect((formatted ?? "").length > 0).toBe(true);
  });
});
