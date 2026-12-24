/**
 * Geocodifica **Nominatim keyless** del Core (ticket 245): niente chiave, niente
 * `places.googleapis.com`, un solo endpoint pubblico OSM.
 *
 * Le tre cose che fanno la differenza (test del 24 dic: Grecia 11/20 → 20/20):
 *
 * 1. **Query normalizzata** (`normalizeNominatimQuery`): dalla stringa di agy si tiene la
 *    prima parte (via + civico), si butta via il quartiere (Kolonaki, Trastevere…), negli
 *    incroci (`A & B`, `A / B`, `A e B`) resta la **prima** via, e si aggiunge `, <città>`
 *    in lingua originale (`Αθήνα`, non `Athens`): Nominatim non traslittera.
 * 2. **Rate-limit 1 req/s globale**: una coda serializzata (una richiesta per volta, almeno
 *    un secondo fra due partenze) condivisa da chiunque usi `defaultNominatimClient` /
 *    `geocodeAddress`. È il vincolo di usage policy di Nominatim, non un'ottimizzazione.
 * 3. **Mai rumore in errore**: 0 risultati, 4xx, 5xx, timeout o rete giù danno `null` — una
 *    tappa senza coordinate è già tollerata a valle. Su 5xx/timeout si ritenta una volta
 *    (2 tentativi in tutto) con backoff.
 *
 * `User-Agent` identificativo obbligatorio (usage policy). Cache: 30 giorni per i
 * positivi, 1 ora per i negativi (`cache.ts`), iniettabile per i test; davanti c'è sempre
 * la stessa interfaccia minima, quindi il passaggio a Redis non tocca questo file.
 */

import {
  GEOCODE_TTL_MS,
  NEGATIVE_TTL_MS,
  createTtlCache,
  type TtlCache,
} from "./cache";

export const NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search";

/** Usage policy Nominatim: `User-Agent` (o Referer) che identifichi l'applicazione. */
export const NOMINATIM_USER_AGENT =
  "FuegoLAB/0.1 (self-hosted multi-agent platform; places geocoding)";

/** Timeout di una singola richiesta. */
export const NOMINATIM_TIMEOUT_MS = 8_000;

/** Spaziatura minima fra due partenze: 1 req/s globale. */
export const NOMINATIM_MIN_INTERVAL_MS = 1_000;

/** Tentativi per richiesta: il primo più un ritentativo su 5xx/timeout. */
export const NOMINATIM_MAX_ATTEMPTS = 2;

/** Backoff prima del ritentativo. */
export const NOMINATIM_RETRY_BACKOFF_MS = 1_000;

/** `accept-language` quando il chiamante non lo dice (app italiana). */
const DEFAULT_ACCEPT_LANGUAGE = "it,en";

export type NominatimFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/** I campi di `address` che Nominatim restituisce con `addressdetails=1`. */
export type NominatimAddressParts = Record<string, string>;

/** Un risultato di geocodifica: quanto basta a riempire un POI e le coordinate. */
export interface NominatimPlace {
  lat: number;
  lon: number;
  displayName: string;
  /** Identificativo OSM nella forma dello store (`N…`/`W…`/`R…`), `null` se manca. */
  osmId: string | null;
  addressParts: NominatimAddressParts;
}

export interface NominatimQueryInput {
  /** Indirizzo come lo dà l'agente (via + civico, eventuale quartiere, città). */
  address: string;
  /** Città in lingua originale (`Αθήνα`, `Roma`). */
  city?: string;
}

export interface NominatimGeocodeInput extends NominatimQueryInput {
  /** ISO 3166-1 alpha-2 (`gr`, `it`): diventa `countrycodes=`. */
  countryCode?: string;
  /** Lingua per `accept-language` (`el`, `it`, `en`). Default `it,en`. */
  language?: string;
}

export interface NominatimClient {
  geocode(input: NominatimGeocodeInput): Promise<NominatimPlace | null>;
}

export interface NominatimClientOptions {
  fetchImpl?: NominatimFetch;
  /** Orologio iniettabile (ms epoch). Default `Date.now`. */
  now?: () => number;
  /** Attesa iniettabile: nei test avanza un clock finto, nessuno sleep reale. */
  sleep?: (ms: number) => Promise<void>;
  /** Spaziatura minima fra due richieste. Default 1000 ms (1 req/s). */
  minIntervalMs?: number;
  /** Timeout della singola richiesta. Default 8000 ms. */
  timeoutMs?: number;
  /** Cache iniettabile (positivi 30 g, negativi 1 h). Default: una per client. */
  cache?: TtlCache;
  userAgent?: string;
}

/**
 * Incrocio fra due vie: `A & B`, `A / B`, `A e B`. `[eE]` da solo (senza spazi attorno)
 * non è un incrocio: `Corso Vittorio Emanuele II` resta intero.
 */
const INTERSECTION_RE = /\s*(?:&|\/)\s*|\s+[eE]\s+/;

const OSM_TYPE_PREFIX: Record<string, string> = {
  node: "N",
  way: "W",
  relation: "R",
};

/**
 * Query per Nominatim, pura: prima parte prima della virgola (via + civico), via il
 * quartiere, prima via negli incroci, `, <città>` in lingua originale. Stringa vuota se
 * non resta niente (allora `geocode` risponde `null` senza toccare la rete).
 */
export function normalizeNominatimQuery(input: NominatimQueryInput): string {
  const raw = typeof input.address === "string" ? input.address : "";
  const firstPart = raw.split(",")[0] ?? "";
  const collapsed = firstPart.replace(/\s+/gu, " ").trim();
  const match = INTERSECTION_RE.exec(collapsed);
  const beforeIntersection = match ? collapsed.slice(0, match.index) : collapsed;
  const street = (beforeIntersection || collapsed).replace(/[\s,;]+$/u, "").trim();
  if (!street) return "";

  const city = typeof input.city === "string" ? input.city.replace(/\s+/gu, " ").trim() : "";
  return city ? `${street}, ${city}` : street;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** `jsonv2` + `addressdetails=1` → il nostro risultato, oppure `null` se non è usabile. */
function parseNominatimResult(raw: unknown): NominatimPlace | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const first: unknown = raw[0];
  if (typeof first !== "object" || first === null) return null;
  const entry = first as Record<string, unknown>;

  const lat = toNumber(entry.lat);
  const lon = toNumber(entry.lon);
  if (lat === null || lon === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  const osmType = typeof entry.osm_type === "string" ? entry.osm_type : null;
  const prefix = osmType ? OSM_TYPE_PREFIX[osmType] : undefined;
  const rawOsmId = entry.osm_id;
  const osmId =
    prefix && (typeof rawOsmId === "string" || typeof rawOsmId === "number")
      ? `${prefix}${String(rawOsmId)}`
      : null;

  const addressParts: NominatimAddressParts = {};
  if (typeof entry.address === "object" && entry.address !== null) {
    for (const [key, value] of Object.entries(entry.address as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) addressParts[key] = value;
    }
  }

  return {
    lat,
    lon,
    displayName: typeof entry.display_name === "string" ? entry.display_name : "",
    osmId,
    addressParts,
  };
}

/**
 * Coda serializzata: una richiesta per volta, e almeno `minIntervalMs` fra due partenze.
 * Il clock è iniettabile così i test non aspettano davvero.
 */
function createSerialQueue(options: {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  minIntervalMs: number;
}): <T>(task: () => Promise<T>) => Promise<T> {
  const { now, sleep, minIntervalMs } = options;
  let lastStartAt: number | null = null;
  let tail: Promise<unknown> = Promise.resolve();

  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(async () => {
      if (lastStartAt !== null) {
        const wait = minIntervalMs - (now() - lastStartAt);
        if (wait > 0) await sleep(wait);
      }
      lastStartAt = now();
      return await task();
    });
    // La coda non si rompe se un task fallisce: il prossimo parte comunque.
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

/** `fetch` con timeout: dopo `timeoutMs` la richiesta viene abortita e la promise rifiuta. */
async function fetchWithTimeout(
  fetchImpl: NominatimFetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`nominatim: timeout dopo ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    const request = fetchImpl(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    // Una richiesta che rifiuta dopo l'abort non deve diventare un'unhandled rejection.
    request.catch(() => undefined);
    return await Promise.race([request, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function sleepReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Cache key: tutto ciò che cambia la risposta, niente di più. */
function geocodeCacheKey(
  query: string,
  countryCode: string | null,
  language: string,
): string {
  return `geocode:${query}|${countryCode ?? ""}|${language}`;
}

export function createNominatimClient(
  options: NominatimClientOptions = {},
): NominatimClient {
  const fetchImpl: NominatimFetch =
    options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? sleepReal;
  const timeoutMs = options.timeoutMs ?? NOMINATIM_TIMEOUT_MS;
  const userAgent = options.userAgent ?? NOMINATIM_USER_AGENT;
  const cache = options.cache ?? createTtlCache({ now });
  const enqueue = createSerialQueue({
    now,
    sleep,
    minIntervalMs: options.minIntervalMs ?? NOMINATIM_MIN_INTERVAL_MS,
  });

  const buildUrl = (
    query: string,
    countryCode: string | null,
  ): string => {
    const url = new URL(NOMINATIM_SEARCH_URL);
    url.searchParams.set("q", query);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");
    url.searchParams.set("addressdetails", "1");
    if (countryCode) url.searchParams.set("countrycodes", countryCode);
    return url.toString();
  };

  return {
    async geocode(input: NominatimGeocodeInput): Promise<NominatimPlace | null> {
      const query = normalizeNominatimQuery(input);
      if (!query) return null;

      const countryCode = input.countryCode?.trim().toLowerCase() || null;
      const language = input.language?.trim() || DEFAULT_ACCEPT_LANGUAGE;
      const key = geocodeCacheKey(query, countryCode, language);

      const cached = cache.get<NominatimPlace | null>(key);
      // `undefined` = miss; `null` = negativo in cache (nessun risultato, un'ora).
      if (cached !== undefined) return cached;

      const url = buildUrl(query, countryCode);
      const headers: Record<string, string> = {
        "user-agent": userAgent,
        "accept-language": language,
        accept: "application/json",
      };

      for (let attempt = 1; attempt <= NOMINATIM_MAX_ATTEMPTS; attempt += 1) {
        let retryable = false;
        try {
          const place = await enqueue(async () => {
            const response = await fetchWithTimeout(fetchImpl, url, headers, timeoutMs);
            if (!response.ok) {
              // 5xx si ritenta, 4xx no (è la richiesta a essere sbagliata).
              retryable = response.status >= 500;
              return null;
            }
            const body: unknown = await response.json().catch(() => null);
            return { value: parseNominatimResult(body) };
          }).then((outcome) => (outcome ? outcome.value : null));

          if (place) {
            cache.set(key, place, GEOCODE_TTL_MS);
            return place;
          }
          if (!retryable) break;
        } catch {
          // Timeout o rete giù: si ritenta una volta, poi si dice "non trovato".
          retryable = true;
        }
        if (attempt < NOMINATIM_MAX_ATTEMPTS) {
          await sleep(NOMINATIM_RETRY_BACKOFF_MS);
        }
      }

      cache.set(key, null, NEGATIVE_TTL_MS);
      return null;
    },
  };
}

/**
 * Istanza **condivisa** del server: chiunque geocodifichi passa da qui, così il rate-limit
 * di 1 req/s è davvero globale (fra tenant e fra moduli — Viaggi, tool, domani altro).
 */
export const defaultNominatimClient: NominatimClient = createNominatimClient();

/** Scorciatoia sull'istanza condivisa (stesso rate-limit globale, stessa cache). */
export function geocodeAddress(
  input: NominatimGeocodeInput,
): Promise<NominatimPlace | null> {
  return defaultNominatimClient.geocode(input);
}
