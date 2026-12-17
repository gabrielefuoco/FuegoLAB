/**
 * Le due letture **senza chiave** del Pianificatore (ticket 178): il meteo (open-meteo) e
 * gli estratti enciclopedici (Wikipedia in italiano). Portate da Viaggetto
 * (`weatherService.ts`, `wikipediaService.ts`) con tre differenze:
 *
 * - niente `console.error` silenzioso: l'errore risale al tool, che lo dice all'agente;
 * - il `fetch` è iniettabile (nei test è finto: nessuna rete);
 * - la risposta è già normalizzata e **con un tetto** (giorni di meteo, caratteri
 *   dell'estratto): un tool che allaga il contesto costa più di un tool che manca.
 */

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
const WIKIPEDIA_API_URL = "https://it.wikipedia.org/w/api.php";

const DEFAULT_TIMEOUT_MS = 8_000;
/** Giorni massimi di previsione restituiti (open-meteo ne dà fino a 16). */
export const MAX_FORECAST_DAYS = 7;
/** Caratteri massimi dell'estratto Wikipedia: il resto non serve a decidere una tappa. */
export const MAX_WIKIPEDIA_CHARS = 1500;

export class LookupError extends Error {
  readonly code: "INVALID_REQUEST" | "HTTP_ERROR" | "INVALID_RESPONSE" | "NETWORK_ERROR";

  constructor(code: LookupError["code"], message: string) {
    super(message);
    this.name = "LookupError";
    this.code = code;
  }
}

/** Un giorno di previsione, già in unità leggibili. */
export interface WeatherDay {
  /** `YYYY-MM-DD`. */
  date: string;
  weatherCode: number | null;
  maxC: number | null;
  minC: number | null;
  /** Probabilità di precipitazione massima nella giornata (%), se open-meteo la dà. */
  precipitationChance: number | null;
}

export interface WeatherForecast {
  lat: number;
  lng: number;
  days: WeatherDay[];
}

export interface FetchWeatherParams {
  lat: number;
  lng: number;
  /** 1..7 (default 7). */
  days?: number;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export interface WikipediaExtract {
  /** Titolo della voce trovata (`null` se Wikipedia non ha la voce). */
  title: string | null;
  extract: string | null;
  /** `true` se l'estratto è stato tagliato a `MAX_WIKIPEDIA_CHARS`. */
  truncated: boolean;
  url: string | null;
}

export interface FetchWikipediaParams {
  query: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

function assertLatLng(lat: number, lng: number): void {
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    throw new LookupError("INVALID_REQUEST", "Coordinate non valide (lat -90..90, lng -180..180)");
  }
}

async function fetchJson(url: string, params: {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  headers?: Record<string, string>;
  what: string;
}): Promise<unknown> {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, { signal, headers: params.headers });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new LookupError(
        "NETWORK_ERROR",
        `${params.what}: nessuna risposta entro ${timeoutMs} ms`,
      );
    }
    throw new LookupError(
      "NETWORK_ERROR",
      `${params.what}: errore di rete (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  if (!response.ok) {
    throw new LookupError(
      "HTTP_ERROR",
      `${params.what}: risposta HTTP ${response.status}`,
    );
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    throw new LookupError("INVALID_RESPONSE", `${params.what}: risposta non JSON`);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function arrayAt(value: unknown, index: number): unknown {
  return Array.isArray(value) ? value[index] : undefined;
}

/** Previsioni giornaliere da open-meteo (nessuna chiave). */
export async function fetchWeatherForecast(
  params: FetchWeatherParams,
): Promise<WeatherForecast> {
  assertLatLng(params.lat, params.lng);
  const requested = params.days ?? MAX_FORECAST_DAYS;
  const days = Math.min(
    MAX_FORECAST_DAYS,
    Math.max(1, Math.round(Number.isFinite(requested) ? requested : MAX_FORECAST_DAYS)),
  );

  const url =
    `${OPEN_METEO_URL}?latitude=${params.lat}&longitude=${params.lng}` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&forecast_days=${days}&timezone=auto`;

  const payload = asRecord(
    await fetchJson(url, { fetchImpl: params.fetchImpl, timeoutMs: params.timeoutMs, what: "open-meteo" }),
  );
  const daily = asRecord(payload?.daily);
  if (!daily) {
    throw new LookupError("INVALID_RESPONSE", "open-meteo: risposta senza previsioni giornaliere");
  }

  const times = Array.isArray(daily.time) ? daily.time : [];
  // `weather_code` è il nome attuale; `weathercode` quello storico (open-meteo accetta
  // entrambi): si leggono tutti e due per non dipendere dalla versione dell'API.
  const codes = daily.weather_code ?? daily.weathercode;
  const maxes = daily.temperature_2m_max;
  const mins = daily.temperature_2m_min;
  const precs = daily.precipitation_probability_max;

  const out: WeatherDay[] = [];
  for (let i = 0; i < times.length && out.length < days; i += 1) {
    const date = text(times[i]);
    if (!date) continue;
    out.push({
      date,
      weatherCode: num(arrayAt(codes, i)),
      maxC: num(arrayAt(maxes, i)),
      minC: num(arrayAt(mins, i)),
      precipitationChance: num(arrayAt(precs, i)),
    });
  }
  if (out.length === 0) {
    throw new LookupError("INVALID_RESPONSE", "open-meteo: nessun giorno di previsione");
  }

  return { lat: params.lat, lng: params.lng, days: out };
}

/**
 * Estratto introduttivo di Wikipedia (italiano) per un luogo o monumento. Una voce
 * inesistente **non è un errore**: risponde `title: null`, e l'agente lo dice all'utente
 * invece di ricevere un 500.
 */
export async function fetchWikipediaExtract(
  params: FetchWikipediaParams,
): Promise<WikipediaExtract> {
  const query = params.query?.trim();
  if (!query) {
    throw new LookupError("INVALID_REQUEST", "Wikipedia: query vuota");
  }

  const url =
    `${WIKIPEDIA_API_URL}?action=query&prop=extracts&exintro&explaintext&redirects=1` +
    `&titles=${encodeURIComponent(query)}&format=json&origin=*`;

  const payload = asRecord(
    await fetchJson(url, {
      fetchImpl: params.fetchImpl,
      timeoutMs: params.timeoutMs,
      headers: {
        // La policy di Wikipedia chiede uno User-Agent descrittivo, non quello del client.
        "user-agent": "FuegoLab-Viaggi/1.0 (pianificatore di viaggio)",
      },
      what: "Wikipedia",
    }),
  );

  const pages = asRecord(asRecord(payload?.query)?.pages);
  if (!pages) {
    throw new LookupError("INVALID_RESPONSE", "Wikipedia: risposta senza pagine");
  }
  const firstKey = Object.keys(pages)[0];
  const page = firstKey ? asRecord(pages[firstKey]) : null;
  if (!page || firstKey === "-1") {
    return { title: null, extract: null, truncated: false, url: null };
  }

  const rawExtract = text(page.extract);
  const title = text(page.title) ?? query;
  const truncated = rawExtract !== null && rawExtract.length > MAX_WIKIPEDIA_CHARS;
  const extract = rawExtract === null
    ? null
    : truncated
      ? `${rawExtract.slice(0, MAX_WIKIPEDIA_CHARS).trimEnd()}…`
      : rawExtract;

  return {
    title,
    extract,
    truncated,
    url: `https://it.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s/g, "_"))}`,
  };
}
