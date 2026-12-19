import type { BookEditionCandidate } from "@fuegolab/shared/books";

const GOOGLE_VOLUMES_ENDPOINT = "https://www.googleapis.com/books/v1/volumes";
const DEFAULT_TIMEOUT_MS = 8000;
const NON_BOOK_TITLE_PATTERN =
  /analisi del libro|book analysis|quicklet|audio[-\s]?ebook|studio su/i;

export type GoogleBooksErrorCode =
  | "MISSING_API_KEY"
  | "QUOTA_EXCEEDED"
  | "UPSTREAM_ERROR"
  | "TIMEOUT"
  | "ABORTED";

export class GoogleBooksError extends Error {
  readonly code: GoogleBooksErrorCode;
  readonly status?: number;

  constructor(code: GoogleBooksErrorCode, message: string, status?: number) {
    super(message);
    this.name = "GoogleBooksError";
    this.code = code;
    this.status = status;
  }
}

export interface GoogleVolume {
  id: string;
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    publishedDate?: string;
    description?: string;
    pageCount?: number;
    publisher?: string;
    categories?: string[];
    language?: string;
    industryIdentifiers?: Array<{ type: string; identifier: string }>;
    imageLinks?: {
      thumbnail?: string;
      smallThumbnail?: string;
    };
  };
}

export interface SearchGoogleBooksParams {
  query: string;
  author?: string;
  maxResults?: number;
  signal?: AbortSignal;
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface SearchGoogleBooksOptions {
  apiKey?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

/**
 * Google Books risponde `200` con un PNG «image not available» quando un volume non ha
 * copertina: a zoom>=2 pesa ~9 KB, quindi la dimensione da sola non basta. Il segnale
 * affidabile è `Cache-Control: max-age`: 30 s per il placeholder, 86400 s per una
 * copertina vera. Ritorna `true` se l'URL va scartato.
 */
const coverProbeCache = new Map<string, boolean>();

export async function isPlaceholderCover(url: string | null | undefined): Promise<boolean> {
  if (!url) return true;
  const cached = coverProbeCache.get(url);
  if (cached !== undefined) return cached;

  let placeholder = false;
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(4000) });
    if (!res.ok) {
      // Errore di rete o 4xx/5xx: non è una prova che sia un placeholder.
      // Meglio una copertina in più che perdere quella giusta; al commit si ricontrolla.
      placeholder = false;
    } else {
      const cc = res.headers.get("cache-control") ?? "";
      const maxAgeRaw = /max-age\s*=\s*(\d+)/i.exec(cc)?.[1];
      const maxAge = maxAgeRaw ? Number(maxAgeRaw) : Number.NaN;
      // Due segnali, misurati sul campo: il placeholder è servito con max-age 30 s
      // OPPURE pesa ~9 KB (a zoom=2), mentre le copertine vere stanno a 86400 s e
      // 46-72 KB. Serve entrambi: alcune copertine finte arrivano con cache lunga.
      const lengthRaw = res.headers.get("content-length");
      const length = lengthRaw ? Number(lengthRaw) : Number.NaN;
      placeholder =
        (Number.isFinite(maxAge) && maxAge <= 60) ||
        (Number.isFinite(length) && length < 12000);
    }
  } catch {
    placeholder = false;
  }
  coverProbeCache.set(url, placeholder);
  return placeholder;
}

export function normalizeCoverUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed.replace(/^http:\/\//i, "https://"));
    url.searchParams.delete("edge");
    if (
      url.hostname.toLowerCase().startsWith("books.google.") &&
      url.pathname === "/books/content"
    ) {
      url.searchParams.set("zoom", "2");
    }
    return url.toString();
  } catch {
    return trimmed
      .replace(/^http:\/\//i, "https://")
      .replace(/&edge=curl/gi, "")
      .replace(/([?&])zoom=\d+/i, "$1zoom=2");
  }
}

function extractYear(publishedDate?: string): number | null {
  if (!publishedDate) return null;
  const match = publishedDate.match(/\d{4}/);
  return match ? Number(match[0]) : null;
}

export function normalizeTextForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isTitleExactOrPrefix(title: string, query: string): boolean {
  const normTitle = normalizeTextForMatch(title);
  const normQuery = normalizeTextForMatch(query);
  if (!normTitle || !normQuery) return false;
  if (normTitle === normQuery) return true;
  if (normTitle.startsWith(`${normQuery} `)) return true;
  if (normTitle.length >= 3 && normQuery.startsWith(`${normTitle} `)) return true;
  return false;
}

interface RankedCandidate {
  candidate: BookEditionCandidate;
  language?: string;
  score: number;
}

function mapVolume(vol: GoogleVolume): {
  candidate: BookEditionCandidate;
  language?: string;
} | null {
  const info = vol.volumeInfo;
  if (!info?.title) return null;

  const isbn13 =
    info.industryIdentifiers?.find((i) => i.type === "ISBN_13")?.identifier ??
    null;

  const rawCover =
    info.imageLinks?.thumbnail ?? info.imageLinks?.smallThumbnail;
  // Google restituisce la trama integrale: `longDescription` è quella, `description`
  // resta la sinossi breve (primi 450 caratteri) come prima.
  const fullDescription = info.description?.replace(/<[^>]+>/g, "").trim() ?? null;
  const desc = fullDescription;
  const pageCount =
    typeof info.pageCount === "number" &&
    Number.isInteger(info.pageCount) &&
    info.pageCount > 0
      ? info.pageCount
      : null;

  return {
    candidate: {
      externalId: vol.id,
      isbn13,
      title: info.subtitle ? `${info.title}: ${info.subtitle}` : info.title,
      authors: info.authors ?? [],
      publishedYear: extractYear(info.publishedDate),
      pageCount,
      publisher: info.publisher?.trim() || null,
      language: info.language?.trim() || null,
      categories: info.categories ?? [],
      description: desc ? desc.slice(0, 450) : null,
      longDescription: fullDescription,
      coverUrl: normalizeCoverUrl(rawCover),
    },
    language: info.language,
  };
}

export function scoreCandidate(
  candidate: BookEditionCandidate,
  language: string | undefined,
  query: string,
): number {
  let score = 0;
  if (candidate.coverUrl) score += 4;
  if (candidate.isbn13) score += 3;
  if (candidate.description) score += 2;
  if (candidate.publishedYear != null) score += 1;
  if (candidate.authors.length > 0) score += 1;
  if (language?.toLowerCase() === "it") score += 4;
  if (isTitleExactOrPrefix(candidate.title, query)) score += 3;
  if (NON_BOOK_TITLE_PATTERN.test(candidate.title)) score -= 5;
  return score;
}

async function fetchGoogleVolumes(
  q: string,
  maxResults: number,
  apiKey: string,
  langRestrict: string | undefined,
  signal: AbortSignal | undefined,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<Array<{ candidate: BookEditionCandidate; language?: string }>> {
  if (signal?.aborted) {
    throw new GoogleBooksError("ABORTED", "Ricerca Google Books annullata");
  }

  const url = new URL(GOOGLE_VOLUMES_ENDPOINT);
  url.searchParams.set("q", q);
  url.searchParams.set("maxResults", String(Math.min(maxResults * 2, 16)));
  url.searchParams.set("printType", "books");
  if (langRestrict) url.searchParams.set("langRestrict", langRestrict);
  url.searchParams.set("key", apiKey);

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  let res: Response;
  try {
    res = await fetchImpl(url.toString(), { signal: combinedSignal });
  } catch (err) {
    if (err instanceof GoogleBooksError) throw err;
    if (signal?.aborted) {
      throw new GoogleBooksError("ABORTED", "Ricerca Google Books annullata");
    }
    if (
      timeoutSignal.aborted ||
      (err instanceof Error &&
        (err.name === "TimeoutError" || err.name === "AbortError"))
    ) {
      throw new GoogleBooksError(
        "TIMEOUT",
        `Timeout ricerca Google Books (${timeoutMs} ms)`,
      );
    }
    throw new GoogleBooksError(
      "UPSTREAM_ERROR",
      `Errore di rete Google Books: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (res.status === 429 || res.status === 403) {
    throw new GoogleBooksError(
      "QUOTA_EXCEEDED",
      `Google Books API: quota esaurita o API key mancante (HTTP ${res.status})`,
      res.status,
    );
  }

  if (!res.ok) {
    throw new GoogleBooksError(
      "UPSTREAM_ERROR",
      `Google Books API: errore HTTP ${res.status}`,
      res.status,
    );
  }

  const data = (await res.json()) as { items?: GoogleVolume[] };
  return (data.items ?? [])
    .map(mapVolume)
    .filter(
      (x): x is { candidate: BookEditionCandidate; language?: string } =>
        x !== null,
    );
}

export async function searchGoogleBooks(
  params: SearchGoogleBooksParams,
  options: SearchGoogleBooksOptions = {},
): Promise<BookEditionCandidate[]> {
  const apiKey = (options.apiKey ?? process.env.GOOGLE_BOOKS_API_KEY)?.trim();
  if (!apiKey) {
    throw new GoogleBooksError(
      "MISSING_API_KEY",
      "Google Books API: quota esaurita o API key mancante (GOOGLE_BOOKS_API_KEY non configurata)",
    );
  }

  const trimmedQuery = params.query.trim();
  if (!trimmedQuery) return [];

  const maxResults = Math.min(Math.max(params.maxResults ?? 5, 1), 8);
  const q = params.author?.trim()
    ? `${trimmedQuery} inauthor:${params.author.trim()}`
    : trimmedQuery;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Stadio 1: priorità edizioni italiane
  let rawResults = await fetchGoogleVolumes(
    q,
    maxResults,
    apiKey,
    "it",
    params.signal,
    fetchImpl,
    timeoutMs,
  );

  // Stadio 2: fallback senza filtro lingua se non ci sono match
  if (rawResults.length === 0) {
    rawResults = await fetchGoogleVolumes(
      q,
      maxResults,
      apiKey,
      undefined,
      params.signal,
      fetchImpl,
      timeoutMs,
    );
  }

  // Ranking prima della deduplica per externalId
  const ranked: RankedCandidate[] = rawResults.map(({ candidate, language }) => ({
    candidate,
    language,
    score: scoreCandidate(candidate, language, trimmedQuery),
  }));

  ranked.sort((a, b) => b.score - a.score);

  const unique = new Map<string, BookEditionCandidate>();
  for (const { candidate } of ranked) {
    const key =
      candidate.externalId ??
      `${normalizeTextForMatch(candidate.title)}|${normalizeTextForMatch(candidate.authors[0] ?? "")}`;
    if (!unique.has(key)) {
      unique.set(key, candidate);
    }
  }

  return [...unique.values()].slice(0, maxResults);
}

/**
 * Punto di iniezione per i test: le fixture usano id di volume finti, e un HEAD verso
 * Google vero risponderebbe con il placeholder. I test sostituiscono il probe con
 * `async () => false` per non dipendere dalla rete.
 */
export type CoverProbe = (url: string | null | undefined) => Promise<boolean>;

let activeCoverProbe: CoverProbe = isPlaceholderCover;

export function setCoverProbe(probe: CoverProbe): void {
  activeCoverProbe = probe;
}

export function probeCover(url: string | null | undefined): Promise<boolean> {
  return activeCoverProbe(url);
}
