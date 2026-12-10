import type {
  BookEditionCandidate,
  BookItem,
  BookStatus,
  BookUpsertPayload,
  BookUpsertResult,
} from "@personal-os/shared/books";
import { t } from "@/core/i18n/strings.it";

export type RatingFilter = "all" | "9-10" | "7-8" | "1-6" | "unrated";
export type SortMode = "recent" | "rating";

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

export function computeLibraryCounts(books: readonly BookItem[]): {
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
  if (filter === "7-8") return rating !== null && rating >= 7 && rating <= 8;
  if (filter === "1-6") return rating !== null && rating <= 6;
  return rating === null;
}

export function filterAndSortBooks(
  books: readonly BookItem[],
  options: {
    status: BookStatus;
    search: string;
    ratingFilter: RatingFilter;
    sortMode: SortMode;
  },
): BookItem[] {
  const q = options.search.trim().toLowerCase();

  const filtered = books.filter((book) => {
    if (book.status !== options.status) return false;

    if (q) {
      const haystack = `${book.title} ${book.authors.join(" ")}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    if (options.status === "read") {
      return matchesRatingFilter(book.rating, options.ratingFilter);
    }

    return true;
  });

  if (options.status === "read" && options.sortMode === "rating") {
    return [...filtered].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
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

export function buildSimilarBooksPrompt(
  book: Pick<BookItem, "title" | "authors">,
): string {
  const authorText =
    book.authors.length > 0 ? ` di ${book.authors.join(", ")}` : "";
  return `Consigliami 3 libri simili a "${book.title}"${authorText}.`;
}
