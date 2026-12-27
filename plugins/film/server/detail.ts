import {
  YacaApiError,
  type YacaClient,
  type YacaPreviewCard,
} from "./yacaClient";

/**
 * Scheda titolo e fila poster per i widget OpenUI e il tool `dettaglio_titolo` (ticket 05).
 *
 * Perché un modulo dedicato:
 * - Le rotte HTTP (`/api/film/scheda`, `/api/film/riga`) e il tool `dettaglio_titolo`
 *   devono restituire la **stessa forma pulita**, senza passare dal loopback HTTP.
 * - La rotta `/:userHandle/meta/:type/:id.json` di YACA è pubblica (niente Bearer), ma
 *   per conoscere `userHandle` e `hostUrl` serve `getInstallInfoForInstance` (che usa il
 *   token dell'istanza).
 * - Dal contratto `meta_v3` di YACA il meta Tier 1 espone `genres`, `runtime` (solo film,
 *   forma `"139m"`) e `trailers` (`[{ source, type }]`): qui diventano `generi`, `durata`
 *   e `trailer` (URL YouTube). Restano normalizzati senza inventare nulla (`null` o `[]`)
 *   perché una scheda vecchia in cache o un titolo senza trailer possono non averli.
 */

export type FilmMedium = "movie" | "series";

export interface FilmTrailer {
  ytId: string;
  url: string;
}

export interface FilmDetail {
  tmdbId: number | null;
  medium: FilmMedium;
  titolo: string;
  anno: string | null;
  poster: string | null;
  trama: string | null;
  voto: number | null;
  generi: string[];
  durata: string | null;
  trailer: FilmTrailer | null;
  /** Flag opzionale esposto da YACA (`_isAnime` / animazione giapponese) per il vincolo `no anime`. */
  anime?: boolean;
}

export interface FilmRowTitle {
  tmdbId: number | null;
  titolo: string | null;
  poster: string | null;
  anno: string | null;
  anime?: boolean;
}

export interface FilmRowWidget {
  rowId: string;
  nome: string;
  ordine: number;
  medium: FilmMedium;
  origine: "motore" | "agente";
  stato?: "accesa" | "spenta";
  nota?: string;
  titoli: FilmRowTitle[];
}

export const DEFAULT_DETAIL_CACHE_TTL_MS = 5 * 60_000;
const DEFAULT_DETAIL_CACHE_MAX = 200;

export interface FilmDetailServiceOptions {
  yaca: YacaClient;
  cacheTtlMs?: number;
  cacheMax?: number;
  now?: () => number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Converte un `tmdbId` (numero intero positivo o stringa numerica) in intero sicuro.
 * Rifiuta 0, negativi, decimali o stringhe non numeriche.
 */
export function parseTmdbId(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

/**
 * Converte il parametro `medium` in `"movie" | "series"` (default `"movie"` se assente).
 * Valori sconosciuti restituiscono `null` (errore 400).
 */
export function parseMedium(raw: unknown): FilmMedium | null {
  if (raw === undefined || raw === null) return "movie";
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "movie";
  if (trimmed === "movie" || trimmed === "series") return trimmed;
  return null;
}

/**
 * Normalizza il medium di un payload YACA (`movie|film`, `series|serie|tv`) in
 * `"movie" | "series"`. Ritorna `null` se il valore non dichiara un medium.
 */
export function normalizeFilmMedium(raw: unknown): FilmMedium | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  if (value === "movie" || value === "film") return "movie";
  if (value === "series" || value === "serie" || value === "tv") return "series";
  return null;
}

/** Titolo normalizzato per il confronto (minuscolo, senza accenti, solo alfanumerici). */
export function normalizeFilmTitle(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Confronto tollerante tra il titolo di una scheda e quello atteso (es. il titolo del
 * seme di `/seeds`): basta l'uguaglianza normalizzata oppure l'inclusione (le schede
 * YACA a volte aggiungono sottotitoli o anni al nome).
 */
export function filmTitlesMatch(candidate: string, expected: string): boolean {
  const a = normalizeFilmTitle(candidate);
  const b = normalizeFilmTitle(expected);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

export const MEDIUM_AMBIGUO_CODE = "medium_ambiguo";

export type MediumAmbiguoReason =
  | "both_match"
  | "no_match"
  | "both_exist"
  | "no_meta";

/**
 * Errore di risoluzione del medium: un tmdbId esiste sia come film sia come serie (o
 * nessuno dei due medium è verificabile). Il tool che lo riceve deve rifiutare invece
 * di indovinare, così non mostra mai titolo/poster sbagliati.
 */
export class MediumAmbiguoError extends Error {
  readonly code = MEDIUM_AMBIGUO_CODE;
  readonly tmdbId: number;
  readonly reason: MediumAmbiguoReason;

  constructor(tmdbId: number, reason: MediumAmbiguoReason) {
    super(mediumAmbiguoMessage(tmdbId, reason));
    this.name = "MediumAmbiguoError";
    this.tmdbId = tmdbId;
    this.reason = reason;
  }
}

function mediumAmbiguoMessage(tmdbId: number, reason: MediumAmbiguoReason): string {
  switch (reason) {
    case "both_match":
      return `id ${tmdbId} ambiguo tra film e serie: il titolo corrisponde a entrambi, serve il medium`;
    case "no_match":
      return `id ${tmdbId} ambiguo tra film e serie: nessuna scheda corrisponde al titolo atteso, serve il medium`;
    case "both_exist":
      return `id ${tmdbId} ambiguo tra film e serie: esiste sia come film sia come serie, serve il medium`;
    default:
      return `id ${tmdbId} ambiguo tra film e serie: nessuna scheda trovata, serve il medium`;
  }
}

/**
 * Legge la scheda di un titolo su un medium preciso; un 404 significa «assente su quel
 * medium» (non è un errore dell'operazione), mentre gli altri errori risalgono.
 */
export async function tryGetFilmDetail(
  detail: FilmDetailService,
  instanceId: string,
  tmdbId: number,
  medium: FilmMedium,
): Promise<FilmDetail | null> {
  try {
    return await detail.getDetailForInstance(instanceId, tmdbId, medium);
  } catch (err) {
    if (err instanceof YacaApiError && err.status === 404) return null;
    throw err;
  }
}

export interface ResolveFilmMediumOptions {
  /** Medium dichiarato dal chiamante (argomento del tool, riga, seme): salta la verifica. */
  medium?: FilmMedium | null;
  /** Titolo atteso (es. titolo del seme): serve per la verifica incrociata tra i due medium. */
  expectedTitle?: string | null;
}

export interface ResolvedFilmMedium {
  tmdbId: number;
  medium: FilmMedium;
  /** Scheda del titolo sul medium risolto; `null` se manca (degrado senza poster). */
  detail: FilmDetail | null;
  source: "esplicito" | "verifica_titolo" | "unico_medium";
}

/**
 * Regola unica del plugin: **ogni risoluzione di un titolo parte da un medium esplicito**.
 *
 * - Se il chiamante dichiara il medium, si usa quello senza verifica (la scheda può
 *   mancare: il chiamante decide se degradare).
 * - Se manca, si interrogano i due medium e si accetta solo quello che combacia con il
 *   titolo atteso; se non c'è titolo atteso si accetta solo quando il tmdbId esiste per
 *   un medium solo. In tutti gli altri casi si lancia `MediumAmbiguoError`: meglio un
 *   rifiuto leggibile che il poster di *Breakfast on Pluto* al posto di *New Girl*.
 */
export async function resolveTitleMedium(
  detail: FilmDetailService,
  instanceId: string,
  tmdbId: number,
  options: ResolveFilmMediumOptions = {},
): Promise<ResolvedFilmMedium> {
  if (options.medium) {
    const found = await tryGetFilmDetail(detail, instanceId, tmdbId, options.medium);
    return { tmdbId, medium: options.medium, detail: found, source: "esplicito" };
  }

  const movie = await tryGetFilmDetail(detail, instanceId, tmdbId, "movie");
  const series = await tryGetFilmDetail(detail, instanceId, tmdbId, "series");
  const expected = options.expectedTitle?.trim() ?? "";

  if (expected) {
    const movieMatch = movie !== null && filmTitlesMatch(movie.titolo, expected);
    const seriesMatch = series !== null && filmTitlesMatch(series.titolo, expected);
    if (movieMatch && !seriesMatch) {
      return { tmdbId, medium: "movie", detail: movie, source: "verifica_titolo" };
    }
    if (seriesMatch && !movieMatch) {
      return { tmdbId, medium: "series", detail: series, source: "verifica_titolo" };
    }
    throw new MediumAmbiguoError(tmdbId, movieMatch && seriesMatch ? "both_match" : "no_match");
  }

  if (movie && !series) {
    return { tmdbId, medium: "movie", detail: movie, source: "unico_medium" };
  }
  if (series && !movie) {
    return { tmdbId, medium: "series", detail: series, source: "unico_medium" };
  }
  throw new MediumAmbiguoError(tmdbId, movie && series ? "both_exist" : "no_meta");
}

/** Costruisce l'URL pubblico del meta Stremio su YACA (`tmdb:{medium}:{tmdbId}.json`). */
export function buildStremioMetaUrl(
  hostUrl: string,
  userHandle: string,
  medium: FilmMedium,
  tmdbId: number,
): string {
  const cleanHost = hostUrl.replace(/\/+$/, "");
  return `${cleanHost}/${encodeURIComponent(userHandle)}/meta/${medium}/tmdb:${medium}:${tmdbId}.json`;
}

/** Costruisce l'URL pubblico del meta Stremio su YACA usando un id arbitrario (es. IMDb `tt0133093`). */
export function buildStremioMetaUrlById(
  hostUrl: string,
  userHandle: string,
  medium: FilmMedium,
  rawId: string,
): string {
  const cleanHost = hostUrl.replace(/\/+$/, "");
  return `${cleanHost}/${encodeURIComponent(userHandle)}/meta/${medium}/${encodeURIComponent(rawId)}.json`;
}

export type ParsedCardId =
  | { kind: "tmdb"; tmdbId: number; idMedium?: FilmMedium }
  | { kind: "imdb"; id: string };

/** Estrae un `tmdbId` numerico positivo da un id stringa (`tmdb:603`, `tmdb:movie:603`, `tv:79788`, ecc.). */
export function extractTmdbIdFromString(raw: string): number | null {
  const trimmed = raw.trim();
  const match =
    trimmed.match(/^tmdb:(?:(?:movie|tv|series):)?(\d+)$/i) ??
    trimmed.match(/^(?:movie|tv|series):(\d+)$/i);
  if (!match) return null;
  return parseTmdbId(match[1]);
}

/**
 * Interpreta un `cardId` proveniente dalle card catalogo di YACA:
 * - `tmdb:<n>`, `tmdb:movie:<n>`, `tmdb:tv:<n>`, `tmdb:series:<n>`
 * - `movie:<n>`, `tv:<n>`, `series:<n>`
 * - `tt<digits>` (IMDb)
 */
export function parseCardId(raw: unknown): ParsedCardId | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tmdbMatch =
    trimmed.match(/^tmdb:(?:(movie|tv|series):)?(\d+)$/i) ??
    trimmed.match(/^(movie|tv|series):(\d+)$/i);
  if (tmdbMatch) {
    const tmdbId = parseTmdbId(tmdbMatch[2]);
    if (tmdbId === null) return null;
    const idMedium = tmdbMatch[1] ? normalizeFilmMedium(tmdbMatch[1]) ?? undefined : undefined;
    return {
      kind: "tmdb",
      tmdbId,
      ...(idMedium ? { idMedium } : {}),
    };
  }

  if (/^tt\d+$/i.test(trimmed)) {
    return { kind: "imdb", id: trimmed.toLowerCase() };
  }

  return null;
}

function resolvePosterUrl(raw: unknown, hostUrl: string): string | null {
  const value = asNonEmptyString(raw);
  if (!value) return null;
  if (value.startsWith("http://") || value.startsWith("https://")) return value;
  if (value.startsWith("//")) return `https:${value}`;
  if (value.startsWith("/")) return `${hostUrl.replace(/\/+$/, "")}${value}`;
  return value;
}

function parseRating(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parseRuntime(raw: unknown): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed || null;
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return `${Math.round(raw)}m`;
  }
  return null;
}

function parseGenres(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push(item.trim());
    }
  }
  return out;
}

function parseTrailer(raw: unknown): FilmTrailer | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const candidates = raw
    .map((entry) => asRecord(entry))
    .map((entry) => ({
      source: asNonEmptyString(entry.source),
      type: asNonEmptyString(entry.type),
    }))
    .filter((entry): entry is { source: string; type: string | null } => entry.source !== null);
  if (candidates.length === 0) return null;

  const preferred =
    candidates.find((c) => c.type?.toLowerCase() === "trailer") ?? candidates[0]!;
  return {
    ytId: preferred.source,
    url: `https://www.youtube.com/watch?v=${encodeURIComponent(preferred.source)}`,
  };
}

/**
 * Normalizza l'oggetto `meta` restituito da YACA (`sanitizeCatalogMeta`) nella forma
 * stabile della scheda. Ritorna `null` se il meta manca o non ha titolo.
 */
export function normalizeStremioMeta(
  rawMeta: unknown,
  tmdbId: number | null,
  medium: FilmMedium,
  hostUrl: string,
): FilmDetail | null {
  if (!rawMeta || typeof rawMeta !== "object" || Array.isArray(rawMeta)) return null;
  const meta = asRecord(rawMeta);
  const titolo = asNonEmptyString(meta.name) ?? asNonEmptyString(meta.title);
  if (!titolo) return null;

  const resolvedTmdbId =
    tmdbId !== null
      ? tmdbId
      : parseTmdbId(meta.tmdbId ?? meta.tmdb_id) ??
        (typeof meta.id === "string" ? extractTmdbIdFromString(meta.id) : null);

  const generi = parseGenres(meta.genres);
  const originalLang = asNonEmptyString(meta.original_language)?.toLowerCase() ?? null;
  const animeFlag =
    typeof meta._isAnime === "boolean"
      ? meta._isAnime
      : typeof meta.anime === "boolean"
        ? meta.anime
        : typeof meta.isAnime === "boolean"
          ? meta.isAnime
          : originalLang === "ja" &&
              generi.some((g) => g.toLowerCase() === "animation" || g.toLowerCase() === "animazione")
            ? true
            : undefined;

  return {
    tmdbId: resolvedTmdbId,
    medium,
    titolo,
    anno: asNonEmptyString(meta.releaseInfo),
    poster: resolvePosterUrl(meta.poster, hostUrl),
    trama: asNonEmptyString(meta.description),
    voto: parseRating(meta.imdbRating),
    generi,
    durata: parseRuntime(meta.runtime),
    trailer: parseTrailer(meta.trailers),
    ...(animeFlag !== undefined ? { anime: animeFlag } : {}),
  };
}

function extractTmdbIdFromCard(card: YacaPreviewCard): number | null {
  if (typeof card.tmdbId === "number" && Number.isSafeInteger(card.tmdbId) && card.tmdbId > 0) {
    return card.tmdbId;
  }
  return extractTmdbIdFromString(card.id);
}

export function createFilmDetailService(options: FilmDetailServiceOptions) {
  const { yaca } = options;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_DETAIL_CACHE_TTL_MS;
  const cacheMax = options.cacheMax ?? DEFAULT_DETAIL_CACHE_MAX;
  const now = options.now ?? (() => Date.now());

  // Cache breve in memoria per `(instanceId, medium, tmdbId)`: evita di martellare
  // YACA quando più widget o il modello leggono la stessa scheda nello stesso turno.
  const cache = new Map<string, { value: FilmDetail; expiresAt: number }>();

  const readCache = (key: string): FilmDetail | null => {
    if (cacheTtlMs <= 0) return null;
    const entry = cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  };

  const writeCache = (key: string, value: FilmDetail): void => {
    if (cacheTtlMs <= 0 || cacheMax <= 0) return;
    if (cache.has(key)) cache.delete(key);
    while (cache.size >= cacheMax) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
    cache.set(key, { value, expiresAt: now() + cacheTtlMs });
  };

  const getDetailForInstance = async (
    instanceId: string,
    tmdbIdRaw: unknown,
    mediumRaw?: unknown,
  ): Promise<FilmDetail> => {
    const tmdbId = parseTmdbId(tmdbIdRaw);
    if (tmdbId === null) {
      throw new YacaApiError({
        code: "richiesta_non_valida",
        message: "Parametro tmdbId mancante o non valido (atteso un intero positivo).",
        status: 400,
        kind: "http",
      });
    }

    const medium = parseMedium(mediumRaw);
    if (medium === null) {
      throw new YacaApiError({
        code: "richiesta_non_valida",
        message: "Parametro medium non valido (attesi: movie, series).",
        status: 400,
        kind: "http",
      });
    }

    const cacheKey = `${instanceId}:${medium}:${tmdbId}`;
    const cached = readCache(cacheKey);
    if (cached) return cached;

    const install = await yaca.getInstallInfoForInstance(instanceId);
    const userHandle = install.userId ?? install.addonUuid;
    if (!userHandle) {
      throw new YacaApiError({
        code: "user_handle_mancante",
        message:
          "Impossibile costruire l'URL della scheda su YACA: manca l'identificativo utente nel profilo.",
        status: 502,
        kind: "http",
      });
    }

    const metaUrl = buildStremioMetaUrl(install.hostUrl, userHandle, medium, tmdbId);
    const payload = asRecord(await yaca.fetchPublicJson(metaUrl));
    const detail = normalizeStremioMeta(payload.meta, tmdbId, medium, install.hostUrl);
    if (!detail) {
      throw new YacaApiError({
        code: "non_trovato",
        message: `Scheda non trovata su YACA per TMDB ${tmdbId} (${medium}).`,
        status: 404,
        kind: "http",
      });
    }

    writeCache(cacheKey, detail);
    return detail;
  };

  /**
   * Risolve una scheda partendo da un `cardId` (`tmdb:603`, `tmdb:movie:603`, `movie:603`,
   * `tv:79788`, `series:79788`, `tt0133093`). Se `mediumRaw` è omesso usa il medium
   * codificato nel `cardId` (o `"movie"` come default).
   */
  const getDetailByCardIdForInstance = async (
    instanceId: string,
    cardIdRaw: unknown,
    mediumRaw?: unknown,
  ): Promise<FilmDetail> => {
    const parsed = parseCardId(cardIdRaw);
    if (!parsed) {
      throw new YacaApiError({
        code: "richiesta_non_valida",
        message:
          "Parametro id mancante o non valido (attesi tmdb:<id>, movie:<id>, tv:<id>, series:<id> o tt<id>).",
        status: 400,
        kind: "http",
      });
    }

    const hasExplicitMedium =
      mediumRaw !== undefined &&
      mediumRaw !== null &&
      !(typeof mediumRaw === "string" && !mediumRaw.trim());
    const medium = hasExplicitMedium
      ? parseMedium(mediumRaw)
      : parsed.kind === "tmdb" && parsed.idMedium
        ? parsed.idMedium
        : "movie";
    if (medium === null) {
      throw new YacaApiError({
        code: "richiesta_non_valida",
        message: "Parametro medium non valido (attesi: movie, series).",
        status: 400,
        kind: "http",
      });
    }

    if (parsed.kind === "tmdb") {
      return getDetailForInstance(instanceId, parsed.tmdbId, medium);
    }

    const cacheKey = `${instanceId}:${medium}:id:${parsed.id}`;
    const cached = readCache(cacheKey);
    if (cached) return cached;

    const install = await yaca.getInstallInfoForInstance(instanceId);
    const userHandle = install.userId ?? install.addonUuid;
    if (!userHandle) {
      throw new YacaApiError({
        code: "user_handle_mancante",
        message:
          "Impossibile costruire l'URL della scheda su YACA: manca l'identificativo utente nel profilo.",
        status: 502,
        kind: "http",
      });
    }

    const metaUrl = buildStremioMetaUrlById(install.hostUrl, userHandle, medium, parsed.id);
    const payload = asRecord(await yaca.fetchPublicJson(metaUrl));
    const detail = normalizeStremioMeta(payload.meta, null, medium, install.hostUrl);
    if (!detail) {
      throw new YacaApiError({
        code: "non_trovato",
        message: `Scheda non trovata su YACA per ${parsed.id} (${medium}).`,
        status: 404,
        kind: "http",
      });
    }

    writeCache(cacheKey, detail);
    return detail;
  };

  const getRowWidgetForInstance = async (
    instanceId: string,
    rowIdRaw: unknown,
    profileId?: string,
  ): Promise<FilmRowWidget> => {
    const rowId = asNonEmptyString(rowIdRaw);
    if (!rowId) {
      throw new YacaApiError({
        code: "richiesta_non_valida",
        message: "Parametro rowId mancante.",
        status: 400,
        kind: "http",
      });
    }

    const rows = await yaca.getRowsForInstance(instanceId, profileId);
    if (rows.righe.length === 0) {
      throw new YacaApiError({
        code: "non_trovato",
        message: "Nessuna home compilata disponibile per questo profilo.",
        status: 404,
        kind: "http",
      });
    }

    const found = rows.righe.find((row) => row.rowId === rowId);
    if (!found) {
      throw new YacaApiError({
        code: "non_trovato",
        message: `Riga "${rowId}" non trovata tra le righe correnti.`,
        status: 404,
        kind: "http",
      });
    }

    if (found.stato === "spenta" && found.card.length === 0) {
      throw new YacaApiError({
        code: "riga_spenta",
        message: `La riga "${found.nome}" è spenta: anteprima non disponibile.`,
        status: 409,
        kind: "http",
      });
    }

    return {
      rowId: found.rowId,
      nome: found.nome,
      ordine: found.ordine,
      medium: found.medium,
      origine: found.origine,
      ...(found.stato === "spenta"
        ? {
            stato: "spenta" as const,
            ...(found.cardNota ? { nota: found.cardNota } : {}),
          }
        : {}),
      titoli: found.card.map((card) => ({
        tmdbId: extractTmdbIdFromCard(card),
        titolo: card.titolo,
        poster: card.poster,
        anno: asNonEmptyString(card.anno),
        ...(typeof card.anime === "boolean" ? { anime: card.anime } : {}),
      })),
    };
  };

  return {
    getDetailForInstance,
    getDetailByCardIdForInstance,
    getRowWidgetForInstance,
    clearCache: () => cache.clear(),
  };
}

export type FilmDetailService = ReturnType<typeof createFilmDetailService>;
