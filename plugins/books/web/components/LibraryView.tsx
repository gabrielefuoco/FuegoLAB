import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownWideNarrow, Search, X } from "lucide-react";
import type { BookItem, BookStatus } from "@fuegolab/shared/books";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { Chip, ListRow, SegmentedControl } from "@/core/ui";
import {
  computeLibraryCounts,
  filterAndSortBooks,
  formatReadDate,
  RATING_FILTER_OPTIONS,
  type RatingFilter,
  type SortMode,
} from "../bookUtils";
import { BookCoverThumb } from "../hitl/bookHitlRenderers";
import { booksLibraryKey, fetchBooksLibrary } from "../booksApi";

export interface LibraryViewProps {
  onSelectBook: (book: BookItem) => void;
}

export function LibraryView({ onSelectBook }: LibraryViewProps) {
  const userId = useCurrentUserId();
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
    queryKey: booksLibraryKey(userId),
    queryFn: fetchBooksLibrary,
    ...volatileQueryOptions,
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
    <div className="flex h-full min-h-0 flex-col bg-surface">
      {/* Header fisso: stile coerente col composer (capsule, zero bordi netti, ombra soffice) */}
      <header className="relative z-10 shrink-0 space-y-2.5 bg-surface px-4 pb-3 pt-1 shadow-[var(--ui-bar-shadow)]">
        <SegmentedControl
          fullWidth
          ariaLabel={t("books.statusAria")}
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

        {/* Ricerca istantanea (capsula stile composer con alone dell'accento al focus) */}
        <div className="flex items-center gap-2 rounded-full bg-surface px-3.5 py-2 shadow-[var(--shadow-soft)] ring-1 ring-[var(--border-subtle)] transition-shadow focus-within:shadow-[0_0_0_4px_var(--composer-focus-glow),var(--shadow-lift)] focus-within:ring-2 focus-within:ring-[var(--composer-focus-ring)]">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("books.searchPlaceholder")}
            aria-label={t("books.searchAria")}
            className="w-full bg-transparent text-meta text-primary placeholder:text-muted outline-none focus:outline-none focus-visible:outline-none!"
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
            <div className="no-scrollbar flex flex-1 gap-1.5 overflow-x-auto py-0.5">
              {RATING_FILTER_OPTIONS.map((chip) => (
                <Chip
                  key={chip.id}
                  size="sm"
                  active={ratingFilter === chip.id}
                  onClick={() => setRatingFilter(chip.id)}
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
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-elevated px-3 py-1 text-micro font-medium text-secondary shadow-[var(--shadow-soft)] transition-colors hover:text-primary"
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
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="px-4 py-10 text-center text-meta text-muted">
            {t("books.loadingLibrary")}
          </div>
        ) : isError ? (
          <div className="px-6 py-12 text-center">
            <p className="text-body text-secondary">{t("books.loadError")}</p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="mt-2 text-meta font-medium text-accent hover:underline"
            >
              {t("common.retry")}
            </button>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-body text-secondary">
              {hasActiveFilters
                ? t("books.emptyFiltered")
                : statusTab === "read"
                  ? t("books.emptyRead")
                  : t("books.emptyToRead")}
            </p>
            <p className="mt-1.5 text-meta leading-relaxed text-muted">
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
          /* Due colonne quando **c'è spazio**, non quando la finestra è larga: con il pannello
             affiancato a 420px i titoli diventavano «Fondazio…». `@container` misura il
             contenitore, quindi il pannello a tutta larghezza torna a due colonne da solo. */
          <div className="@container grid grid-cols-1 @[34rem]:grid-cols-2">
            {filteredBooks.map((book) => (
              <ListRow
                key={book.id}
                onClick={() => onSelectBook(book)}
                className="@[34rem]:odd:border-r @[34rem]:odd:border-subtle"
              >
                <BookCoverThumb
                  src={book.coverUrl}
                  title={book.title}
                  sizeClass="h-14 w-10"
                  iconClass="h-4 w-4"
                />

                <div className="min-w-0 flex-1">
                  <div className="truncate text-body font-medium text-primary">
                    {book.title}
                  </div>
                  <div className="mt-0.5 truncate text-meta text-secondary">
                    {book.authors.join(", ") || t("books.unknownAuthor")}
                  </div>
                  {book.status === "read" && book.readAt && (
                    <div className="mt-0.5 text-micro capitalize text-muted">
                      {formatReadDate(book.readAt)}
                    </div>
                  )}
                </div>

                {book.status === "read" && (
                  <div className="shrink-0">
                    {book.rating !== null ? (
                      <span className="inline-flex items-baseline rounded-control bg-accent-soft px-2 py-1 text-meta font-semibold tabular-nums text-accent">
                        {book.rating}
                        <span className="ml-0.5 text-micro font-normal opacity-75">
                          {t("books.ratingOutOfTen")}
                        </span>
                      </span>
                    ) : (
                      <span className="text-meta text-muted">--</span>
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
