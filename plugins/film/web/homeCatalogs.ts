import type {
  FilmExploreDto,
  FilmExploreEntryDto,
  FilmExploreFixedCatalogDto,
  FilmExploreGroupKey,
  FilmHydratedRowDto,
} from "./api";

export const EXPLORE_GROUP_ORDER: readonly FilmExploreGroupKey[] = [
  "suggerimenti",
  "watchlist",
  "creazioni",
  "tutti",
];

/** Catalogo fisso di ricerca sempre presente nel manifest Stremio: mai in Home né in Esplora. */
export const FIXED_SEARCH_CATALOG_ID = "yaca_search_standard";

export function isFixedCatalog(
  id: string,
  fissi?: readonly FilmExploreFixedCatalogDto[],
): boolean {
  if (id === FIXED_SEARCH_CATALOG_ID) return true;
  if (!fissi || fissi.length === 0) return false;
  return fissi.some((f) => f.id === id);
}

/**
 * Restituisce gli id dei cataloghi attivi nell'ordine effettivo del manifest Stremio.
 * Preferisce l'elenco autorevole `attivi`/`cataloghi` esposto da YACA v8; ripiega sui
 * flag `attivo`/`ordine` nei gruppi solo se il server non fornisce i campi top-level.
 */
export function getAuthoritativeActiveIds(explore: FilmExploreDto): string[] {
  const seen = new Set<string>();
  const pushUnique = (list: string[], id: string) => {
    const clean = id.trim();
    if (!clean || seen.has(clean) || isFixedCatalog(clean, explore.fissi)) return;
    seen.add(clean);
    list.push(clean);
  };

  if (Array.isArray(explore.attivi)) {
    const out: string[] = [];
    for (const id of explore.attivi) {
      if (typeof id === "string") pushUnique(out, id);
    }
    return out;
  }

  if (Array.isArray(explore.cataloghi)) {
    const out: string[] = [];
    const sorted = [...explore.cataloghi].sort((a, b) => a.ordine - b.ordine);
    for (const item of sorted) {
      if (typeof item?.id === "string") pushUnique(out, item.id);
    }
    return out;
  }

  const orderedEntries: Array<{ entry: FilmExploreEntryDto; seq: number }> = [];
  const entrySeen = new Set<string>();
  let seq = 0;
  for (const key of EXPLORE_GROUP_ORDER) {
    for (const entry of explore.gruppi[key] ?? []) {
      if (!entry.attivo || entrySeen.has(entry.id) || isFixedCatalog(entry.id, explore.fissi)) {
        continue;
      }
      entrySeen.add(entry.id);
      orderedEntries.push({ entry, seq: seq++ });
    }
  }
  return orderedEntries
    .sort((a, b) => {
      const ordA = a.entry.ordine ?? Number.MAX_SAFE_INTEGER;
      const ordB = b.entry.ordine ?? Number.MAX_SAFE_INTEGER;
      if (ordA !== ordB) return ordA - ordB;
      return a.seq - b.seq;
    })
    .map((item) => item.entry.id);
}

/**
 * Applica in modo immutabile l'ordine esplicito `attivi` sia ai campi top-level
 * (`attivi`/`cataloghi`) sia alle voci dei gruppi, così Home ed Esplora restano
 * coerenti dopo ogni toggle o riordino ottimistico.
 */
export function applyActiveOrderToExplore(
  explore: FilmExploreDto,
  attivi: readonly string[],
): FilmExploreDto {
  const cleanAttivi: string[] = [];
  const orderMap = new Map<string, number>();
  for (const id of attivi) {
    if (!id || orderMap.has(id) || isFixedCatalog(id, explore.fissi)) continue;
    orderMap.set(id, cleanAttivi.length);
    cleanAttivi.push(id);
  }

  const nextGruppi: FilmExploreDto["gruppi"] = {};
  for (const key of EXPLORE_GROUP_ORDER) {
    const entries = explore.gruppi[key];
    if (!entries || entries.length === 0) continue;
    nextGruppi[key] = entries.map((entry) => {
      const ord = orderMap.get(entry.id);
      const attivo = ord !== undefined;
      return {
        ...entry,
        attivo,
        ordine: attivo ? ord : null,
      };
    });
  }

  return {
    ...explore,
    gruppi: nextGruppi,
    attivi: cleanAttivi,
    cataloghi: cleanAttivi.map((id, ordine) => ({ id, ordine })),
  };
}

/**
 * Raccoglie gli id di righe marcate nascoste (`nascosta: true`) come difesa ulteriore
 * rispetto al filtro lato server di YACA (`righeServibili` e `GET /rows`).
 */
export function getHiddenCatalogSets(rows: readonly FilmHydratedRowDto[]): {
  hiddenRowIds: Set<string>;
  hiddenCatalogIds: Set<string>;
} {
  const hiddenRowIds = new Set<string>();
  const hiddenCatalogIds = new Set<string>();
  for (const row of rows) {
    if (row.nascosta === true) {
      hiddenRowIds.add(row.rowId);
      if (row.catalog_id) hiddenCatalogIds.add(row.catalog_id);
    }
  }
  return { hiddenRowIds, hiddenCatalogIds };
}

export type HomeCatalogListItem =
  | {
      kind: "row";
      id: string;
      row: FilmHydratedRowDto;
      entry?: FilmExploreEntryDto;
    }
  | {
      kind: "catalog";
      id: string;
      entry: FilmExploreEntryDto;
    };

/**
 * Costruisce l'elenco unico ordinato della Home unendo i cataloghi attivi di
 * `/api/film/esplora` (ordine reale del manifest Stremio) con i dati idratati di
 * `/api/film/rows`. Esclude i cataloghi fissi di ricerca e le righe nascoste/spente.
 */
export function buildHomeCatalogList(
  explore: FilmExploreDto,
  rows: readonly FilmHydratedRowDto[],
): HomeCatalogListItem[] {
  const entryById = new Map<string, FilmExploreEntryDto>();
  for (const key of EXPLORE_GROUP_ORDER) {
    for (const entry of explore.gruppi[key] ?? []) {
      if (!entryById.has(entry.id)) entryById.set(entry.id, entry);
    }
  }

  const rowByCatalogId = new Map<string, FilmHydratedRowDto>();
  for (const row of rows) {
    if (row.catalog_id) rowByCatalogId.set(row.catalog_id, row);
  }

  const { hiddenCatalogIds } = getHiddenCatalogSets(rows);
  const activeIds = getAuthoritativeActiveIds(explore);

  const items: HomeCatalogListItem[] = [];
  for (const id of activeIds) {
    if (isFixedCatalog(id, explore.fissi) || hiddenCatalogIds.has(id)) continue;

    const entry = entryById.get(id);
    const row = rowByCatalogId.get(id);

    // Una riga spenta o nascosta non viene servita dal manifest YACA: resta fuori dalla Home.
    if (row?.nascosta === true || row?.stato === "spenta") continue;

    if (row) {
      items.push({ kind: "row", id, row, ...(entry ? { entry } : {}) });
    } else if (entry) {
      items.push({ kind: "catalog", id, entry });
    }
  }
  return items;
}

/**
 * Filtra i gruppi di Esplora tenendo SOLO i cataloghi non attivi (`attivo === false`),
 * escludendo i cataloghi fissi di ricerca e le righe nascoste.
 */
export function buildInactiveExploreGroups(
  explore: FilmExploreDto,
  rows: readonly FilmHydratedRowDto[] = [],
): Partial<Record<FilmExploreGroupKey, FilmExploreEntryDto[]>> {
  const activeSet = new Set(getAuthoritativeActiveIds(explore));
  const { hiddenCatalogIds } = getHiddenCatalogSets(rows);

  const filtered: Partial<Record<FilmExploreGroupKey, FilmExploreEntryDto[]>> = {};
  for (const key of EXPLORE_GROUP_ORDER) {
    const entries = explore.gruppi[key] ?? [];
    const inactive = entries.filter(
      (entry) =>
        !activeSet.has(entry.id) &&
        !isFixedCatalog(entry.id, explore.fissi) &&
        !hiddenCatalogIds.has(entry.id),
    );
    if (inactive.length > 0) {
      filtered[key] = inactive;
    }
  }
  return filtered;
}
