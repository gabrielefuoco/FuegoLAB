import type {
  BookEditionCandidate,
  BookItem,
  BookPatchRequest,
  BookStatus,
  BookUpsertPayload,
  BookUpsertResult,
} from "@fuegolab/shared/books";
import { t } from "@/core/i18n/strings.it";

export type BookGalleryKind = "cover" | "spine" | "back" | "other";

export interface BookGalleryItem {
  kind: BookGalleryKind;
  url: string;
}

/**
 * Estensione locale del DTO libro con i campi aggiunti dal backend (voto 0–10 a passi 0,5,
 * pagine, editore, lingua, trama lunga, flair e galleria immagini). Tutto opzionale così i
 * record precedenti o i test minimi continuano a funzionare senza rotture.
 */
export type BookViewItem = BookItem;

export type BookViewPatchRequest = BookPatchRequest;

export type RatingFilter = "all" | "9-10" | "7-8" | "1-6" | "unrated";
export type SortMode = "recent" | "rating" | "title";

export const RATING_FILTER_OPTIONS: readonly {
  id: RatingFilter;
  label: string;
}[] = [
  { id: "all", label: t("books.ratingAll") },
  { id: "9-10", label: t("books.ratingHigh") },
  { id: "7-8", label: t("books.ratingMid") },
  { id: "1-6", label: t("books.ratingLow") },
  { id: "unrated", label: t("books.ratingUnrated") },
];

export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function formatReadDate(iso: string | null): string {
  if (!iso) return "";
  const match = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return iso;
  }
  return new Intl.DateTimeFormat("it-IT", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

export interface StarBreakdown {
  full: number;
  half: boolean;
  empty: number;
}

/**
 * Converte un voto 0–10 (passi 0,5) in 5 stelle con mezze stelle (es. 8,5 → 4 piene + mezza).
 */
export function computeStars(rating: number | null): StarBreakdown {
  if (rating === null || !Number.isFinite(rating) || rating <= 0) {
    return { full: 0, half: false, empty: 5 };
  }
  const clamped = Math.min(10, Math.max(0, rating));
  const halfSteps = Math.round(clamped);
  const full = Math.floor(halfSteps / 2);
  const half = halfSteps % 2 === 1;
  const empty = Math.max(0, 5 - full - (half ? 1 : 0));
  return { full, half, empty };
}

/** Formatta il voto in italiano (es. `8.5` → `"8,5"`, `10` → `"10"`, `null` → `"--"`). */
export function formatRating(rating: number | null): string {
  if (rating === null || !Number.isFinite(rating)) return "--";
  const rounded = Math.round(rating * 2) / 2;
  return Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace(".", ",");
}

/**
 * Normalizza un genere/categoria in lettura (D15):
 * prende solo la prima voce prima di `/`, elimina spazi e converte in minuscolo.
 */
export function normalizeGenre(raw: string): string {
  const first = raw.split("/")[0] ?? "";
  return first.trim().toLowerCase();
}

/** Generi effettivi del libro normalizzati (usa `flair` se presente, altrimenti `categories`). */
export function getBookFlair(book: Pick<BookViewItem, "flair" | "categories">): string[] {
  const source = Array.isArray(book.flair) && book.flair.length > 0 ? book.flair : book.categories;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of source) {
    const normalized = normalizeGenre(item);
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

/** Raccoglie i flair distinti per lo stato attivo, ordinati per frequenza e poi alfabetico. */
export function collectLibraryFlairs(
  books: readonly BookViewItem[],
  status: BookStatus,
): string[] {
  const counts = new Map<string, number>();
  for (const book of books) {
    if (book.status !== status) continue;
    for (const flair of getBookFlair(book)) {
      counts.set(flair, (counts.get(flair) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "it", { sensitivity: "base" }))
    .map(([label]) => label);
}

export interface BookGallerySlot {
  key: string;
  kind: BookGalleryKind;
  label: string;
  url: string | null;
}

export function resolveBookGallerySlots(book: BookViewItem): BookGallerySlot[] {
  const gallery = Array.isArray(book.gallery) ? book.gallery : [];
  const coverUrl =
    gallery.find((item) => item.kind === "cover")?.url ?? book.coverUrl ?? null;
  const spineUrl = gallery.find((item) => item.kind === "spine")?.url ?? null;
  const backUrl = gallery.find((item) => item.kind === "back")?.url ?? null;
  const others = gallery.filter((item) => item.kind === "other");

  return [
    { key: "cover", kind: "cover", label: t("books.galleryCover"), url: coverUrl },
    { key: "spine", kind: "spine", label: t("books.gallerySpine"), url: spineUrl },
    { key: "back", kind: "back", label: t("books.galleryBack"), url: backUrl },
    ...others.map((item, idx) => ({
      key: `other-${idx}`,
      kind: "other" as const,
      label: t("books.galleryOther"),
      url: item.url,
    })),
  ];
}

function editionIdentity(edition: BookEditionCandidate): string {
  const ext = edition.externalId?.trim();
  if (ext) return `ext:${ext}`;
  const isbn = edition.isbn13?.trim();
  if (isbn) return `isbn:${isbn}`;
  return `meta:${edition.title.trim().toLowerCase()}|${edition.authors.join(",").toLowerCase()}|${edition.publishedYear ?? ""}`;
}

export function applyEditionToDraft(
  draft: BookUpsertPayload,
  chosen: BookEditionCandidate,
): Pick<BookUpsertPayload, "metadata" | "alternatives"> {
  const previous = draft.metadata;
  const chosenKey = editionIdentity(chosen);
  const previousKey = editionIdentity(previous);
  const existingAlternatives = draft.alternatives ?? [];

  const filtered = existingAlternatives.filter(
    (alt) => alt !== chosen && editionIdentity(alt) !== chosenKey,
  );

  const nextAlternatives =
    previousKey !== chosenKey &&
    !filtered.some((alt) => editionIdentity(alt) === previousKey)
      ? [previous, ...filtered]
      : filtered;

  return {
    metadata: {
      ...previous,
      ...chosen,
      description: chosen.description ?? previous.description,
      categories: chosen.categories?.length
        ? chosen.categories
        : previous.categories,
    },
    alternatives: nextAlternatives,
  };
}

export function computeLibraryCounts(books: readonly BookViewItem[]): {
  read: number;
  toRead: number;
} {
  let read = 0;
  let toRead = 0;
  for (const b of books) {
    if (b.status === "read") read++;
    else toRead++;
  }
  return { read, toRead };
}

export function matchesRatingFilter(
  rating: number | null,
  filter: RatingFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "9-10") return rating !== null && rating >= 9;
  if (filter === "7-8") return rating !== null && rating >= 7 && rating < 9;
  if (filter === "1-6") return rating !== null && rating < 7;
  return rating === null;
}

export function filterAndSortBooks(
  books: readonly BookViewItem[],
  options: {
    status: BookStatus;
    search: string;
    ratingFilter: RatingFilter;
    sortMode: SortMode;
    flairFilter?: string | null;
  },
): BookViewItem[] {
  const q = options.search.trim().toLowerCase();
  const flairFilter = options.flairFilter ? normalizeGenre(options.flairFilter) || null : null;

  const filtered = books.filter((book) => {
    if (book.status !== options.status) return false;

    if (q) {
      const haystack = `${book.title} ${book.authors.join(" ")}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    if (flairFilter && !getBookFlair(book).includes(flairFilter)) {
      return false;
    }

    if (options.status === "read") {
      return matchesRatingFilter(book.rating, options.ratingFilter);
    }

    return true;
  });

  if (options.status === "read" && options.sortMode === "rating") {
    return [...filtered].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
  }

  if (options.sortMode === "title") {
    return [...filtered].sort((a, b) =>
      a.title.localeCompare(b.title, "it", { sensitivity: "base" }),
    );
  }

  return filtered;
}

export function parseBookUpsertResult(result: unknown): BookUpsertResult | null {
  if (typeof result !== "object" || result === null) return null;
  const record = result as Record<string, unknown>;
  if (
    typeof record.bookId !== "string" ||
    typeof record.title !== "string" ||
    (record.status !== "read" && record.status !== "to_read")
  ) {
    return null;
  }
  const rating =
    typeof record.rating === "number" && Number.isFinite(record.rating)
      ? record.rating
      : record.rating === null
        ? null
        : null;
  return {
    bookId: record.bookId,
    title: record.title,
    status: record.status,
    rating,
  };
}
