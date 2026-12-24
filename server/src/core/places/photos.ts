import type { FetchLike } from "./fetch";

/**
 * Foto dei posti (Core): prova concreta di **scraping Google Maps** senza browser, con
 * fallback silenzioso — se non si trova nulla la lista è vuota e la UI mostra il
 * segnaposto.
 *
 * Il percorso verificato (dal container sul mate, dicembre 2026) è in due chiamate:
 *
 * 1. **feature id** del posto, con due strade (ticket 249: niente Places API lato server):
 *    a. `placeId` → `GET /maps/place/?q=place_id:<placeId>` (HTML della shell Maps,
 *       nessuna foto dentro): qui si legge il feature id `0x…:0x…`;
 *    b. **query per nome (+ indirizzo)** → `GET /search?tbm=map&q=<query>&hl=en&gl=us`
 *       (~16-40 KB): nella risposta compaiono i feature id `0x…:0x…` del primo
 *       risultato (e dei successivi): è la strada che serve a widget e tappe che
 *       hanno solo nome + indirizzo.
 * 2. `GET /maps/preview/place?authuser=0&hl=en&gl=us&pb=…` → JSON protobuf-over-JSON
 *    (`)]}'` davanti) che contiene, in `[6][51][0]`, le foto del posto con URL
 *    `https://lh*.googleusercontent.com/…` scaricabili senza login.
 *
 * Gli URL trovati sono firmati per sessione/overflow: si riscrivono sulla misura che
 * serve (480×360 per le card, 1200×900 per il visore a schermo intero) e si mettono
 * in cache con TTL breve (7 giorni). La rotta `/photo` fa da proxy dei bytes così la
 * UI non ha problemi di hotlink/referrer.
 *
 * Limiti e difese:
 * - un tentativo di scraping per posto per richiesta, timeout breve (`timeoutMs`, 3 s);
 * - tetto giornaliero di tentativi (`dailyCap`) e cache (anche negativa) per non
 *   martellare Google;
 * - nessun browser/Chromium, nessun download massivo: solo le prime foto del posto;
 * - ogni errore è silenzioso verso il chiamante (lista vuota / `null`), mai dettagli interni.
 *
 * ToS Google: lo scraping è una scelta esplicita dell'utente («Provo scraping Maps»);
 * qui resta confinato, con cache breve e nessun salvataggio oltre i bytes delle foto.
 *
 * Ticket 251: gli **URL persistiti** nello store dei POI (`places`) vengono prima dello
 * scraping. Se `input.placeId` c'è e lo store ha il posto con `photos` non vuoto, la lista
 * è quella (fino a `limit`, `PlacePhoto[]`) senza rete e senza consumare il tetto
 * giornaliero; store assente, posto sconosciuto o `photos` vuoto → si raschia come prima.
 * Il proxy `/api/places/photo` continua a servire i bytes: cambia solo da dove arriva l'URL.
 */

export const PHOTOS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PHOTOS_DEFAULT_TIMEOUT_MS = 3_000;
export const PHOTOS_DEFAULT_DAILY_CAP = 100;
export const PHOTOS_DEFAULT_MAX_CACHE_ENTRIES = 200;
export const PHOTOS_DEFAULT_MAX_BYTES_ENTRIES = 240;
export const PHOTOS_DEFAULT_MAX_BYTES = 24 * 1024 * 1024;
export const PHOTOS_MAX_PER_PLACE = 10;
export const PHOTOS_DEFAULT_LIMIT = 3;
/** Misura richiesta a Google per il proxy: abbastanza per una card, leggera da scaricare. */
export const PHOTOS_SIZE_SUFFIX = "w480-h360-k-no";
/** Misura per il visore a schermo intero (`/photo?...&large=1`): verificata 200 image/jpeg. */
export const PHOTOS_LARGE_SIZE_SUFFIX = "w1200-h900-k-no";
/** Quanti feature id della ricerca `tbm=map` si provano prima di arrendersi. */
const QUERY_FEATURE_ID_ATTEMPTS = 3;

const MAPS_BASE_DEFAULT = "https://www.google.com";
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0 Safari/537.36";
/**
 * Cookie di consenso UE: senza, da IP italiano Maps risponde 302 verso
 * `consent.google.com`. È il valore pubblico "accetta tutto" per `gl=us`.
 */
const CONSENT_COOKIE = "SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg";

/** PB del dettaglio posto: chiede nome, orari, foto (vedi esperimento nel report). */
export function placeDetailsPb(featureId: string): string {
  return (
    `!1m14!1s${featureId}!3m9!1m3!1d5000!2d0!3d0!2m0` +
    `!3m2!1i1024!2i768!4f13.1!4m2!3d0!4d0!13m1!2m0` +
    `!15m47!1m8!4e2!18m5!3b0!6b0!14b1!17b1!20b1!20e2!4b1` +
    `!10m1!8e3!11m1!3e1!17b1!20m2!1e3!1e6!24b1!25b1!26b1!29b1` +
    `!30m1!2b1!36b1!43b1!52b1!55b1!56m1!1b1` +
    `!65m5!3m4!1m3!1m2!1i224!2i298!22m1!1e81!29m0` +
    `!30m6!3b1!6m1!2b1!7m1!2b1!9b1!32b1!37i771`
  );
}

export interface PlacePhotoInput {
  name?: string | null;
  /** Indirizzo (con città): si aggiunge al nome nella query di ricerca. */
  address?: string | null;
  /** Query esplicita: ha la precedenza su nome+indirizzo. */
  query?: string | null;
  lat?: number | null;
  lng?: number | null;
  placeId?: string | null;
}

export interface PlacePhoto {
  /** URL diretto della foto (Google), già ridimensionato alla misura del proxy. */
  url: string;
}

export interface PlacePhotoBytes {
  bytes: Uint8Array;
  contentType: string;
}

export interface PlacePhotoBytesOptions {
  /** Variante ad alta risoluzione per il visore fullscreen (fallback alla 480). */
  large?: boolean;
}

/** Il minimo che serve dello store dei POI: le foto persistite (ticket 244). */
export interface StoredPlacePhotos {
  photos: string[] | null;
}

/**
 * Lookup iniettabile nello store dei POI per `place_id` (`null` = posto sconosciuto).
 * In `core.ts` è `findStoredPlaceByPlaceId`; nei test un oggetto finto, niente DB.
 */
export type PlacePhotosLookup = (placeId: string) => StoredPlacePhotos | null;

export interface PlacePhotosOptions {
  fetchImpl?: FetchLike;
  now?: () => number;
  /** Store dei POI (ticket 251): i suoi URL vincono sullo scraping. Assente = solo scraping. */
  findPlace?: PlacePhotosLookup;
  /** TTL della cache foto (default 7 giorni, tetto 30). */
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
  bytesCacheMaxEntries?: number;
  bytesCacheMaxBytes?: number;
  /** Tetto tentativi di scraping al giorno (default 100). */
  dailyCap?: number;
  timeoutMs?: number;
  /** Test seam: base URL di Google Maps (default `https://www.google.com`). */
  mapsBaseUrl?: string;
}

export interface PlacePhotosStats {
  day: string;
  used: number;
  cap: number;
  cachedPlaces: number;
  cachedBytes: number;
}

export interface PlacePhotosService {
  photos(input: PlacePhotoInput, limit?: number): Promise<PlacePhoto[]>;
  photoBytes(
    input: PlacePhotoInput,
    index: number,
    options?: PlacePhotoBytesOptions,
  ): Promise<PlacePhotoBytes | null>;
  stats(): PlacePhotosStats;
}

const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function localDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * Query efficace per la ricerca `tbm=map`: `query` esplicita se c'è, altrimenti
 * `nome, indirizzo` (o solo `nome`). Normalizzata: trim, minuscole, spazi compattati.
 */
export function effectivePhotoQuery(input: PlacePhotoInput): string | null {
  const explicit = input.query?.trim();
  const raw =
    explicit && explicit.length > 0
      ? explicit
      : [input.name?.trim(), input.address?.trim()].filter(Boolean).join(", ");
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return normalized.length > 0 ? normalized : null;
}

/** Chiave stabile: `p:<placeId>` se c'è, altrimenti `q:<query normalizzata>`. */
export function photoCacheKey(input: PlacePhotoInput): string | null {
  const placeId = input.placeId?.trim();
  if (placeId) return `p:${placeId}`;
  const query = effectivePhotoQuery(input);
  return query ? `q:${query}` : null;
}

/** Gli URL `googleusercontent` sono `…/ID=w2000-h1500-k-no`: si sostituisce la coda. */
export function sizedPhotoUrl(url: string, size = PHOTOS_SIZE_SUFFIX): string {
  const base = url.split("=")[0] ?? url;
  return `${base}=${size}`;
}

function isPhotoUrl(url: string): boolean {
  if (!/^https:\/\/lh\d\.googleusercontent\.com\//.test(url)) return false;
  // Gli avatar dei recensori stanno sotto `/a/` o `/a-/`: non sono foto del posto.
  if (/\/a-?\//.test(url)) return false;
  return true;
}

/**
 * Estrae gli URL foto dal JSON di `maps/preview/place`. Percorso noto:
 * `doc[6][51][0]` è la lista foto, ogni voce ha `[6][0]` = URL. Fallback: regex sul
 * testo (solo URL `googleusercontent` non-avatar) per resistere a piccoli spostamenti.
 */
export function extractPhotoUrls(rawText: string): string[] {
  const text = rawText.replace(/^\)\]\}'\s*/, "");
  const found: string[] = [];
  try {
    const doc = JSON.parse(text) as unknown;
    const list = (doc as Array<unknown> | null)?.[6];
    const section = Array.isArray(list) ? list[51] : null;
    const entries = Array.isArray(section) ? (section as Array<unknown>)[0] : null;
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (!Array.isArray(entry)) continue;
        const media = entry[6];
        const url = Array.isArray(media) ? media[0] : null;
        if (typeof url === "string" && isPhotoUrl(url)) found.push(url);
      }
    }
  } catch {
    // il fallback regex sotto prova comunque
  }
  if (found.length === 0) {
    const unescaped = text.replace(/\\u003d/g, "=").replace(/\\u0026/g, "&");
    const re = /https:\/\/lh\d\.googleusercontent\.com\/[^"'\\\s]+/g;
    for (const match of unescaped.match(re) ?? []) {
      if (isPhotoUrl(match)) found.push(match);
    }
  }
  return [...new Set(found.map((url) => sizedPhotoUrl(url)))];
}

export function createPlacePhotosService(
  options: PlacePhotosOptions = {},
): PlacePhotosService {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const cacheTtlMs = Math.min(
    Math.max(options.cacheTtlMs ?? PHOTOS_CACHE_TTL_MS, 0),
    MAX_TTL_MS,
  );
  const cacheMaxEntries =
    options.cacheMaxEntries ?? PHOTOS_DEFAULT_MAX_CACHE_ENTRIES;
  const bytesMaxEntries =
    options.bytesCacheMaxEntries ?? PHOTOS_DEFAULT_MAX_BYTES_ENTRIES;
  const bytesMaxBytes =
    options.bytesCacheMaxBytes ?? PHOTOS_DEFAULT_MAX_BYTES;
  const dailyCap =
    options.dailyCap && options.dailyCap > 0
      ? Math.floor(options.dailyCap)
      : PHOTOS_DEFAULT_DAILY_CAP;
  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0
      ? options.timeoutMs
      : PHOTOS_DEFAULT_TIMEOUT_MS;
  const mapsBase = (options.mapsBaseUrl ?? MAPS_BASE_DEFAULT).replace(/\/+$/, "");
  const findPlace = options.findPlace;

  interface ListEntry {
    photos: PlacePhoto[];
    expiresAt: number;
  }
  interface BytesEntry {
    bytes: Uint8Array;
    contentType: string;
    expiresAt: number;
  }

  const listCache = new Map<string, ListEntry>();
  const bytesCache = new Map<string, BytesEntry>();
  /** Scrape già in corso per chiave: richieste concorrenti (es. 3 `<img>`) condividono un fetch. */
  const inflight = new Map<string, Promise<PlacePhoto[]>>();
  let bytesTotal = 0;
  let day = localDayKey(now());
  let used = 0;

  const rollDay = (): void => {
    const today = localDayKey(now());
    if (today !== day) {
      day = today;
      used = 0;
    }
  };

  const pruneLists = (current: number): void => {
    for (const [key, entry] of listCache) {
      if (entry.expiresAt <= current) listCache.delete(key);
    }
    while (listCache.size >= cacheMaxEntries) {
      const oldest = listCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      listCache.delete(oldest);
    }
  };

  const pruneBytes = (current: number): void => {
    for (const [key, entry] of bytesCache) {
      if (entry.expiresAt <= current) {
        bytesTotal -= entry.bytes.byteLength;
        bytesCache.delete(key);
      }
    }
    while (
      bytesCache.size >= bytesMaxEntries ||
      bytesTotal > bytesMaxBytes
    ) {
      if (bytesCache.size === 0) break;
      const oldest = bytesCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      const entry = bytesCache.get(oldest);
      if (entry) bytesTotal -= entry.bytes.byteLength;
      bytesCache.delete(oldest);
    }
  };

  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    "user-agent": DESKTOP_UA,
    "accept-language": "en-US,en;q=0.9",
    cookie: CONSENT_COOKIE,
    ...extra,
  });

  async function getText(url: string, extraHeaders: Record<string, string> = {}) {
    const res = await fetchImpl(url, {
      headers: headers(extraHeaders),
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      // drena il corpo per liberare la connessione senza leggerlo tutto
      try {
        await res.body?.cancel();
      } catch {
        /* niente */
      }
      return null;
    }
    return await res.text();
  }

  /** Percorso classico: `place_id` → HTML di Maps → feature id. */
  async function featureIdFromPlaceId(placeId: string): Promise<string | null> {
    const url =
      `${mapsBase}/maps/place/?q=place_id:${encodeURIComponent(placeId)}&hl=en&gl=us`;
    const html = await getText(url);
    if (!html) return null;
    const match = html.match(/0x[0-9a-f]{6,}:0x[0-9a-f]{6,}/i);
    return match ? match[0] : null;
  }

  /** Senza Places: `search?tbm=map` restituisce i feature id dei primi risultati. */
  async function featureIdsFromQuery(query: string): Promise<string[]> {
    const url = `${mapsBase}/search?tbm=map&q=${encodeURIComponent(query)}&hl=en&gl=us`;
    const text = await getText(url);
    if (!text) return [];
    const matches = text.match(/0x[0-9a-f]{6,}:0x[0-9a-f]{6,}/gi) ?? [];
    return [...new Set(matches)].slice(0, QUERY_FEATURE_ID_ATTEMPTS);
  }

  async function previewPhotos(featureId: string): Promise<string[]> {
    const url =
      `${mapsBase}/maps/preview/place?authuser=0&hl=en&gl=us&pb=` +
      encodeURIComponent(placeDetailsPb(featureId));
    const text = await getText(url, { referer: "https://www.google.com/maps/" });
    if (!text) return [];
    return extractPhotoUrls(text).slice(0, PHOTOS_MAX_PER_PLACE);
  }

  async function scrapePhotoUrls(input: PlacePhotoInput): Promise<string[]> {
    const placeId = input.placeId?.trim();
    if (placeId) {
      const featureId = await featureIdFromPlaceId(placeId);
      return featureId ? previewPhotos(featureId) : [];
    }
    const query = effectivePhotoQuery(input);
    if (!query) return [];
    const featureIds = await featureIdsFromQuery(query);
    for (const featureId of featureIds) {
      const photos = await previewPhotos(featureId);
      if (photos.length > 0) return photos;
    }
    return [];
  }

  /**
   * Le foto già persistite nello store (ticket 251): `placeId` → `photos`. Vuoto se il
   * posto non c'è, se non ha foto o se lo store non risponde: in quel caso si raschia.
   */
  function storedPhotos(input: PlacePhotoInput, clamped: number): PlacePhoto[] {
    const placeId = input.placeId?.trim();
    if (!placeId || !findPlace) return [];
    let record: StoredPlacePhotos | null = null;
    try {
      record = findPlace(placeId);
    } catch {
      record = null;
    }
    const photos = record?.photos;
    if (!Array.isArray(photos)) return [];
    const urls: string[] = [];
    for (const entry of photos) {
      if (typeof entry !== "string") continue;
      const url = entry.trim();
      if (url.length > 0) urls.push(url);
      if (urls.length >= clamped) break;
    }
    return urls.map((url) => ({ url }));
  }

  async function photos(
    input: PlacePhotoInput,
    limit = PHOTOS_DEFAULT_LIMIT,
  ): Promise<PlacePhoto[]> {
    const key = photoCacheKey(input);
    if (!key) return [];
    const clamped =
      Number.isFinite(limit) && limit > 0
        ? Math.min(Math.floor(limit), PHOTOS_MAX_PER_PLACE)
        : PHOTOS_DEFAULT_LIMIT;
    // Gli URL persistiti vincono: nessuno scraping, nessun conteggio `used`.
    const stored = storedPhotos(input, clamped);
    if (stored.length > 0) return stored;
    const current = now();
    const cached = listCache.get(key);
    if (cached) {
      if (cached.expiresAt > current) return cached.photos.slice(0, clamped);
      listCache.delete(key);
    }

    const pending = inflight.get(key);
    if (pending) return (await pending).slice(0, clamped);

    rollDay();
    if (used >= dailyCap) return [];
    used += 1;

    const task = (async (): Promise<PlacePhoto[]> => {
      let urls: string[] = [];
      try {
        urls = await scrapePhotoUrls(input);
      } catch {
        urls = [];
      }
      const photos = urls.map((url) => ({ url }));
      // Cache anche l'esito vuoto, ma più breve (1 ora), per non ritentare a raffica.
      const ttl =
        cacheTtlMs > 0
          ? photos.length > 0
            ? cacheTtlMs
            : Math.min(cacheTtlMs, 3_600_000)
          : 0;
      if (ttl > 0) {
        const doneAt = now();
        pruneLists(doneAt);
        listCache.set(key, { photos, expiresAt: doneAt + ttl });
      }
      return photos;
    })();
    inflight.set(key, task);
    try {
      return (await task).slice(0, clamped);
    } finally {
      inflight.delete(key);
    }
  }

  async function fetchImage(url: string): Promise<PlacePhotoBytes | null> {
    try {
      const res = await fetchImpl(url, {
        headers: { "user-agent": DESKTOP_UA },
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      if (!res.ok || !contentType.startsWith("image/")) {
        try {
          await res.body?.cancel();
        } catch {
          /* niente */
        }
        return null;
      }
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength === 0 || buffer.byteLength > 8_000_000) return null;
      return {
        bytes: new Uint8Array(buffer),
        contentType: contentType.split(";")[0]?.trim() || "image/jpeg",
      };
    } catch {
      return null;
    }
  }

  async function photoBytes(
    input: PlacePhotoInput,
    index: number,
    options: PlacePhotoBytesOptions = {},
  ): Promise<PlacePhotoBytes | null> {
    if (!Number.isInteger(index) || index < 0 || index >= PHOTOS_MAX_PER_PLACE) {
      return null;
    }
    const key = photoCacheKey(input);
    if (!key) return null;
    const large = options.large === true;
    const bytesKey = `${key}#${index}${large ? "#l" : ""}`;
    const current = now();
    const cached = bytesCache.get(bytesKey);
    if (cached) {
      if (cached.expiresAt > current) {
        return { bytes: cached.bytes, contentType: cached.contentType };
      }
      bytesTotal -= cached.bytes.byteLength;
      bytesCache.delete(bytesKey);
    }

    const list = await photos(input, PHOTOS_MAX_PER_PLACE);
    const photo = list[index];
    if (!photo) return null;
    // Variante large: se Google non la serve, si ripiega sulla misura della card. La coda
    // `=w…` si riscrive solo sugli URL `googleusercontent` (quelli raschiati): un URL
    // persistito di un'altra forma si scarica com'è.
    const largeUrl = isPhotoUrl(photo.url)
      ? sizedPhotoUrl(photo.url, PHOTOS_LARGE_SIZE_SUFFIX)
      : photo.url;
    const found = large
      ? ((await fetchImage(largeUrl)) ?? (await fetchImage(photo.url)))
      : await fetchImage(photo.url);
    if (!found) return null;
    const ttl = cacheTtlMs > 0 ? cacheTtlMs : 0;
    if (ttl > 0) {
      pruneBytes(current);
      if (
        bytesCache.size < bytesMaxEntries &&
        found.bytes.byteLength <= bytesMaxBytes
      ) {
        bytesCache.set(bytesKey, {
          bytes: found.bytes,
          contentType: found.contentType,
          expiresAt: current + ttl,
        });
        bytesTotal += found.bytes.byteLength;
      }
    }
    return found;
  }

  return {
    photos,
    photoBytes,
    stats(): PlacePhotosStats {
      rollDay();
      const current = now();
      pruneLists(current);
      pruneBytes(current);
      return {
        day,
        used,
        cap: dailyCap,
        cachedPlaces: listCache.size,
        cachedBytes: bytesCache.size,
      };
    },
  };
}
