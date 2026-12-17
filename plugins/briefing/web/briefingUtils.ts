import type { BriefingSource, BriefingSourceTier } from "./api";

/**
 * Le regole pure del pannello Fonti (ticket 187): ricerca, raggruppamento per tier e la
 * data leggibile dell'ultimo fetch. Stanno fuori dal componente perché si sbagliano senza
 * vederlo (41 fonti in un pannello stretto: senza ricerca e gruppi si perde).
 */

/** Le fonti che corrispondono alla ricerca (nome, URL, categoria), nell'ordine dato. */
export function filterSources(
  sources: readonly BriefingSource[],
  search: string,
): BriefingSource[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return [...sources];
  return sources.filter((source) => {
    const haystack = [source.name, source.url, source.category ?? ""]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

/** I due gruppi del pannello: prima gli importanti, poi i normali. */
export function groupSourcesByTier(
  sources: readonly BriefingSource[],
): Record<BriefingSourceTier, BriefingSource[]> {
  return {
    important: sources.filter((source) => source.tier === "important"),
    normal: sources.filter((source) => source.tier !== "important"),
  };
}

const formatter = new Intl.DateTimeFormat("it-IT", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** `2024-12-11T06:00:00.000Z` → «11 dic, 07:00» (nel fuso di chi guarda). `null` se illeggibile. */
export function formatBriefingDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return formatter.format(new Date(ms));
}
