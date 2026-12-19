import fs from "node:fs";
import path from "node:path";
import type {
  BookCreateRequest,
  BookExtraImageKind,
  BookGalleryImage,
  BookItem,
  BookImageKind,
  BookPatchRequest,
  BookStatus,
  BookUpsertPayload,
} from "@fuegolab/shared/books";
import { and, asc, desc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import { HitlConflictError } from "@core/hitl/errors";
import type { HitlTransaction } from "@core/hitl/handlerTypes";
import {
  InvalidPathSegmentError,
  getDataDir,
  safeResolveUnder,
} from "@core/pi/paths";
import { books } from "./schema";

export type BooksDatabase = typeof defaultDb;

export type CoverImageExt = "jpg" | "png" | "webp";

export interface DownloadedCover {
  bytes: Uint8Array;
  ext: CoverImageExt;
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface DownloadCoverOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  coversRoot?: string;
}

export interface BooksServiceDeps {
  db?: BooksDatabase;
  coversRoot?: string;
  fetchImpl?: FetchLike;
}

const DEFAULT_COVER_TIMEOUT_MS = 5000;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const MIN_COVER_BYTES = 2500;
const MAX_COVER_REDIRECTS = 2;
const ALLOWED_COVER_FILE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

/** Limite upload immagini della galleria (post del libro: costa laterale, fronte, retro). */
export const MAX_GALLERY_IMAGE_BYTES = 5 * 1024 * 1024;
/** Etichette libere (flair): quante e quanto lunghe. */
export const MAX_FLAIR_ITEMS = 20;
export const MAX_FLAIR_LENGTH = 40;
export const EXTRA_IMAGE_KINDS: readonly BookExtraImageKind[] = [
  "spine",
  "back",
  "other",
];

/** Errore di validazione dei campi del libro (le rotte lo traducono in 400). */
export class BookValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookValidationError";
  }
}

/** Voto 0–10 con passi di 0,5 (es. 8.5). */
export function isValidRatingValue(raw: unknown): raw is number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return false;
  if (raw < 0 || raw > 10) return false;
  return Math.abs(raw * 2 - Math.round(raw * 2)) < 1e-9;
}

/**
 * Da voto API (0–10, passi 0,5) a **mezzi punti** interi per il DB (0..20).
 * `null` resta `null`; un valore fuori scala o fuori passo è un errore, mai un clamp silenzioso.
 */
export function ratingToHalf(raw: number | null | undefined): number | null {
  if (raw == null) return null;
  if (!isValidRatingValue(raw)) {
    throw new BookValidationError(
      "Voto non valido: atteso un numero tra 0 e 10 con passi di 0,5.",
    );
  }
  return Math.round(raw * 2);
}

/** Da mezzi punti in DB al voto API (0–10, passi 0,5). */
export function ratingFromHalf(half: number | null | undefined): number | null {
  if (half == null) return null;
  return half / 2;
}

/** Normalizza e valida il flair: stringhe non vuote, max 20 voci da max 40 caratteri. */
export function normalizeFlair(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new BookValidationError("flair deve essere un elenco di stringhe.");
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new BookValidationError("flair deve essere un elenco di stringhe.");
    }
    const trimmed = item.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    if (trimmed.length > MAX_FLAIR_LENGTH) {
      throw new BookValidationError(
        `Etichetta troppo lunga (max ${MAX_FLAIR_LENGTH} caratteri): "${trimmed.slice(0, 50)}…".`,
      );
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  if (out.length > MAX_FLAIR_ITEMS) {
    throw new BookValidationError(
      `Troppe etichette (max ${MAX_FLAIR_ITEMS}).`,
    );
  }
  return out;
}

/** Pagine: intero >= 1 oppure `null`. */
export function normalizePages(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    throw new BookValidationError("pages deve essere un intero >= 1.");
  }
  return raw;
}

function normalizeOptionalText(raw: unknown, field: string): string | null {
  if (raw == null) return null;
  if (typeof raw !== "string") {
    throw new BookValidationError(`${field} deve essere una stringa.`);
  }
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

/** Lingua: codice ISO 639-1 (es. "it") oppure nome ("Italiano"), normalizzato in trim. */
export function normalizeLanguage(raw: unknown): string | null {
  const text = normalizeOptionalText(raw, "language");
  if (!text) return null;
  if (text.length > 40) {
    throw new BookValidationError("language troppo lungo (max 40 caratteri).");
  }
  return text;
}

interface StoredGalleryEntry {
  kind: BookExtraImageKind;
  /** Path relativo a `coversRoot`: `<instanceId>/<bookId>.<kind>.<ext>`. */
  path: string;
}

function parseGalleryEntries(raw: string): StoredGalleryEntry[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is StoredGalleryEntry =>
        x !== null &&
        typeof x === "object" &&
        typeof (x as { kind?: unknown }).kind === "string" &&
        (EXTRA_IMAGE_KINDS as readonly string[]).includes(
          (x as { kind: string }).kind,
        ) &&
        typeof (x as { path?: unknown }).path === "string",
    );
  } catch {
    return [];
  }
}

/** URL pubblico-relativo (stessa origine, cookie) di un'immagine del libro. */
export function bookImageUrl(bookId: string, kind: BookImageKind): string {
  return `/api/books/${bookId}/images/${kind}`;
}


function defaultCoversRoot(): string {
  return safeResolveUnder(getDataDir(), "covers");
}

function normalizeForDedupe(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function dedupeKey(title: string, authors: string[]): string {
  const normTitle = normalizeForDedupe(title);
  const normFirstAuthor = normalizeForDedupe(authors[0] ?? "");
  return `${normTitle}|${normFirstAuthor}`;
}

export function isAllowedCoverHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (/^books\.google\.[a-z]{2,6}(?:\.[a-z]{2})?$/.test(host)) return true;
  if (host === "books.googleusercontent.com") return true;
  if (/^lh\d+\.googleusercontent\.com$/.test(host)) return true;
  return false;
}

export function normalizeCoverRequestUrl(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return null;
  }
  if (url.username || url.password) {
    return null;
  }
  if (url.port && url.port !== "443" && url.port !== "80") {
    return null;
  }
  if (!isAllowedCoverHost(url.hostname)) {
    return null;
  }

  url.protocol = "https:";
  if (url.port === "80" || url.port === "443") {
    url.port = "";
  }

  if (
    url.hostname.toLowerCase().startsWith("books.google.") &&
    url.pathname === "/books/content"
  ) {
    url.searchParams.delete("edge");
    url.searchParams.set("zoom", "2");
    if (url.searchParams.has("id")) {
      if (!url.searchParams.has("printsec")) {
        url.searchParams.set("printsec", "frontcover");
      }
      if (!url.searchParams.has("img")) {
        url.searchParams.set("img", "1");
      }
    }
  }

  return url.toString();
}

function detectImageExt(bytes: Uint8Array): CoverImageExt | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "jpg";
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }

  return null;
}

function isPlaceholderCacheControl(cacheControl: string | null): boolean {
  if (!cacheControl) return false;
  const match = cacheControl.match(/max-age\s*=\s*(\d+)/i);
  if (!match) return false;
  return Number(match[1]) <= 60;
}

async function readResponseWithLimit(
  res: Response,
  controller: AbortController,
): Promise<Uint8Array | null> {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_COVER_BYTES || buf.byteLength < MIN_COVER_BYTES) {
      return null;
    }
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_COVER_BYTES) {
        controller.abort();
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  if (totalBytes < MIN_COVER_BYTES) {
    return null;
  }

  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export async function fetchValidatedCover(
  remoteUrl?: string | null,
  options: Omit<DownloadCoverOptions, "coversRoot"> = {},
): Promise<DownloadedCover | null> {
  if (!remoteUrl) return null;
  const normalized = normalizeCoverRequestUrl(remoteUrl);
  if (!normalized) return null;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_COVER_TIMEOUT_MS;
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(timeoutMs),
  ]);

  let currentUrl = normalized;
  let res: Response | null = null;

  try {
    for (let redirects = 0; redirects <= MAX_COVER_REDIRECTS; redirects++) {
      const candidateRes = await fetchImpl(currentUrl, {
        redirect: "manual",
        signal,
      });

      if (candidateRes.status >= 300 && candidateRes.status < 400) {
        await candidateRes.body?.cancel().catch(() => {});
        if (redirects >= MAX_COVER_REDIRECTS) {
          return null;
        }
        const location = candidateRes.headers.get("location");
        if (!location) return null;

        let resolvedRedirect: URL;
        try {
          resolvedRedirect = new URL(location, currentUrl);
        } catch {
          return null;
        }

        if (
          resolvedRedirect.protocol !== "https:" ||
          resolvedRedirect.username ||
          resolvedRedirect.password ||
          (resolvedRedirect.port && resolvedRedirect.port !== "443") ||
          !isAllowedCoverHost(resolvedRedirect.hostname)
        ) {
          return null;
        }

        currentUrl = resolvedRedirect.toString();
        continue;
      }

      res = candidateRes;
      break;
    }

    if (!res || !res.ok) {
      await res?.body?.cancel().catch(() => {});
      return null;
    }

    if (isPlaceholderCacheControl(res.headers.get("cache-control"))) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    const rawLength = res.headers.get("content-length");
    if (rawLength !== null) {
      const parsedLen = Number(rawLength);
      if (
        !Number.isFinite(parsedLen) ||
        parsedLen < MIN_COVER_BYTES ||
        parsedLen > MAX_COVER_BYTES
      ) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
    }

    const bytes = await readResponseWithLimit(res, controller);
    if (!bytes) return null;

    const ext = detectImageExt(bytes);
    if (!ext) return null;

    return { bytes, ext };
  } catch {
    return null;
  }
}

export function removeBookCoverFilesSync(
  instanceId: string,
  bookId: string,
  coversRoot = defaultCoversRoot(),
): void {
  let userDir: string;
  try {
    userDir = safeResolveUnder(coversRoot, instanceId);
    // Validate bookId has no path traversal / separators
    safeResolveUnder(userDir, `${bookId}.tmp`);
  } catch {
    return;
  }

  if (!fs.existsSync(userDir)) return;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(userDir);
  } catch {
    return;
  }
  if (!stat.isDirectory()) return;

  const prefix = `${bookId}.`;
  for (const entry of fs.readdirSync(userDir)) {
    if (entry.startsWith(prefix)) {
      const target = safeResolveUnder(userDir, entry);
      try {
        if (fs.statSync(target).isFile()) {
          fs.unlinkSync(target);
        }
      } catch {
        // ignore missing/concurrent unlink
      }
    }
  }
}

export function writeCoverFileSync(
  instanceId: string,
  bookId: string,
  ext: CoverImageExt,
  bytes: Uint8Array,
  coversRoot = defaultCoversRoot(),
): string {
  const userDir = safeResolveUnder(coversRoot, instanceId);
  const filename = `${bookId}.${ext}`;
  const fullPath = safeResolveUnder(userDir, filename);

  fs.mkdirSync(userDir, { recursive: true });
  removeBookCoverFilesSync(instanceId, bookId, coversRoot);
  fs.writeFileSync(fullPath, bytes);

  return `${instanceId}/${filename}`;
}

export async function downloadCoverLocally(
  instanceId: string,
  bookId: string,
  remoteUrl?: string | null,
  options: DownloadCoverOptions = {},
): Promise<string | null> {
  const downloaded = await fetchValidatedCover(remoteUrl, options);
  if (!downloaded) return null;

  try {
    return writeCoverFileSync(
      instanceId,
      bookId,
      downloaded.ext,
      downloaded.bytes,
      options.coversRoot,
    );
  } catch {
    return null;
  }
}

function normalizeReadAtString(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoPrefix) {
    return isoPrefix[1]!;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * Arrotonda al mezzo punto più vicino e limita a 0..10: per i percorsi che non devono
 * fallire (il tool dell'agente normalizza così prima di proporre).
 */
export function clampRating(raw: number | null | undefined): number | null {
  if (raw == null || !Number.isFinite(raw)) return null;
  return Math.min(10, Math.max(0, Math.round(raw * 2) / 2));
}

function safeJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Scrive (o sostituisce) l'immagine extra di un libro: `<coversRoot>/<instanceId>/<bookId>.<kind>.<ext>`.
 * Stessa cartella della copertina, quindi `removeBookCoverFilesSync` la pulisce con le altre.
 */
export function writeGalleryImageFileSync(
  instanceId: string,
  bookId: string,
  kind: BookExtraImageKind,
  ext: CoverImageExt,
  bytes: Uint8Array,
  coversRoot = defaultCoversRoot(),
): string {
  const userDir = safeResolveUnder(coversRoot, instanceId);
  fs.mkdirSync(userDir, { recursive: true });

  // Una sola immagine per kind: le varianti con altra estensione vanno via.
  for (const otherExt of ["jpg", "png", "webp"] as const) {
    if (otherExt === ext) continue;
    const stale = safeResolveUnder(userDir, `${bookId}.${kind}.${otherExt}`);
    try {
      if (fs.existsSync(stale)) fs.unlinkSync(stale);
    } catch {
      // best-effort
    }
  }

  const filename = `${bookId}.${kind}.${ext}`;
  fs.writeFileSync(safeResolveUnder(userDir, filename), bytes);
  return `${instanceId}/${filename}`;
}

export function removeGalleryImageFileSync(
  instanceId: string,
  bookId: string,
  kind: BookExtraImageKind,
  coversRoot = defaultCoversRoot(),
): void {
  for (const ext of ["jpg", "png", "webp"] as const) {
    const target = safeResolveUnder(
      coversRoot,
      instanceId,
      `${bookId}.${kind}.${ext}`,
    );
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {
      // best-effort
    }
  }
}

function toBookItem(row: typeof books.$inferSelect): BookItem {
  const coverUrl = row.coverPath
    ? `/api/books/covers/${path.basename(row.coverPath)}`
    : null;
  const gallery: BookGalleryImage[] = [];
  if (coverUrl) gallery.push({ kind: "cover", url: coverUrl });
  for (const entry of parseGalleryEntries(row.galleryJson ?? "[]")) {
    gallery.push({ kind: entry.kind, url: bookImageUrl(row.id, entry.kind) });
  }

  return {
    id: row.id,
    externalId: row.externalId,
    isbn13: row.isbn13,
    title: row.title,
    authors: safeJsonArray(row.authorsJson),
    publishedYear: row.publishedYear,
    categories: safeJsonArray(row.categoriesJson),
    description: row.description,
    longDescription: row.longDescription,
    pages: row.pages,
    publisher: row.publisher,
    language: row.language,
    coverUrl,
    gallery,
    status: row.status,
    rating: ratingFromHalf(row.ratingHalf),
    flair: safeJsonArray(row.flairJson ?? "[]"),
    notes: row.notes,
    readAt: row.readAt,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface UpsertSyncOptions {
  resolvedCoverPath?: string | null;
  resolvedCoverExt?: CoverImageExt | null;
  /** Id scelto a monte (il nome del file copertina scaricata usa lo stesso id). */
  forcedBookId?: string;
}

export type BookSort = "recent" | "rating" | "title" | "readAt";

export interface ListBooksFilters {
  status?: BookStatus | "all";
  /** Estremi in unità API (0–10, anche con .5). */
  minRating?: number;
  maxRating?: number;
  search?: string;
  /** Filtra per etichetta (confronto senza accenti né maiuscole). */
  flair?: string;
  sort?: BookSort;
  limit?: number;
}

export function createBooksService(deps: BooksServiceDeps = {}) {
  let database = deps.db ?? defaultDb;
  const coversRoot = deps.coversRoot ?? defaultCoversRoot();
  const fetchImpl = deps.fetchImpl;

  /**
   * Esegue `fn` con tutte le query del service indirizzate sulla transazione HITL `tx`.
   *
   * `HitlTransaction` non espone `$client`/`transaction`, ma i metodi di query Drizzle sono
   * identici a quelli del db, quindi basta il cast. `fn` è rigorosamente sincrona: nessun
   * `await` può intrecciarsi con altre richieste, e il `finally` ripristina sempre il db.
   */
  function withTx<T>(tx: HitlTransaction, fn: () => T): T {
    const previous = database;
    database = tx as unknown as BooksDatabase;
    try {
      return fn();
    } finally {
      database = previous;
    }
  }

  /**
   * Ricerca + filtri della libreria: **l'unica** implementazione (i tool e le rotte passano da
   * `list`/`listSync`, non costruiscono query né rifiltrano i risultati — ticket 144).
   *
   * Soglia: una libreria personale sta nell'ordine delle centinaia di righe, quindi si resta
   * sotto la soglia documentata in `docs/spec/09-soglie-sqlite.md` §2.1 e la ricerca testuale
   * resta in memoria con `normalizeForDedupe` (accenti e maiuscole ignorati, risultati
   * equivalenti a prima). Quando i libri supereranno le 5.000 righe si riusa
   * `shouldUseFts5`/`fts5RankedIds` di `@core/db/fts` con una `books_fts(title, authors)`,
   * senza cambiare questa firma né i chiamanti.
   */
  function listSync(
    instanceId: string,
    filters?: ListBooksFilters,
  ): BookItem[] {
    const conditions = [eq(books.instanceId, instanceId)];

    if (filters?.status && filters.status !== "all") {
      conditions.push(eq(books.status, filters.status));
    }
    if (typeof filters?.minRating === "number") {
      conditions.push(
        gte(books.ratingHalf, Math.ceil(filters.minRating * 2 - 1e-9)),
      );
    }
    if (typeof filters?.maxRating === "number") {
      conditions.push(
        lte(books.ratingHalf, Math.floor(filters.maxRating * 2 + 1e-9)),
      );
    }

    const limit = Math.min(Math.max(filters?.limit ?? 500, 1), 500);
    const searchTerm = filters?.search?.trim();
    const flairTerm = filters?.flair?.trim();
    const hasSearch = Boolean(searchTerm);
    const hasFlair = Boolean(flairTerm);

    // Ordine di default dal più recente al più vecchio.
    // created_at è timestamp_ms (ms): dividere per 1000 prima di date(..., 'unixepoch').
    const recentOrder = [
      desc(
        sql`coalesce(${books.readAt}, date(${books.createdAt} / 1000, 'unixepoch'))`,
      ),
      desc(books.createdAt),
    ];
    const sort = filters?.sort ?? "recent";
    const orderBy =
      sort === "rating"
        ? [desc(sql`coalesce(${books.ratingHalf}, -1)`), ...recentOrder]
        : sort === "title"
          ? [asc(sql`lower(${books.title})`), ...recentOrder]
          : recentOrder;

    const query = database
      .select()
      .from(books)
      .where(and(...conditions))
      .orderBy(...orderBy);

    const rows = hasSearch || hasFlair ? query.all() : query.limit(limit).all();

    let mapped = rows.map(toBookItem);
    if (hasSearch) {
      const q = normalizeForDedupe(searchTerm!);
      mapped = mapped.filter(
        (b) =>
          normalizeForDedupe(b.title).includes(q) ||
          b.authors.some((a) => normalizeForDedupe(a).includes(q)),
      );
    }
    if (hasFlair) {
      const wanted = normalizeForDedupe(flairTerm!);
      mapped = mapped.filter((b) =>
        b.flair.some((f) => normalizeForDedupe(f) === wanted),
      );
    }
    if (hasSearch || hasFlair) {
      mapped = mapped.slice(0, limit);
    }

    return mapped;
  }

  function getByIdSync(instanceId: string, bookId: string): BookItem | null {
    const row = database
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .get();
    return row ? toBookItem(row) : null;
  }

  function findExistingForUpsert(
    instanceId: string,
    payload: BookUpsertPayload,
    nextDedupeKey: string,
  ): typeof books.$inferSelect | undefined {
    // 1. Ricerca per bookId
    if (payload.bookId) {
      const byId = database
        .select()
        .from(books)
        .where(and(eq(books.id, payload.bookId), eq(books.instanceId, instanceId)))
        .get();
      if (byId) return byId;
      if (payload.mode === "update") {
        throw new HitlConflictError(
          `Libro ${payload.bookId} non trovato nella libreria dell'utente.`,
        );
      }
    } else if (payload.mode === "update") {
      throw new HitlConflictError(
        "bookId obbligatorio per aggiornare un libro esistente.",
      );
    }

    // 2. Ricerca per dedupeKey
    const byDedupe = database
      .select()
      .from(books)
      .where(
        and(eq(books.instanceId, instanceId), eq(books.dedupeKey, nextDedupeKey)),
      )
      .get();
    if (byDedupe) return byDedupe;

    // 3. Ricerca per externalId (se valorizzato)
    const extId = payload.metadata.externalId?.trim();
    if (extId) {
      const byExternal = database
        .select()
        .from(books)
        .where(and(eq(books.instanceId, instanceId), eq(books.externalId, extId)))
        .get();
      if (byExternal) return byExternal;
    }

    return undefined;
  }

  function metaPages(raw: unknown): number | null {
    return typeof raw === "number" && Number.isInteger(raw) && raw >= 1
      ? raw
      : null;
  }

  function metaText(raw: unknown): string | null {
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
  }

  /** Un campo di arricchimento riempie solo un vuoto: il dato dell'utente non si tocca. */
  function fillOnly<T>(current: T | null, incoming: T | null): T | null {
    return current ?? incoming;
  }

  function upsertFromHitlSync(
    instanceId: string,
    payload: BookUpsertPayload,
    options: UpsertSyncOptions = {},
  ): BookItem {
    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    // Voto in mezzi punti (0..20): 0–10 con passi di 0,5. Fuori passo → errore, mai clamp.
    const normalizedRatingHalf =
      payload.status === "read" ? ratingToHalf(payload.rating) : null;
    const normalizedReadAt =
      payload.status === "read"
        ? (normalizeReadAtString(payload.readAt) ?? todayIso)
        : null;
    const nextDedupeKey = dedupeKey(
      payload.metadata.title,
      payload.metadata.authors,
    );

    const metaPagesValue = metaPages(payload.metadata.pageCount);
    const metaPublisher = metaText(payload.metadata.publisher);
    const metaLanguage = metaText(payload.metadata.language);
    const metaLongDescription = metaText(payload.metadata.longDescription);

    const existing = findExistingForUpsert(instanceId, payload, nextDedupeKey);
    const bookId = existing?.id ?? options.forcedBookId ?? crypto.randomUUID();

    const coverPath =
      options.resolvedCoverPath !== undefined
        ? options.resolvedCoverPath
        : options.resolvedCoverExt
          ? `${instanceId}/${bookId}.${options.resolvedCoverExt}`
          : (existing?.coverPath ?? null);

    if (existing) {
      const collidingDedupe = database
        .select({ id: books.id })
        .from(books)
        .where(
          and(
            eq(books.instanceId, instanceId),
            eq(books.dedupeKey, nextDedupeKey),
            ne(books.id, existing.id),
          ),
        )
        .get();
      if (collidingDedupe) {
        throw new HitlConflictError(
          `Esiste già un libro "${payload.metadata.title}" nella libreria.`,
        );
      }

      const nextExternalId =
        payload.metadata.externalId ?? existing.externalId ?? null;
      if (nextExternalId) {
        const collidingExt = database
          .select({ id: books.id })
          .from(books)
          .where(
            and(
              eq(books.instanceId, instanceId),
              eq(books.externalId, nextExternalId),
              ne(books.id, existing.id),
            ),
          )
          .get();
        if (collidingExt) {
          throw new HitlConflictError(
            `Esiste già un libro con externalId "${nextExternalId}" nella libreria.`,
          );
        }
      }

      const nextFlair =
        payload.flair !== undefined
          ? normalizeFlair(payload.flair)
          : safeJsonArray(existing.flairJson);

      const updated = database
        .update(books)
        .set({
          externalId: nextExternalId,
          isbn13: payload.metadata.isbn13 ?? existing.isbn13,
          title: payload.metadata.title,
          authorsJson: JSON.stringify(payload.metadata.authors),
          publishedYear:
            payload.metadata.publishedYear ?? existing.publishedYear,
          categoriesJson: JSON.stringify(
            payload.metadata.categories ?? safeJsonArray(existing.categoriesJson),
          ),
          description: payload.metadata.description ?? existing.description,
          longDescription: fillOnly(existing.longDescription, metaLongDescription),
          pages: fillOnly(existing.pages, metaPagesValue),
          publisher: fillOnly(existing.publisher, metaPublisher),
          language: fillOnly(existing.language, metaLanguage),
          flairJson: JSON.stringify(nextFlair),
          coverPath,
          dedupeKey: nextDedupeKey,
          status: payload.status,
          ratingHalf: normalizedRatingHalf,
          readAt: normalizedReadAt,
          notes: payload.notes ?? existing.notes,
          updatedAt: now,
        })
        .where(and(eq(books.id, existing.id), eq(books.instanceId, instanceId)))
        .returning()
        .get();

      return toBookItem(updated!);
    }

    const inserted = database
      .insert(books)
      .values({
        id: bookId,
        instanceId,
        externalId: payload.metadata.externalId ?? null,
        isbn13: payload.metadata.isbn13 ?? null,
        title: payload.metadata.title,
        authorsJson: JSON.stringify(payload.metadata.authors),
        publishedYear: payload.metadata.publishedYear ?? null,
        categoriesJson: JSON.stringify(payload.metadata.categories ?? []),
        description: payload.metadata.description ?? null,
        longDescription: metaLongDescription,
        pages: metaPagesValue,
        publisher: metaPublisher,
        language: metaLanguage,
        flairJson: JSON.stringify(normalizeFlair(payload.flair ?? [])),
        galleryJson: "[]",
        coverPath,
        dedupeKey: nextDedupeKey,
        status: payload.status,
        ratingHalf: normalizedRatingHalf,
        readAt: normalizedReadAt,
        notes: payload.notes ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();

    return toBookItem(inserted!);
  }


  function removeSync(
    instanceId: string,
    bookId: string,
    options: { skipFileDelete?: boolean } = {},
  ): boolean {
    const deleted = database
      .delete(books)
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .returning({ id: books.id })
      .get();

    if (!deleted) return false;

    if (!options.skipFileDelete) {
      removeBookCoverFilesSync(instanceId, bookId, coversRoot);
    }

    return true;
  }

  function patchDirectSync(
    instanceId: string,
    bookId: string,
    patch: BookPatchRequest,
  ): BookItem | null {
    const existing = database
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .get();

    if (!existing) return null;

    const todayIso = new Date().toISOString().slice(0, 10);
    const nextStatus = patch.status ?? existing.status;

    const nextRatingHalf =
      nextStatus === "read"
        ? patch.rating !== undefined
          ? ratingToHalf(patch.rating)
          : existing.ratingHalf
        : null;

    const nextReadAt =
      nextStatus === "read"
        ? patch.readAt !== undefined
          ? normalizeReadAtString(patch.readAt)
          : (existing.readAt ?? todayIso)
        : null;

    const nextPages =
      patch.pages !== undefined ? normalizePages(patch.pages) : existing.pages;
    const nextFlair =
      patch.flair !== undefined
        ? normalizeFlair(patch.flair)
        : safeJsonArray(existing.flairJson);

    const updated = database
      .update(books)
      .set({
        status: nextStatus,
        ratingHalf: nextRatingHalf,
        readAt: nextReadAt,
        notes: patch.notes !== undefined ? patch.notes : existing.notes,
        description:
          patch.description !== undefined
            ? patch.description
            : existing.description,
        longDescription:
          patch.longDescription !== undefined
            ? patch.longDescription
            : existing.longDescription,
        pages: nextPages,
        publisher:
          patch.publisher !== undefined
            ? normalizeOptionalText(patch.publisher, "publisher")
            : existing.publisher,
        language:
          patch.language !== undefined
            ? normalizeLanguage(patch.language)
            : existing.language,
        flairJson: JSON.stringify(nextFlair),
        updatedAt: new Date(),
      })
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .returning()
      .get();

    return updated ? toBookItem(updated) : null;
  }

  /**
   * Creazione diretta (`POST /api/books`), senza passare dall'agente.
   * Se esiste già un libro con la stessa dedupeKey (titolo + primo autore), lo aggiorna
   * con i campi forniti: un doppione non nasce mai da un POST ripetuto.
   */
  function createDirectSync(
    instanceId: string,
    input: BookCreateRequest,
  ): BookItem {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) {
      throw new BookValidationError("Titolo obbligatorio.");
    }
    if (input.authors !== undefined && !Array.isArray(input.authors)) {
      throw new BookValidationError("authors deve essere un elenco di stringhe.");
    }
    const authors = (input.authors ?? [])
      .map((a) => (typeof a === "string" ? a.trim() : ""))
      .filter(Boolean);

    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const nextDedupeKey = dedupeKey(title, authors);

    const existing = database
      .select()
      .from(books)
      .where(
        and(eq(books.instanceId, instanceId), eq(books.dedupeKey, nextDedupeKey)),
      )
      .get();

    const nextStatus = input.status ?? existing?.status ?? "to_read";
    const ratingInput =
      input.rating !== undefined
        ? input.rating
        : existing
          ? ratingFromHalf(existing.ratingHalf)
          : null;
    const nextRatingHalf =
      nextStatus === "read" ? ratingToHalf(ratingInput) : null;
    const nextReadAt =
      nextStatus === "read"
        ? input.readAt !== undefined
          ? normalizeReadAtString(input.readAt)
          : (existing?.readAt ?? todayIso)
        : null;
    const nextPages =
      input.pages !== undefined
        ? normalizePages(input.pages)
        : (existing?.pages ?? null);
    const nextFlair =
      input.flair !== undefined
        ? normalizeFlair(input.flair)
        : existing
          ? safeJsonArray(existing.flairJson)
          : [];
    const nextDescription =
      input.description !== undefined
        ? input.description
        : (existing?.description ?? null);
    const nextLongDescription =
      input.longDescription !== undefined
        ? input.longDescription
        : (existing?.longDescription ?? null);
    const nextPublisher =
      input.publisher !== undefined
        ? normalizeOptionalText(input.publisher, "publisher")
        : (existing?.publisher ?? null);
    const nextLanguage =
      input.language !== undefined
        ? normalizeLanguage(input.language)
        : (existing?.language ?? null);
    const nextNotes =
      input.notes !== undefined ? input.notes : (existing?.notes ?? null);
    const nextPublishedYear =
      input.publishedYear !== undefined
        ? input.publishedYear
        : (existing?.publishedYear ?? null);
    const nextIsbn13 =
      input.isbn13 !== undefined
        ? (input.isbn13 ? input.isbn13.trim() || null : null)
        : (existing?.isbn13 ?? null);

    if (existing) {
      const updated = database
        .update(books)
        .set({
          title,
          authorsJson: JSON.stringify(authors),
          publishedYear: nextPublishedYear,
          isbn13: nextIsbn13,
          status: nextStatus,
          ratingHalf: nextRatingHalf,
          readAt: nextReadAt,
          notes: nextNotes,
          description: nextDescription,
          longDescription: nextLongDescription,
          pages: nextPages,
          publisher: nextPublisher,
          language: nextLanguage,
          flairJson: JSON.stringify(nextFlair),
          updatedAt: now,
        })
        .where(and(eq(books.id, existing.id), eq(books.instanceId, instanceId)))
        .returning()
        .get();
      return toBookItem(updated!);
    }

    const inserted = database
      .insert(books)
      .values({
        id: crypto.randomUUID(),
        instanceId,
        externalId: null,
        isbn13: nextIsbn13,
        title,
        authorsJson: JSON.stringify(authors),
        publishedYear: nextPublishedYear,
        categoriesJson: "[]",
        description: nextDescription,
        longDescription: nextLongDescription,
        pages: nextPages,
        publisher: nextPublisher,
        language: nextLanguage,
        flairJson: JSON.stringify(nextFlair),
        galleryJson: "[]",
        coverPath: null,
        dedupeKey: nextDedupeKey,
        status: nextStatus,
        ratingHalf: nextRatingHalf,
        readAt: nextReadAt,
        notes: nextNotes,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    return toBookItem(inserted!);
  }

  /**
   * Aggiunge (o sostituisce) un'immagine della galleria del libro.
   * Valida tipo, magic bytes (jpeg/png/webp) e dimensione (max 5 MB): `BookValidationError`.
   */
  function addGalleryImageSync(
    instanceId: string,
    bookId: string,
    kind: BookExtraImageKind,
    bytes: Uint8Array,
  ): BookItem | null {
    if (!(EXTRA_IMAGE_KINDS as readonly string[]).includes(kind)) {
      throw new BookValidationError(
        "Tipo immagine non valido (attesi: spine, back, other).",
      );
    }
    if (bytes.byteLength === 0) {
      throw new BookValidationError("Immagine vuota.");
    }
    if (bytes.byteLength > MAX_GALLERY_IMAGE_BYTES) {
      throw new BookValidationError("Immagine troppo grande (max 5 MB).");
    }
    const ext = detectImageExt(bytes);
    if (!ext) {
      throw new BookValidationError(
        "Formato immagine non supportato (attesi: jpeg, png, webp).",
      );
    }

    const row = database
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .get();
    if (!row) return null;

    const storedPath = writeGalleryImageFileSync(
      instanceId,
      bookId,
      kind,
      ext,
      bytes,
      coversRoot,
    );
    const entries = parseGalleryEntries(row.galleryJson ?? "[]").filter(
      (e) => e.kind !== kind,
    );
    entries.push({ kind, path: storedPath });

    const updated = database
      .update(books)
      .set({ galleryJson: JSON.stringify(entries), updatedAt: new Date() })
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .returning()
      .get();
    return updated ? toBookItem(updated) : null;
  }

  function removeGalleryImageSync(
    instanceId: string,
    bookId: string,
    kind: BookExtraImageKind,
  ): BookItem | null {
    const row = database
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .get();
    if (!row) return null;

    const entries = parseGalleryEntries(row.galleryJson ?? "[]");
    const nextEntries = entries.filter((e) => e.kind !== kind);
    removeGalleryImageFileSync(instanceId, bookId, kind, coversRoot);
    if (nextEntries.length === entries.length) {
      return toBookItem(row);
    }

    const updated = database
      .update(books)
      .set({ galleryJson: JSON.stringify(nextEntries), updatedAt: new Date() })
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .returning()
      .get();
    return updated ? toBookItem(updated) : null;
  }

  /** File su disco dell'immagine richiesta (`cover` compresa), o `null` se non c'è. */
  function resolveGalleryImagePath(
    instanceId: string,
    bookId: string,
    kind: BookImageKind,
  ): string | null {
    const row = database
      .select()
      .from(books)
      .where(and(eq(books.id, bookId), eq(books.instanceId, instanceId)))
      .get();
    if (!row) return null;

    const stored =
      kind === "cover"
        ? row.coverPath
        : parseGalleryEntries(row.galleryJson ?? "[]").find(
            (e) => e.kind === kind,
          )?.path;
    if (!stored) return null;

    // Il DB conserva `<instanceId>/<file>`; in ogni caso si risolve per solo basename
    // dentro la cartella dell'istanza (nessun path traversal possibile).
    let fullPath: string;
    try {
      fullPath = safeResolveUnder(coversRoot, instanceId, path.basename(stored));
    } catch {
      return null;
    }
    const ext = path.extname(fullPath).toLowerCase();
    if (!ALLOWED_COVER_FILE_EXTS.has(ext)) return null;
    try {
      if (!fs.existsSync(fullPath)) return null;
      if (!fs.statSync(fullPath).isFile()) return null;
      return fullPath;
    } catch {
      return null;
    }
  }

  return {
    dedupeKey,
    coversRoot,
    withTx,

    async list(
      instanceId: string,
      filters?: ListBooksFilters,
    ): Promise<BookItem[]> {
      return listSync(instanceId, filters);
    },

    /**
     * Le righe **per un widget**, non per l'app.
     *
     * `BookItem` è il dominio: `authors` è un array (in una tabella esce vuoto) e `status` è
     * `read`/`to_read` (l'agente non può tradurlo dentro lo spec: non ha una mappa). Qui il
     * plugin fa la traduzione che gli appartiene — è lui che sa come si chiama uno stato in
     * italiano — e il modello si limita a mostrare i campi.
     */
    async widgetRows(instanceId: string): Promise<
      Array<{
        title: string;
        author: string;
        year: string;
        status: string;
        rating: string;
        readOn: string;
      }>
    > {
      const etichette: Record<string, string> = { read: "letto", to_read: "da leggere" };
      return listSync(instanceId)
        .slice()
        .sort((a, b) => (b.readAt ?? "").localeCompare(a.readAt ?? ""))
        .map((b) => ({
          title: b.title,
          author: b.authors.join(", "),
          year: b.publishedYear ? String(b.publishedYear) : "—",
          status: etichette[b.status] ?? b.status,
          rating: b.rating === null ? "—" : String(b.rating),
          readOn: b.readAt ?? "—",
        }));
    },

    /**
     * I numeri che l'agente chiede sempre, calcolati dove stanno i dati.
     *
     * `avgRating` è la media dei voti **presenti**: un libro letto senza voto non conta come
     * zero, altrimenti la media racconta una storia che non è quella dei voti dati.
     */
    async stats(instanceId: string): Promise<{
      total: number;
      read: number;
      toRead: number;
      avgRating: number | null;
      ratedCount: number;
    }> {
      const libri = listSync(instanceId);
      const letti = libri.filter((b) => b.status === "read");
      const voti = letti
        .map((b) => b.rating)
        .filter((v): v is number => typeof v === "number");
      const somma = voti.reduce((acc, v) => acc + v, 0);
      return {
        total: libri.length,
        read: letti.length,
        toRead: libri.length - letti.length,
        avgRating: voti.length ? Math.round((somma / voti.length) * 10) / 10 : null,
        ratedCount: voti.length,
      };
    },

    listSync,

    async getById(instanceId: string, bookId: string): Promise<BookItem | null> {
      return getByIdSync(instanceId, bookId);
    },

    getByIdSync,

    upsertFromHitlSync,

    async upsertFromHitl(
      instanceId: string,
      payload: BookUpsertPayload,
    ): Promise<BookItem> {
      const nextDedupeKey = dedupeKey(
        payload.metadata.title,
        payload.metadata.authors,
      );
      const existing = findExistingForUpsert(instanceId, payload, nextDedupeKey);
      const targetBookId = existing?.id ?? crypto.randomUUID();
      const downloadedPath = await downloadCoverLocally(
        instanceId,
        targetBookId,
        payload.metadata.coverUrl,
        { fetchImpl, coversRoot },
      );

      return upsertFromHitlSync(instanceId, payload, {
        resolvedCoverPath: downloadedPath ?? existing?.coverPath ?? null,
        forcedBookId: existing ? undefined : targetBookId,
      });
    },

    patchDirectSync,

    async patchDirect(
      instanceId: string,
      bookId: string,
      patch: BookPatchRequest,
    ): Promise<BookItem | null> {
      return patchDirectSync(instanceId, bookId, patch);
    },

    createDirectSync,

    async createDirect(
      instanceId: string,
      input: BookCreateRequest,
    ): Promise<BookItem> {
      return createDirectSync(instanceId, input);
    },

    addGalleryImageSync,

    async addGalleryImage(
      instanceId: string,
      bookId: string,
      kind: BookExtraImageKind,
      bytes: Uint8Array,
    ): Promise<BookItem | null> {
      return addGalleryImageSync(instanceId, bookId, kind, bytes);
    },

    removeGalleryImageSync,

    async removeGalleryImage(
      instanceId: string,
      bookId: string,
      kind: BookExtraImageKind,
    ): Promise<BookItem | null> {
      return removeGalleryImageSync(instanceId, bookId, kind);
    },

    resolveGalleryImagePath,

    removeSync,

    async remove(instanceId: string, bookId: string): Promise<boolean> {
      return removeSync(instanceId, bookId);
    },

    resolveCoverFilePath(instanceId: string, filename: string): string | null {
      let fullPath: string;
      try {
        fullPath = safeResolveUnder(coversRoot, instanceId, filename);
      } catch (err) {
        if (err instanceof InvalidPathSegmentError) {
          return null;
        }
        return null;
      }

      const ext = path.extname(fullPath).toLowerCase();
      if (!ALLOWED_COVER_FILE_EXTS.has(ext)) {
        return null;
      }

      try {
        if (!fs.existsSync(fullPath)) return null;
        if (!fs.statSync(fullPath).isFile()) return null;
        return fullPath;
      } catch {
        return null;
      }
    },
  };
}

export type BooksService = ReturnType<typeof createBooksService>;

export const booksService = createBooksService();
