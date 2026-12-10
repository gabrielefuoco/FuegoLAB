import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownWideNarrow, Search, X } from "lucide-react";
import type { BookItem, BookStatus } from "@personal-os/shared/books";
import { t } from "@/core/i18n/strings.it";
import { Chip, cn, ListRow, SegmentedControl } from "@/core/ui";
import {
  computeLibraryCounts,
  filterAndSortBooks,
  formatReadDate,
  RATING_FILTER_OPTIONS,
  type RatingFilter,
  type SortMode,
} from "../bookUtils";
import { BookCoverThumb } from "../hitl/bookHitlRenderers";

export const BOOKS_LIBRARY_QUERY_KEY = ["books", "library"] as const;

export async function fetchBooksLibrary(): Promise<BookItem[]> {
  const res = await fetch("/api/books", { credentials: "include" });
  if (!res.ok) {
    throw new Error(t("books.loadLibraryError", { status: res.status }));
  }
  return res.json();
}

export interface LibraryViewProps {
  onSelectBook: (book: BookItem) => void;
}

export function LibraryView({ onSelectBook }: LibraryViewProps) {
  const [statusTab, setStatusTab] = useState<BookStatus>("read");
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");

  const {
    data: books = [],
    isLoading,
    isError,
    refetch,
  } = useQuery<BookItem[]>({
    queryKey: BOOKS_LIBRARY_QUERY_KEY,
    queryFn: fetchBooksLibrary,
  });

  const counts = useMemo(() => computeLibraryCounts(books), [books]);

  const filteredBooks = useMemo(
    () =>
      filterAndSortBooks(books, {
        status: statusTab,
        search,
        ratingFilter,
        sortMode,
      }),
    [books, statusTab, search, ratingFilter, sortMode],
  );

  const hasActiveFilters =
    search.trim().length > 0 ||
    (statusTab === "read" && ratingFilter !== "all");

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {/* Header fisso */}
      <header className="shrink-0 space-y-2.5 border-b border-subtle bg-surface px-4 py-3">
        <SegmentedControl
          fullWidth
          ariaLabel={t("books.statusAria")}
          className="bg-canvas"
          value={statusTab}
          onChange={setStatusTab}
          options={[
            { value: "read", label: t("books.tabRead"), count: counts.read },
            {
              value: "to_read",
              label: t("books.tabToRead"),
              count: counts.toRead,
            },
          ]}
        />

        {/* Ricerca istantanea */}
        <div className="flex items-center gap-2 rounded-lg border border-subtle bg-canvas px-2.5 py-1.5 focus-within:border-strong">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("books.searchPlaceholder")}
            aria-label={t("books.searchAria")}
            className="w-full bg-transparent text-xs text-primary placeholder:text-muted focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label={t("books.clearSearchAria")}
              className="text-muted hover:text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Chip filtri voto + toggle ordinamento (solo su Letti) */}
        {statusTab === "read" && (
          <div className="flex items-center gap-2">
            <div className="no-scrollbar flex flex-1 gap-1.5 overflow-x-auto">
              {RATING_FILTER_OPTIONS.map((chip) => (
                <Chip
                  key={chip.id}
                  size="sm"
                  active={ratingFilter === chip.id}
                  onClick={() => setRatingFilter(chip.id)}
                  className={cn(ratingFilter !== chip.id && "bg-canvas")}
                >
                  {chip.label}
                </Chip>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                setSortMode((m) => (m === "recent" ? "rating" : "recent"))
              }
              title={t("books.sortTitle")}
              aria-label={t("books.sortAria", {
                mode:
                  sortMode === "recent"
                    ? t("books.sortRecent")
                    : t("books.sortRating"),
              })}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-subtle bg-canvas px-2.5 py-1 text-[11px] font-medium text-secondary transition-colors hover:border-strong hover:text-primary"
            >
              <ArrowDownWideNarrow className="h-3 w-3 text-accent" />
              {sortMode === "recent"
                ? t("books.sortRecent")
                : t("books.sortRating")}
            </button>
          </div>
        )}
      </header>

      {/* Elenco piatto (zero card annidate, solo hairline) */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="px-4 py-10 text-center text-xs text-muted">
            {t("books.loadingLibrary")}
          </div>
        ) : isError ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-secondary">{t("books.loadError")}</p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="mt-2 text-xs font-medium text-accent hover:underline"
            >
              {t("common.retry")}
            </button>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-secondary">
              {hasActiveFilters
                ? t("books.emptyFiltered")
                : statusTab === "read"
                  ? t("books.emptyRead")
                  : t("books.emptyToRead")}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setRatingFilter("all");
                  }}
                  className="font-medium text-accent hover:underline"
                >
                  {t("books.resetFilters")}
                </button>
              ) : statusTab === "read" ? (
                t("books.emptyReadHint")
              ) : (
                t("books.emptyToReadHint")
              )}
            </p>
          </div>
        ) : (
          <div className="lg:grid lg:grid-cols-2">
            {filteredBooks.map((book) => (
              <ListRow
                key={book.id}
                onClick={() => onSelectBook(book)}
                className="lg:odd:border-r lg:odd:border-subtle"
              >
                <BookCoverThumb
                  src={book.coverUrl}
                  title={book.title}
                  sizeClass="h-14 w-10"
                  iconClass="h-4 w-4"
                />

                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-primary">
                    {book.title}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-secondary">
                    {book.authors.join(", ") || t("books.unknownAuthor")}
                  </div>
                  {book.status === "read" && book.readAt && (
                    <div className="mt-0.5 text-[11px] capitalize text-muted">
                      {formatReadDate(book.readAt)}
                    </div>
                  )}
                </div>

                {book.status === "read" && (
                  <div className="shrink-0">
                    {book.rating !== null ? (
                      <span className="inline-flex items-baseline rounded-md bg-accent-soft px-2 py-1 text-xs font-semibold tabular-nums text-accent">
                        {book.rating}
                        <span className="ml-0.5 text-[10px] font-normal opacity-75">
                          {t("books.ratingOutOfTen")}
                        </span>
                      </span>
                    ) : (
                      <span className="text-xs text-muted">--</span>
                    )}
                  </div>
                )}
              </ListRow>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
