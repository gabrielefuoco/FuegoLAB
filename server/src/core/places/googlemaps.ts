/**
 * Scraper **Google Maps keyless** del Core (ticket 246): due passi HTTP senza chiave
 * (`search?tbm=map` → `maps/preview/place`) con parser multi-formato, matching
 * cross-script (greco/latino), fallback sui fid grezzi, retry sui payload degradati,
 * timeout 12 s, pacing globale ~1 req/s e cache TTL (`cache.ts`).
 *
 * Nessuna chiave API, nessun `places.googleapis.com`. In caso di errore, timeout o
 * payload degradato ritorna sempre `null` (mai eccezioni verso l'alto).
 */

import {
  NEGATIVE_TTL_MS,
  PLACE_DETAILS_TTL_MS,
  QUERY_FID_TTL_MS,
  createTtlCache,
  type TtlCache,
} from "./cache";
import type { FetchLike } from "./fetch";
import { createSerialQueue, fetchWithTimeout, sleepReal } from "./http";
import {
  PHOTOS_MAX_PER_PLACE,
  extractPhotoUrls,
  placeDetailsPb,
} from "./photos";

export const GOOGLE_MAPS_BASE_URL = "https://www.google.com";
/** Timeout per singola richiesta (ms). */
export const GOOGLE_MAPS_TIMEOUT_MS = 12_000;
/** Spaziatura minima fra due partenze HTTP: ~1 req/s globale per client. */
export const GOOGLE_MAPS_MIN_INTERVAL_MS = 1_000;
/** Tentativi per richiesta: il primo più un ritentativo su 5xx/timeout/payload degradato. */
export const GOOGLE_MAPS_MAX_ATTEMPTS = 2;
/** Backoff prima del ritentativo (ms). */
export const GOOGLE_MAPS_RETRY_BACKOFF_MS = 600;

/** Numero massimo di fid candidati provati per una ricerca. */
const MAX_CANDIDATE_FIDS = 3;

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0 Safari/537.36";
/** Cookie di consenso UE pubblico per `gl=us` (evita il 302 a `consent.google.com`). */
const CONSENT_COOKIE = "SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg";

const FID_GLOBAL_RE = /0x[0-9a-f]{6,}:0x[0-9a-f]{6,}/gi;
const FID_EXACT_RE = /^0x[0-9a-f]{6,}:0x[0-9a-f]{6,}$/i;
const FID_NAME_PAIR_RE = /"(0x[0-9a-f]{6,}:0x[0-9a-f]{6,})","([^"]{2,100})"/gi;
const PLACE_ID_RE = /ChIJ[A-Za-z0-9_-]{10,}/;
/**
 * CAP riconosciuti: 5 cifre (IT/FR/DE), `XXXX-XXX` (PT), `XXXX AA` (NL/UK),
 * `XXX XX` (GR), 4 cifre (AT/CH/BE/DK/NO/HU). Il formato a 4 cifre sta **per ultimo**
 * così i formati più specifici (`1150-053`, `1012 AB`, `105 60`) restano preferiti e il
 * `\b` finale evita di leggere come CAP i primi 4 dígiti di un numero più lungo.
 */
const POSTAL_CODE_RE = /\b(?:\d{5}|\d{4}-\d{3}|\d{4}\s?[A-Z]{2}|\d{3}\s?\d{2}|\d{4})\b/i;
const ADDR_ARRAY_RE = /\[(?:"[^"\\]{1,80}",){2,4}"[^"\\]{1,80}"\]/g;
const NON_LATIN_SCRIPT_RE =
  /[\u0370-\u03ff\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u3040-\u30ff\u4e00-\u9fff]/;
const GREEK_LOCAL_ADDR_RE =
  /"([^"\\]{6,80}[\u0370-\u03ff][^"\\]{0,80}\d{3}\s?\d{2}[^"\\]{0,30})"/g;
const RATING_REVIEWS_RE = /\b([1-5][.,]\d)\s*,\s*(\d{1,7})\b/;
const WEBSITE_FALLBACK_RE = /"(https?:\\?\/\\?\/[^"\\\s]{4,180})"/g;
const PHONE_FALLBACK_RE = /"(\+\d{1,3}[\s.-]?(?:\(?\d{1,4}\)?[\s.-]?){2,5}\d{2,4})"/g;

const IGNORED_WEBSITE_HOSTS_RE =
  /(?:^|\.)(?:google\.[a-z.]+|gstatic\.com|googleusercontent\.com|ggpht\.com|googleapis\.com|w3\.org|schema\.org)$/i;

const WEEKDAYS = new Set([
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
]);
const WEEKDAY_HOURS_TEXT_RE =
  /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*[:,-]\s*((?:Closed|Open 24 hours|\d{1,2}(?::\d{2})?\s?(?:AM|PM)(?:\s?[–\-to]+\s?\d{1,2}(?::\d{2})?\s?(?:AM|PM))?(?:\s*,\s*\d{1,2}(?::\d{2})?\s?(?:AM|PM)(?:\s?[–\-to]+\s?\d{1,2}(?::\d{2})?\s?(?:AM|PM))?)*))/gi;
const TIME_RANGE_VALUE_RE =
  /^(?:Closed|Open 24 hours|\d{1,2}(?::\d{2})?\s?(?:AM|PM)(?:\s?[–\-]\s?\d{1,2}(?::\d{2})?\s?(?:AM|PM))?)$/i;

/** Stopword generiche (latine + italiane + greche) per il matching dei nomi. */
const NAME_STOPWORDS = new Set([
  "bakery",
  "coffee",
  "cafe",
  "caffe",
  "bar",
  "house",
  "the",
  "and",
  "microbakery",
  "roasting",
  "boulangerie",
  "patisserie",
  "pasticceria",
  "croissanterie",
  "bakehouse",
  "eatery",
  "specialty",
  "salon",
  "tree",
  "books",
  "little",
  "again",
  "love",
  "atelier",
  "factory",
  "social",
  "club",
  "artisanal",
  "pastry",
  "maison",
  "more",
  "mitropoleos",
  "forno",
  "panetteria",
  "bistrot",
  "croissants",
  "fratelli",
  "antico",
  "casa",
  "restaurant",
  "ristorante",
  "trattoria",
  "osteria",
  "pizzeria",
  "hotel",
  "suites",
  "luxury",
  "room",
  "rooms",
  "shop",
  "store",
  "del",
  "della",
  "dei",
  "dello",
  "delle",
  "degli",
  "der",
  "die",
  "das",
  "und",
  "les",
  "des",
  "aux",
  "και",
  "του",
  "της",
  "των",
  "στο",
  "στη",
  "στην",
  "καφε",
  "φουρνος",
  "αρτοποιειο",
  "ζαχαροπλαστειο",
  "εστιατοριο",
]);

export interface GoogleMapsSearchPair {
  fid: string;
  name: string;
}

export interface GoogleMapsPlaceDetails {
  fid: string;
  placeId: string | null;
  name: string;
  addressLocal: string;
  addressEn?: string;
  lat: number;
  lng: number;
  hours?: string[];
  rating?: number;
  reviews?: number;
  photos: string[];
  website?: string;
  phone?: string;
}

export interface GoogleMapsLookupInput {
  name?: string;
  address?: string;
  city?: string;
  coords?: { lat: number; lng: number } | null;
  placeId?: string;
  fid?: string;
  language?: string;
}

export interface GoogleMapsClientOptions {
  fetchImpl?: FetchLike;
  /** Orologio iniettabile (ms epoch). Default `Date.now`. */
  now?: () => number;
  /** Attesa iniettabile per test (nessuno sleep reale). */
  sleep?: (ms: number) => Promise<void>;
  /** Cache TTL iniettabile (query→fid 7 g, dettagli 30 g, negativi 1 h). */
  cache?: TtlCache;
  /** Spaziatura minima fra due partenze HTTP. Default 1000 ms. */
  minIntervalMs?: number;
  /** Timeout per singola richiesta. Default 12000 ms. */
  timeoutMs?: number;
  /** Test seam: base URL di Google Maps (default `https://www.google.com`). */
  mapsBaseUrl?: string;
}

export interface GoogleMapsClient {
  lookup(input: GoogleMapsLookupInput): Promise<GoogleMapsPlaceDetails | null>;
}

function unescapePayload(text: string): string {
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeForMatch(text: string): string {
  return unescapePayload(text)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Estrae token di nome significativi in tutti gli script presenti (es. `"Κόρα / Kora Bakery"`). */
function nameTokens(name: string): string[] {
  const parts = name
    .split("/")
    .map((part) => part.replace(/\(.*?\)/g, "").trim())
    .filter(Boolean);
  const allTokens = [
    ...new Set(
      (parts.length > 0 ? parts : [name]).flatMap((part) =>
        normalizeForMatch(part)
          .split(" ")
          .filter((token) => token.length >= 3),
      ),
    ),
  ];
  const filtered = allTokens.filter((token) => !NAME_STOPWORDS.has(token));
  return filtered.length > 0 ? filtered : allTokens;
}

function scoreNameMatch(candidateName: string, want: string[], fullQueryNorm: string): number {
  if (!candidateName || want.length === 0) return 0;
  const candidateNorm = normalizeForMatch(candidateName);
  let score = 0;
  for (const token of want) {
    if (candidateNorm.includes(token)) score += 1;
  }
  if (fullQueryNorm && candidateNorm === fullQueryNorm) score += 2;
  return score;
}

function primaryNameForQuery(name: string): string {
  return (name.split("/")[0] ?? name).replace(/\(.*?\)/g, "").trim();
}

function buildSearchQuery(input: GoogleMapsLookupInput): string {
  const parts = [
    input.name ? primaryNameForQuery(input.name) : "",
    input.address?.trim() ?? "",
    input.city?.trim() ?? "",
  ].filter(Boolean);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function normalizeQueryKey(query: string): string {
  return query.toLowerCase().replace(/\s+/g, " ").trim();
}

function extractRawFids(text: string): string[] {
  const unescaped = unescapePayload(text);
  const matches = unescaped.match(FID_GLOBAL_RE) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const fid of matches) {
    const key = fid.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fid);
  }
  return out;
}

/**
 * Vero se `candidateName` combacia con `wantedName`: contenimento normalizzato della
 * stringa intera (in qualunque script) oppure un token significativo del nome chiesto
 * (stopword escluse) presente nel candidato. È il confronto dei nomi usato anche dalla
 * validazione dei tool (ticket 248): il nome di Google può essere in un altro script o più
 * corto di quello chiesto da agy.
 */
export function placeNamesMatch(candidateName: string, wantedName: string): boolean {
  if (typeof candidateName !== "string" || typeof wantedName !== "string") return false;
  const candidateNorm = normalizeForMatch(candidateName);
  const wantedNorm = normalizeForMatch(wantedName);
  if (!candidateNorm || !wantedNorm) return false;
  if (candidateNorm.includes(wantedNorm) || wantedNorm.includes(candidateNorm)) return true;
  // Anche senza spazi: `Do Beco Estefânia` vs `doBeco`.
  const candidateCompact = candidateNorm.replace(/\s+/g, "");
  const wantedCompact = wantedNorm.replace(/\s+/g, "");
  if (
    candidateCompact &&
    wantedCompact &&
    (candidateCompact.includes(wantedCompact) || wantedCompact.includes(candidateCompact))
  ) {
    return true;
  }
  return nameTokens(wantedName).some((token) => candidateNorm.includes(token));
}

/**
 * Estrae coppie uniche `{ fid, name }` da una risposta `search?tbm=map`.
 * Se il payload compatto contiene solo fid grezzi senza nome, ritorna `[]`
 * (il client usa poi i fid grezzi come candidati).
 */
export function parseSearchPairs(text: string): GoogleMapsSearchPair[] {
  if (!text) return [];
  const unescaped = unescapePayload(text);
  const seen = new Set<string>();
  const pairs: GoogleMapsSearchPair[] = [];
  for (const match of unescaped.matchAll(FID_NAME_PAIR_RE)) {
    const fid = match[1]!;
    const name = match[2]!.trim();
    const key = fid.toLowerCase();
    // Un array compatto di soli fid (`["0x…:0x…","0x…:0x…"]`) non è una coppia (fid, nome).
    if (!name || FID_EXACT_RE.test(name) || seen.has(key)) continue;
    seen.add(key);
    pairs.push({ fid, name });
  }
  return pairs;
}

function isValidWebsite(raw: string): string | null {
  const candidate = raw.replace(/\\\//g, "/").trim();
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (IGNORED_WEBSITE_HOSTS_RE.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function isValidPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("+")) return null;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 16 ? trimmed : null;
}

function extractStructuredAddresses(doc: unknown): string[] {
  const root = Array.isArray(doc) ? doc : null;
  const section6 = root && Array.isArray(root[6]) ? (root[6] as unknown[]) : null;
  if (!section6) return [];
  const out: string[] = [];
  for (const index of [18, 39]) {
    const value = section6[index];
    const candidate = Array.isArray(value)
      ? value
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.trim())
          .filter(Boolean)
          .join(", ")
      : typeof value === "string"
        ? value.trim()
        : "";
    if (!candidate || /https?:\/\//i.test(candidate)) continue;
    if (!POSTAL_CODE_RE.test(candidate)) continue;
    if (!/\p{L}{2,}/u.test(candidate)) continue;
    if (!out.includes(candidate)) out.push(candidate);
  }
  return out;
}

function extractAddresses(
  unescaped: string,
  doc?: unknown,
): { addressLocal: string; addressEn?: string } {
  let nonLatinAddr: string | undefined;
  let latinAddr: string | undefined;

  for (const match of unescaped.matchAll(ADDR_ARRAY_RE)) {
    let parts: unknown;
    try {
      parts = JSON.parse(match[0]);
    } catch {
      continue;
    }
    if (!Array.isArray(parts) || parts.length < 3 || parts.length > 5) continue;
    const strings = parts
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (strings.length < 3) continue;

    const joined = strings.join(", ");
    if (/https?:\/\//i.test(joined)) continue;
    if (!POSTAL_CODE_RE.test(joined)) continue;
    // Evita array spuri (es. orari o numeri): almeno 2 segmenti con parole.
    const wordParts = strings.filter((segment) => /\p{L}{2,}/u.test(segment));
    if (wordParts.length < 2) continue;

    if (NON_LATIN_SCRIPT_RE.test(joined)) {
      nonLatinAddr ??= joined;
    } else {
      latinAddr ??= joined;
    }
  }

  // Fallback per stringa locale singola (es. `"Πραξιτέλους 27, Αθήνα 105 60"` nel payload `hl=en`).
  if (!nonLatinAddr) {
    for (const match of unescaped.matchAll(GREEK_LOCAL_ADDR_RE)) {
      const candidate = match[1]?.trim();
      if (!candidate || /https?:\/\//i.test(candidate)) continue;
      nonLatinAddr = candidate;
      break;
    }
  }

  if (nonLatinAddr && latinAddr) {
    return { addressLocal: nonLatinAddr, addressEn: latinAddr };
  }
  if (nonLatinAddr) {
    return { addressLocal: nonLatinAddr };
  }
  if (latinAddr) {
    return { addressLocal: latinAddr, addressEn: latinAddr };
  }

  // Fallback sui campi strutturati del payload (`doc[6][18]` / `doc[6][39]`): copre
  // indirizzi non greci (es. `R. Passos Manuel 106A, 1150-053 Lisboa, Portugal`).
  const structured = extractStructuredAddresses(doc);
  if (structured.length > 0) {
    const [first, second] = structured;
    return {
      addressLocal: first!,
      ...(second && second !== first ? { addressEn: second } : {}),
    };
  }
  return { addressLocal: "" };
}

function extractDayRangesFromNode(node: unknown): string[] {
  if (typeof node === "string") {
    const trimmed = node.trim();
    return TIME_RANGE_VALUE_RE.test(trimmed) ? [trimmed] : [];
  }
  if (!Array.isArray(node)) return [];
  const out: string[] = [];
  for (const child of node) {
    if (typeof child === "string") {
      const trimmed = child.trim();
      if (TIME_RANGE_VALUE_RE.test(trimmed) && !out.includes(trimmed)) {
        out.push(trimmed);
      }
    } else if (Array.isArray(child)) {
      for (const nested of extractDayRangesFromNode(child)) {
        if (!out.includes(nested)) out.push(nested);
      }
    }
  }
  return out;
}

function extractHoursFromJsonList(list: unknown): string[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const seenDays = new Set<string>();
  const lines: string[] = [];
  for (const entry of list) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
    const day = entry[0].trim();
    if (!WEEKDAYS.has(day) || seenDays.has(day)) continue;
    const ranges = extractDayRangesFromNode(entry.slice(1));
    if (ranges.length === 0) continue;
    seenDays.add(day);
    lines.push(`${day}: ${ranges.join(", ")}`);
  }
  return lines.length > 0 ? lines : undefined;
}

function extractHours(doc: unknown, unescaped: string): string[] | undefined {
  const root = Array.isArray(doc) ? doc : null;
  const section6 = root && Array.isArray(root[6]) ? (root[6] as unknown[]) : null;
  if (section6) {
    const s34 = Array.isArray(section6[34]) ? (section6[34] as unknown[])[1] : undefined;
    const from34 = extractHoursFromJsonList(s34);
    if (from34) return from34;

    const s203 = Array.isArray(section6[203]) ? (section6[203] as unknown[])[0] : undefined;
    const from203 = extractHoursFromJsonList(s203);
    if (from203) return from203;
  }

  // Fallback generico per payload compatti/sintetici che contengono righe `[day, [range]]`.
  if (root) {
    const queue: unknown[] = [root];
    let visited = 0;
    while (queue.length > 0 && visited < 500) {
      visited += 1;
      const current = queue.shift();
      if (!Array.isArray(current)) continue;
      const candidate = extractHoursFromJsonList(current);
      if (candidate) return candidate;
      for (const child of current) {
        if (Array.isArray(child)) queue.push(child);
      }
    }
  }

  // Fallback testuale best-effort.
  const seenDays = new Set<string>();
  const lines: string[] = [];
  for (const match of unescaped.matchAll(WEEKDAY_HOURS_TEXT_RE)) {
    const day = match[1]!;
    const range = match[2]!.trim();
    if (seenDays.has(day) || !range) continue;
    seenDays.add(day);
    lines.push(`${day}: ${range}`);
  }
  return lines.length > 0 ? lines : undefined;
}

function extractRatingAndReviews(
  doc: unknown,
  unescaped: string,
): { rating?: number; reviews?: number } {
  const root = Array.isArray(doc) ? doc : null;
  const section6 = root && Array.isArray(root[6]) ? (root[6] as unknown[]) : null;
  const meta4 = section6 && Array.isArray(section6[4]) ? (section6[4] as unknown[]) : null;
  if (meta4) {
    const r = meta4[7];
    const c = meta4[8];
    if (
      typeof r === "number" &&
      Number.isFinite(r) &&
      r >= 1 &&
      r <= 5 &&
      typeof c === "number" &&
      Number.isInteger(c) &&
      c >= 0
    ) {
      return { rating: r, reviews: c };
    }
  }

  const match = unescaped.match(RATING_REVIEWS_RE);
  if (!match) return {};
  const rating = Number(match[1]!.replace(",", "."));
  const reviews = Number.parseInt(match[2]!, 10);
  if (
    !Number.isFinite(rating) ||
    rating < 1 ||
    rating > 5 ||
    !Number.isInteger(reviews) ||
    reviews < 0
  ) {
    return {};
  }
  return { rating, reviews };
}

function extractWebsite(doc: unknown, unescaped: string): string | undefined {
  const root = Array.isArray(doc) ? doc : null;
  const section6 = root && Array.isArray(root[6]) ? (root[6] as unknown[]) : null;
  const s7 = section6 && Array.isArray(section6[7]) ? (section6[7] as unknown[])[0] : undefined;
  if (typeof s7 === "string") {
    const valid = isValidWebsite(s7);
    if (valid) return valid;
  }

  for (const match of unescaped.matchAll(WEBSITE_FALLBACK_RE)) {
    const valid = isValidWebsite(match[1]!);
    if (valid) return valid;
  }
  return undefined;
}

function extractPhone(doc: unknown, unescaped: string): string | undefined {
  const root = Array.isArray(doc) ? doc : null;
  const section6 = root && Array.isArray(root[6]) ? (root[6] as unknown[]) : null;
  const s178 =
    section6 && Array.isArray(section6[178]) ? (section6[178] as unknown[])[0] : undefined;
  const rawFromDoc = Array.isArray(s178) ? s178[0] : undefined;
  if (typeof rawFromDoc === "string") {
    const valid = isValidPhone(rawFromDoc);
    if (valid) return valid;
  }

  for (const match of unescaped.matchAll(PHONE_FALLBACK_RE)) {
    const valid = isValidPhone(match[1]!);
    if (valid) return valid;
  }
  return undefined;
}

/**
 * Parser puro del payload `/maps/preview/place` per un `fid` specifico.
 * Richiede coordinate legate esplicitamente a quel `fid` (`[null,null,lat,lng],"<fid>"`);
 * in caso contrario (payload degradato o fid diverso) ritorna `null`.
 */
export function parseMapsPreview(
  text: string,
  fid: string,
): GoogleMapsPlaceDetails | null {
  const targetFid = fid?.trim();
  if (!text || !targetFid) return null;

  const cleaned = text.replace(/^\)\]\}'\s*/, "");
  let doc: unknown = null;
  try {
    doc = JSON.parse(cleaned) as unknown;
  } catch {
    doc = null;
  }

  const unescaped = unescapePayload(cleaned);
  const fidEsc = escapeRegExp(targetFid);

  const coordsMatch = unescaped.match(
    new RegExp(
      `\\[\\s*null\\s*,\\s*null\\s*,\\s*(-?\\d{1,2}\\.\\d{4,})\\s*,\\s*(-?\\d{1,3}\\.\\d{4,})\\s*\\]\\s*,\\s*"${fidEsc}"`,
      "i",
    ),
  );
  if (!coordsMatch) return null;
  const lat = Number(coordsMatch[1]);
  const lng = Number(coordsMatch[2]);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return null;
  }

  const nameMatch = unescaped.match(new RegExp(`"${fidEsc}"\\s*,\\s*"([^"]{1,160})"`, "i"));
  const docName =
    Array.isArray(doc) &&
    Array.isArray(doc[6]) &&
    typeof (doc[6] as unknown[])[11] === "string"
      ? ((doc[6] as unknown[])[11] as string).trim()
      : "";
  const name = nameMatch?.[1]?.trim() || docName;

  const placeId = unescaped.match(PLACE_ID_RE)?.[0] ?? null;
  const { addressLocal, addressEn } = extractAddresses(unescaped, doc);
  const { rating, reviews } = extractRatingAndReviews(doc, unescaped);
  const hours = extractHours(doc, unescaped);
  const photos = extractPhotoUrls(cleaned).slice(0, PHOTOS_MAX_PER_PLACE);
  const website = extractWebsite(doc, unescaped);
  const phone = extractPhone(doc, unescaped);

  return {
    fid: targetFid,
    placeId,
    name,
    addressLocal,
    ...(addressEn !== undefined ? { addressEn } : {}),
    lat,
    lng,
    ...(hours !== undefined ? { hours } : {}),
    ...(rating !== undefined ? { rating } : {}),
    ...(reviews !== undefined ? { reviews } : {}),
    photos,
    ...(website !== undefined ? { website } : {}),
    ...(phone !== undefined ? { phone } : {}),
  };
}

function queryCacheKey(normalizedQuery: string): string {
  return `gm:query:${normalizedQuery}`;
}

function fidCacheKey(fid: string): string {
  return `gm:fid:${fid}`;
}

function placeIdCacheKey(placeId: string): string {
  return `gm:place:${placeId}`;
}

export function createGoogleMapsClient(
  options: GoogleMapsClientOptions = {},
): GoogleMapsClient {
  const fetchImpl: FetchLike =
    options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? sleepReal;
  const cache = options.cache ?? createTtlCache({ now });
  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0
      ? options.timeoutMs
      : GOOGLE_MAPS_TIMEOUT_MS;
  const mapsBase = (options.mapsBaseUrl ?? GOOGLE_MAPS_BASE_URL).replace(/\/+$/, "");
  const enqueue = createSerialQueue({
    now,
    sleep,
    minIntervalMs:
      options.minIntervalMs !== undefined
        ? Math.max(0, options.minIntervalMs)
        : GOOGLE_MAPS_MIN_INTERVAL_MS,
  });

  function buildHeaders(
    language: string | undefined,
    extra: Record<string, string> = {},
  ): Record<string, string> {
    const lang = language?.trim();
    return {
      "user-agent": DESKTOP_UA,
      "accept-language": lang ? `${lang},en;q=0.8` : "en-US,en;q=0.9",
      cookie: CONSENT_COOKIE,
      ...extra,
    };
  }

  async function getTextWithRetry(
    url: string,
    headers: Record<string, string>,
    isDegraded?: (text: string) => boolean,
  ): Promise<string | null> {
    for (let attempt = 1; attempt <= GOOGLE_MAPS_MAX_ATTEMPTS; attempt += 1) {
      let retryable = false;
      try {
        const text = await enqueue(async () => {
          const response = await fetchWithTimeout(fetchImpl, url, headers, timeoutMs, {
            redirect: "follow",
            label: "googlemaps",
          });
          if (!response.ok) {
            try {
              await response.body?.cancel();
            } catch {
              /* niente */
            }
            retryable = response.status >= 500;
            return null;
          }
          const body = await response.text();
          if (isDegraded && isDegraded(body)) {
            retryable = true;
            return null;
          }
          return body;
        });
        if (text !== null) return text;
        if (!retryable) return null;
      } catch {
        retryable = true;
      }
      if (retryable && attempt < GOOGLE_MAPS_MAX_ATTEMPTS) {
        await sleep(GOOGLE_MAPS_RETRY_BACKOFF_MS);
      }
    }
    return null;
  }

  function storeSuccess(
    details: GoogleMapsPlaceDetails,
    normalizedQuery: string | null,
    explicitPlaceId: string | null,
  ): void {
    if (normalizedQuery) {
      cache.set(queryCacheKey(normalizedQuery), details.fid, QUERY_FID_TTL_MS);
    }
    cache.set(fidCacheKey(details.fid), details, PLACE_DETAILS_TTL_MS);
    if (details.placeId) {
      cache.set(placeIdCacheKey(details.placeId), details, PLACE_DETAILS_TTL_MS);
    }
    if (explicitPlaceId && explicitPlaceId !== details.placeId) {
      cache.set(placeIdCacheKey(explicitPlaceId), details, PLACE_DETAILS_TTL_MS);
    }
  }

  function storeNegative(
    normalizedQuery: string | null,
    explicitFid: string | null,
    explicitPlaceId: string | null,
  ): void {
    if (normalizedQuery) {
      cache.set(queryCacheKey(normalizedQuery), null, NEGATIVE_TTL_MS);
    }
    if (explicitFid) {
      cache.set(fidCacheKey(explicitFid), null, NEGATIVE_TTL_MS);
    }
    if (explicitPlaceId) {
      cache.set(placeIdCacheKey(explicitPlaceId), null, NEGATIVE_TTL_MS);
    }
  }

  return {
    async lookup(input: GoogleMapsLookupInput): Promise<GoogleMapsPlaceDetails | null> {
      const explicitFid = input.fid?.trim() || null;
      const explicitPlaceId = input.placeId?.trim() || null;
      const query = buildSearchQuery(input);
      const normalizedQuery = query ? normalizeQueryKey(query) : null;
      const wantTokens = input.name ? nameTokens(input.name) : [];
      const fullQueryNorm = input.name ? normalizeForMatch(primaryNameForQuery(input.name)) : "";

      if (!explicitFid && !explicitPlaceId && !normalizedQuery) {
        return null;
      }

      // 1. Cache lookup: placeId / fid / query→fid.
      if (explicitPlaceId) {
        const cachedByPlace = cache.get<GoogleMapsPlaceDetails | null>(
          placeIdCacheKey(explicitPlaceId),
        );
        if (cachedByPlace !== undefined) return cachedByPlace;
      }

      if (explicitFid) {
        const cachedByFid = cache.get<GoogleMapsPlaceDetails | null>(
          fidCacheKey(explicitFid),
        );
        if (cachedByFid !== undefined) return cachedByFid;
      }

      let cachedFidFromQuery: string | null = null;
      if (!explicitFid && normalizedQuery) {
        const cachedQuery = cache.get<string | null>(queryCacheKey(normalizedQuery));
        if (cachedQuery === null) return null;
        if (typeof cachedQuery === "string") {
          const cachedDetails = cache.get<GoogleMapsPlaceDetails | null>(
            fidCacheKey(cachedQuery),
          );
          if (cachedDetails !== undefined) return cachedDetails;
          cachedFidFromQuery = cachedQuery;
        }
      }

      // 2. Risoluzione dei fid candidati.
      let candidates: GoogleMapsSearchPair[] = [];
      let usedRawFids = false;
      const headers = buildHeaders(input.language);

      if (explicitFid) {
        candidates = [{ fid: explicitFid, name: input.name?.trim() ?? "" }];
      } else if (cachedFidFromQuery) {
        candidates = [{ fid: cachedFidFromQuery, name: input.name?.trim() ?? "" }];
      } else if (query && normalizedQuery) {
        // `coords` del chiamante = bias geografico della ricerca (quando c'è).
        const bias =
          input.coords &&
          Number.isFinite(input.coords.lat) &&
          Number.isFinite(input.coords.lng)
            ? `&ll=${input.coords.lat},${input.coords.lng}`
            : "";
        const searchUrl =
          `${mapsBase}/search?tbm=map&q=${encodeURIComponent(query)}&hl=en&gl=us${bias}`;
        const searchText = await getTextWithRetry(
          searchUrl,
          headers,
          (body) => parseSearchPairs(body).length === 0 && extractRawFids(body).length === 0,
        );
        if (!searchText) {
          storeNegative(normalizedQuery, explicitFid, explicitPlaceId);
          return null;
        }

        const pairs = parseSearchPairs(searchText);
        if (pairs.length > 0) {
          if (wantTokens.length > 0) {
            candidates = pairs
              .map((pair, index) => ({
                pair,
                index,
                score: scoreNameMatch(pair.name, wantTokens, fullQueryNorm),
              }))
              .sort((a, b) => b.score - a.score || a.index - b.index)
              .slice(0, MAX_CANDIDATE_FIDS)
              .map((item) => item.pair);
          } else {
            candidates = pairs.slice(0, MAX_CANDIDATE_FIDS);
          }
        } else {
          const rawFids = extractRawFids(searchText).slice(0, MAX_CANDIDATE_FIDS);
          if (rawFids.length === 0) {
            storeNegative(normalizedQuery, explicitFid, explicitPlaceId);
            return null;
          }
          usedRawFids = true;
          candidates = rawFids.map((fid) => ({ fid, name: "" }));
        }
      } else if (explicitPlaceId) {
        const placeUrl =
          `${mapsBase}/maps/place/?q=place_id:${encodeURIComponent(explicitPlaceId)}&hl=en&gl=us`;
        const html = await getTextWithRetry(placeUrl, headers);
        const fid = html ? extractRawFids(html)[0] ?? null : null;
        if (!fid) {
          storeNegative(normalizedQuery, explicitFid, explicitPlaceId);
          return null;
        }
        candidates = [{ fid, name: input.name?.trim() ?? "" }];
      }

      // 3. Preview/place per ogni candidato (max 3).
      const previewHeaders = buildHeaders(input.language, {
        referer: "https://www.google.com/maps/",
      });
      let firstValid: GoogleMapsPlaceDetails | null = null;

      for (const candidate of candidates) {
        const cachedDetails = cache.get<GoogleMapsPlaceDetails | null>(
          fidCacheKey(candidate.fid),
        );
        if (cachedDetails) {
          storeSuccess(cachedDetails, normalizedQuery, explicitPlaceId);
          return cachedDetails;
        }

        const previewUrl =
          `${mapsBase}/maps/preview/place?authuser=0&hl=en&gl=us&pb=` +
          encodeURIComponent(placeDetailsPb(candidate.fid));
        const previewText = await getTextWithRetry(
          previewUrl,
          previewHeaders,
          (body) => parseMapsPreview(body, candidate.fid) === null,
        );
        if (!previewText) continue;

        const parsed = parseMapsPreview(previewText, candidate.fid);
        if (!parsed) continue;
        if (!parsed.name && candidate.name) parsed.name = candidate.name;
        if (!parsed.placeId && explicitPlaceId) parsed.placeId = explicitPlaceId;

        if (usedRawFids && wantTokens.length > 0) {
          if (scoreNameMatch(parsed.name, wantTokens, fullQueryNorm) > 0) {
            storeSuccess(parsed, normalizedQuery, explicitPlaceId);
            return parsed;
          }
          firstValid ??= parsed;
          continue;
        }

        storeSuccess(parsed, normalizedQuery, explicitPlaceId);
        return parsed;
      }

      if (firstValid) {
        storeSuccess(firstValid, normalizedQuery, explicitPlaceId);
        return firstValid;
      }

      storeNegative(normalizedQuery, explicitFid, explicitPlaceId);
      return null;
    },
  };
}

/**
 * Istanza **condivisa** del server: chiunque esegua scraping Maps passa da qui, così
 * il pacing ~1 req/s è davvero globale fra tenant e moduli.
 */
export const defaultGoogleMapsClient: GoogleMapsClient = createGoogleMapsClient();

/** Scorciatoia sull'istanza condivisa (stesso rate-limit globale, stessa cache). */
export function lookupGoogleMapsPlace(
  input: GoogleMapsLookupInput,
): Promise<GoogleMapsPlaceDetails | null> {
  return defaultGoogleMapsClient.lookup(input);
}
