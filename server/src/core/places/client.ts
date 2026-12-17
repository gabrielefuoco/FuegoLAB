import { DEFAULT_GEO_DAILY_CAP } from "./env";
import { placeLink, textSearchLink, type MapPoint } from "./links";

/**
 * Servizio Places del Core (ticket 213): ricerca POI e geocoding con la **Places API (New)**
 * e la **Maps Demo Key** (nessuna carta di credito, 100 richieste/giorno per API).
 *
 * Tre scelte che valgono più del resto:
 *
 * 1. **La maschera dei campi sta in un posto solo** (`PLACES_FIELD_MASK`): niente `rating`,
 *    `userRatingCount` né foto — sono UGC, la Demo Key li esclude, e chiederli farebbe
 *    fallire la chiamata con uno SKU non concesso. Se un giorno serviranno, si cambia qui.
 * 2. **La chiave non si vede mai**: viaggia solo nell'header `X-Goog-Api-Key`, non finisce
 *    nell'URL, nei messaggi d'errore (che la redigono) né in qualunque log (qui non se ne
 *    scrivono).
 * 3. **Freno locale prima della rete**: un contatore giornaliero `GEO_DAILY_CAP` (default
 *    100) risponde con `DAILY_CAP_REACHED` **senza chiamare Google**, così la quota della
 *    Demo Key non si consuma per un giro di tool impazzito.
 *
 * ToS Google: il `place_id` si può tenere per sempre, coordinate e indirizzi in cache al
 * massimo **30 giorni** → la cache in memoria ha TTL ≤ 30 giorni (`MAX_CACHE_TTL_MS`), è
 * per-processo (si svuota al riavvio) e non espone nulla a mappe non Google.
 */

export const PLACES_API_BASE_URL = "https://places.googleapis.com/v1";

/**
 * Maschera unica per `searchText` e `searchNearby`: nome, indirizzo, coordinate, tipo
 * primario, orari, `id` (place_id), link Google Maps. **Niente voti né foto (UGC).**
 */
export const PLACES_FIELD_MASK = [
  "places.displayName",
  "places.formattedAddress",
  "places.location",
  "places.primaryType",
  "places.regularOpeningHours",
  "places.id",
  "places.googleMapsUri",
].join(",");

/** Tetto dell'API: `pageSize` (searchText) / `maxResultCount` (searchNearby) accettano 1..20. */
export const MAX_RESULT_COUNT = 20;

/** ToS Google: coordinate/indirizzi in cache al massimo 30 giorni. */
export const MAX_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CACHE_MAX_ENTRIES = 200;

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type PlacesErrorCode =
  | "MISSING_API_KEY"
  | "DAILY_CAP_REACHED"
  | "INVALID_REQUEST"
  | "HTTP_ERROR"
  | "INVALID_RESPONSE"
  | "NETWORK_ERROR";

/**
 * Errore tipizzato e leggibile del servizio Places. Il messaggio è già sicuro: la chiave
 * non compare mai (viene redatta), quindi si può mostrare in chat o in un report.
 */
export class PlacesError extends Error {
  readonly code: PlacesErrorCode;
  readonly status?: number;

  constructor(code: PlacesErrorCode, message: string, status?: number) {
    super(message);
    this.name = "PlacesError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/** Un posto trovato: solo i campi della maschera, più il link pronto per Google Maps. */
export interface Place {
  /** `place_id` Google: si può conservare per sempre. */
  placeId: string;
  name: string | null;
  address: string | null;
  /** Coordinate (col `placeId` dentro: è un `MapPoint`, pronto per i link). */
  location: MapPoint | null;
  primaryType: string | null;
  /** Orari di apertura per giorno (`weekdayDescriptions`), `null` se Google non li dà. */
  openingHours: string[] | null;
  /** Il link restituito da Google (`googleMapsUri`), se presente. */
  googleMapsUri: string | null;
  /** Link nostro alla tappa: `…/maps/search/?api=1&query=<lat>,<lng>&query_place_id=<id>`. */
  mapsUrl: string;
}

export interface CircleArea {
  lat: number;
  lng: number;
  radiusMeters: number;
}

export interface ViewportArea {
  low: { lat: number; lng: number };
  high: { lat: number; lng: number };
}

export interface SearchTextParams {
  /** Testo libero: «ristoranti a Tropea», un nome di locale, un indirizzo. */
  query: string;
  /** Troncato in 1..20 (default API: 20). Viaggia come `pageSize`. */
  maxResults?: number;
  languageCode?: string;
  regionCode?: string;
  /** Solo posti aperti adesso (filtro lato Google). */
  openNow?: boolean;
  /** Un solo tipo ammesso dall'API (`includedType`, es. `restaurant`). */
  includedType?: string;
  /** Zona preferita: non esclude i risultati fuori. */
  locationBias?: { circle?: CircleArea; rectangle?: ViewportArea };
  /** Zona obbligatoria (solo rettangolo). Non si combina con `locationBias`. */
  locationRestriction?: { rectangle: ViewportArea };
}

export interface SearchNearbyParams {
  /** Centro della ricerca. */
  center: { lat: number; lng: number };
  /** Raggio in metri (1..50000). */
  radiusMeters: number;
  /** Tipi inclusi (`includedTypes`, es. `["restaurant"]`). */
  includedTypes?: readonly string[];
  maxResults?: number;
  languageCode?: string;
  regionCode?: string;
}

export interface PlacesQuota {
  /** Giorno locale del contatore, `YYYY-MM-DD`. */
  day: string;
  used: number;
  cap: number;
  remaining: number;
}

export interface PlacesClientOptions {
  /** Maps Demo Key (`env.places.apiKey`). Vuota = errore `MISSING_API_KEY` al primo uso. */
  apiKey: string;
  /** Tetto giornaliero (`env.places.dailyCap`). Default 100. */
  dailyCap?: number;
  /** `fetch` iniettabile: nei test è finto, niente rete. */
  fetchImpl?: FetchLike;
  /** Orologio iniettabile (ms epoch): quota giornaliera, cache e TTL. */
  now?: () => number;
  /** TTL della cache; troncato a `MAX_CACHE_TTL_MS` (30 giorni, ToS Google). */
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
  timeoutMs?: number;
  /** Test seam: base URL dell'API (default `https://places.googleapis.com/v1`). */
  baseUrl?: string;
}

export interface PlacesClient {
  searchText(params: SearchTextParams): Promise<Place[]>;
  searchNearby(params: SearchNearbyParams): Promise<Place[]>;
  /** Stato del freno giornaliero, per il messaggio «limite raggiunto» e per la UI. */
  quota(): PlacesQuota;
}

function localDayKey(ms: number): string {
  const date = new Date(ms);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Taglia il testo e cancella ogni traccia della chiave (grezza o URL-encoded). */
function redact(text: string, secret: string): string {
  let out = text;
  const key = secret.trim();
  if (key) {
    out = out.split(key).join("***");
    const encoded = encodeURIComponent(key);
    if (encoded !== key) out = out.split(encoded).join("***");
  }
  out = out.replace(/\s+/g, " ").trim();
  return out.length > 300 ? `${out.slice(0, 299)}…` : out;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function clampMaxResults(raw: number | undefined): number {
  if (raw === undefined) return MAX_RESULT_COUNT;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new PlacesError(
      "INVALID_REQUEST",
      `Places: maxResults non valido (${String(raw)})`,
    );
  }
  const rounded = Math.floor(raw);
  if (rounded < 1) return 1;
  if (rounded > MAX_RESULT_COUNT) return MAX_RESULT_COUNT;
  return rounded;
}

function assertLatLng(lat: number, lng: number, label: string): void {
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    throw new PlacesError("INVALID_REQUEST", `Places: ${label} non valide`);
  }
}

function assertRadius(radiusMeters: number): void {
  if (
    typeof radiusMeters !== "number" ||
    !Number.isFinite(radiusMeters) ||
    radiusMeters <= 0 ||
    radiusMeters > 50_000
  ) {
    throw new PlacesError(
      "INVALID_REQUEST",
      "Places: radiusMeters deve essere fra 1 e 50000",
    );
  }
}

function googleCircle(area: CircleArea, label: string): Record<string, unknown> {
  assertLatLng(area.lat, area.lng, `${label}: centro`);
  assertRadius(area.radiusMeters);
  return {
    center: { latitude: area.lat, longitude: area.lng },
    radius: area.radiusMeters,
  };
}

function googleViewport(area: ViewportArea, label: string): Record<string, unknown> {
  assertLatLng(area.low.lat, area.low.lng, `${label}: angolo basso`);
  assertLatLng(area.high.lat, area.high.lng, `${label}: angolo alto`);
  if (area.low.lat > area.high.lat || area.low.lng > area.high.lng) {
    throw new PlacesError(
      "INVALID_REQUEST",
      `Places: ${label} rovesciato (low deve stare a sud-ovest di high)`,
    );
  }
  return {
    low: { latitude: area.low.lat, longitude: area.low.lng },
    high: { latitude: area.high.lat, longitude: area.high.lng },
  };
}

/**
 * Corpo JSON di `places:searchText` (senza la maschera, che va nell'header).
 *
 * `pageSize` e non `maxResultCount`: nella Text Search (New) il secondo è deprecato e
 * viene ignorato quando c'è il primo. In `searchNearby`, invece, il campo documentato è
 * ancora `maxResultCount` (lì `pageSize` non esiste).
 */
export function buildSearchTextBody(
  params: SearchTextParams,
): Record<string, unknown> {
  const query = params.query?.trim();
  if (!query) {
    throw new PlacesError("INVALID_REQUEST", "Places: query di ricerca vuota");
  }
  const body: Record<string, unknown> = {
    textQuery: query,
    pageSize: clampMaxResults(params.maxResults),
  };
  if (params.languageCode) body.languageCode = params.languageCode;
  if (params.regionCode) body.regionCode = params.regionCode;
  if (params.openNow === true) body.openNow = true;
  if (params.includedType) body.includedType = params.includedType;
  if (params.locationBias && params.locationRestriction) {
    throw new PlacesError(
      "INVALID_REQUEST",
      "Places: locationBias e locationRestriction non si possono passare insieme",
    );
  }
  if (params.locationBias) {
    const { circle, rectangle } = params.locationBias;
    if (circle && rectangle) {
      throw new PlacesError(
        "INVALID_REQUEST",
        "Places: locationBias vuole un cerchio o un rettangolo, non entrambi",
      );
    }
    if (circle) body.locationBias = { circle: googleCircle(circle, "cerchio") };
    if (rectangle) {
      body.locationBias = { rectangle: googleViewport(rectangle, "rettangolo") };
    }
  }
  if (params.locationRestriction) {
    body.locationRestriction = {
      rectangle: googleViewport(
        params.locationRestriction.rectangle,
        "locationRestriction",
      ),
    };
  }
  return body;
}

/** Corpo JSON di `places:searchNearby`. L'API (New) non ha `openNow` qui. */
export function buildSearchNearbyBody(
  params: SearchNearbyParams,
): Record<string, unknown> {
  assertLatLng(params.center.lat, params.center.lng, "centro");
  assertRadius(params.radiusMeters);
  const body: Record<string, unknown> = {
    maxResultCount: clampMaxResults(params.maxResults),
    locationRestriction: {
      circle: {
        center: {
          latitude: params.center.lat,
          longitude: params.center.lng,
        },
        radius: params.radiusMeters,
      },
    },
  };
  const types = (params.includedTypes ?? [])
    .map((type) => type.trim())
    .filter(Boolean);
  if (types.length > 0) body.includedTypes = types;
  if (params.languageCode) body.languageCode = params.languageCode;
  if (params.regionCode) body.regionCode = params.regionCode;
  return body;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseLocation(value: unknown): MapPoint | null {
  const record = asRecord(value);
  if (!record) return null;
  const lat = record.latitude;
  const lng = record.longitude;
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function parseOpeningHours(value: unknown): string[] | null {
  const record = asRecord(value);
  if (!record) return null;
  const descriptions = record.weekdayDescriptions;
  if (!Array.isArray(descriptions)) return null;
  const lines = descriptions
    .filter((line): line is string => typeof line === "string")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : null;
}

/** Un risultato grezzo → `Place`. `rating`/`userRatingCount`/foto non vengono nemmeno letti. */
function parsePlace(raw: unknown, index: number): Place {
  const record = asRecord(raw);
  if (!record) {
    throw new PlacesError(
      "INVALID_RESPONSE",
      `Places: risultato #${index + 1} non è un oggetto`,
    );
  }
  const placeId = asText(record.id);
  if (!placeId) {
    throw new PlacesError(
      "INVALID_RESPONSE",
      `Places: risultato #${index + 1} senza place_id`,
    );
  }
  const displayName = asRecord(record.displayName);
  const name = asText(displayName?.text);
  const address = asText(record.formattedAddress);
  const location = parseLocation(record.location);
  const primaryType = asText(record.primaryType);
  const openingHours = parseOpeningHours(record.regularOpeningHours);
  const googleMapsUri = asText(record.googleMapsUri);

  const fallbackQuery = [name, address].filter(Boolean).join(", ") || placeId;
  const mapsUrl = location
    ? placeLink({ lat: location.lat, lng: location.lng, placeId })
    : (googleMapsUri ?? textSearchLink(fallbackQuery, placeId));

  return {
    placeId,
    name,
    address,
    location: location ? { ...location, placeId } : null,
    primaryType,
    openingHours,
    googleMapsUri,
    mapsUrl,
  };
}

/** Copia difensiva: chi riceve un risultato non può mutare la cache. */
function clonePlace(place: Place): Place {
  return {
    ...place,
    location: place.location ? { ...place.location } : null,
    openingHours: place.openingHours ? [...place.openingHours] : null,
  };
}

interface CacheEntry {
  value: Place[];
  expiresAt: number;
}

export function createPlacesClient(options: PlacesClientOptions): PlacesClient {
  const apiKey = options.apiKey?.trim() ?? "";
  const dailyCap =
    options.dailyCap !== undefined && options.dailyCap > 0
      ? Math.floor(options.dailyCap)
      : DEFAULT_GEO_DAILY_CAP;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const cacheTtlMs = Math.min(
    Math.max(options.cacheTtlMs ?? MAX_CACHE_TTL_MS, 0),
    MAX_CACHE_TTL_MS,
  );
  const cacheMaxEntries = options.cacheMaxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const baseUrl = (options.baseUrl ?? PLACES_API_BASE_URL).replace(/\/+$/, "");

  const cache = new Map<string, CacheEntry>();
  let quotaDay = localDayKey(now());
  let quotaUsed = 0;

  const quota = (): PlacesQuota => {
    const today = localDayKey(now());
    if (today !== quotaDay) {
      quotaDay = today;
      quotaUsed = 0;
    }
    return {
      day: quotaDay,
      used: quotaUsed,
      cap: dailyCap,
      remaining: Math.max(0, dailyCap - quotaUsed),
    };
  };

  const pruneCache = (currentTime: number): void => {
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= currentTime) cache.delete(key);
    }
    while (cache.size >= cacheMaxEntries) {
      const oldest = cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  async function send(
    method: "searchText" | "searchNearby",
    body: Record<string, unknown>,
  ): Promise<unknown> {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
    const url = `${baseUrl}/places:${method}`;

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": PLACES_FIELD_MASK,
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      controller.abort();
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new PlacesError(
          "NETWORK_ERROR",
          `Places: nessuna risposta da Google entro ${timeoutMs} ms`,
        );
      }
      throw new PlacesError(
        "NETWORK_ERROR",
        `Places: errore di rete (${redact(errorMessage(err), apiKey)})`,
      );
    }

    let text: string;
    try {
      text = await response.text();
    } catch (err) {
      controller.abort();
      throw new PlacesError(
        "NETWORK_ERROR",
        `Places: risposta interrotta (${redact(errorMessage(err), apiKey)})`,
      );
    }

    if (!response.ok) {
      let detail = "";
      try {
        const parsed = asRecord(JSON.parse(text));
        const error = asRecord(parsed?.error);
        detail = asText(error?.message) ?? "";
      } catch {
        detail = asText(text) ?? "";
      }
      const suffix = detail ? `: ${redact(detail, apiKey)}` : "";
      throw new PlacesError(
        "HTTP_ERROR",
        `Places: Google ha risposto ${response.status}${suffix}`,
        response.status,
      );
    }

    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new PlacesError(
        "INVALID_RESPONSE",
        `Places: risposta non JSON (HTTP ${response.status})`,
      );
    }
  }

  function parseResults(payload: unknown): Place[] {
    const record = asRecord(payload);
    if (!record) {
      throw new PlacesError("INVALID_RESPONSE", "Places: risposta malformata");
    }
    const rawPlaces = record.places;
    if (rawPlaces === undefined) return [];
    if (!Array.isArray(rawPlaces)) {
      throw new PlacesError(
        "INVALID_RESPONSE",
        'Places: risposta malformata (campo "places" non è una lista)',
      );
    }
    return rawPlaces.map((entry, index) => parsePlace(entry, index));
  }

  async function run(
    method: "searchText" | "searchNearby",
    body: Record<string, unknown>,
  ): Promise<Place[]> {
    if (!apiKey) {
      throw new PlacesError(
        "MISSING_API_KEY",
        "Places: chiave Google Maps mancante — imposta GOOGLE_MAPS_API_KEY nel .env (Maps Demo Key)",
      );
    }

    const cacheKey = `${method}:${JSON.stringify(body)}`;
    const currentTime = now();
    const cached = cache.get(cacheKey);
    if (cached) {
      if (cached.expiresAt > currentTime) {
        return cached.value.map(clonePlace);
      }
      cache.delete(cacheKey);
    }

    const state = quota();
    if (state.used >= state.cap) {
      throw new PlacesError(
        "DAILY_CAP_REACHED",
        `Places: limite giornaliero raggiunto (${state.used}/${state.cap} richieste il ${state.day}) — ` +
          `nessuna chiamata a Google; il contatore si azzera domani (GEO_DAILY_CAP)`,
      );
    }
    quotaUsed += 1;

    const payload = await send(method, body);
    const places = parseResults(payload);

    if (cacheTtlMs > 0) {
      pruneCache(currentTime);
      cache.set(cacheKey, {
        value: places.map(clonePlace),
        expiresAt: currentTime + cacheTtlMs,
      });
    }
    return places.map(clonePlace);
  }

  return {
    // `async` di proposito: anche gli errori di validazione sono promesse rifiutate, non
    // eccezioni sincrone (chi chiama usa un solo `.catch`).
    async searchText(params: SearchTextParams): Promise<Place[]> {
      return run("searchText", buildSearchTextBody(params));
    },
    async searchNearby(params: SearchNearbyParams): Promise<Place[]> {
      return run("searchNearby", buildSearchNearbyBody(params));
    },
    quota,
  };
}

/** Scorciatoia per chi ha già `env.places`: chiave + tetto, con override per i test. */
export function createPlacesClientFromEnv(
  places: { apiKey: string; dailyCap: number },
  overrides: Omit<PlacesClientOptions, "apiKey" | "dailyCap"> = {},
): PlacesClient {
  return createPlacesClient({
    apiKey: places.apiKey,
    dailyCap: places.dailyCap,
    ...overrides,
  });
}
