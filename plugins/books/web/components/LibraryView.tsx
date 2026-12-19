import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownWideNarrow } from "lucide-react";
import type { BookStatus } from "@fuegolab/shared/books";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import {
  Chip,
  QueryRetryState,
  SearchField,
  SegmentedControl,
  Tooltip,
  cn,
  useChangedAfterMount,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import {
  collectLibraryFlairs,
  computeLibraryCounts,
  filterAndSortBooks,
  getBookFlair,
  RATING_FILTER_OPTIONS,
  type BookViewItem,
  type RatingFilter,
  type SortMode,
} from "../bookUtils";
import { BookCoverThumb } from "../hitl/bookHitlRenderers";
import { booksLibraryKey, fetchBooksLibrary } from "../booksApi";
import { StarRating } from "./StarRating";

export interface LibraryViewProps {
  onSelectBook: (book: BookViewItem) => void;
}

function nextSortMode(current: SortMode, status: BookStatus): SortMode {
  if (status === "to_read") {
    return current === "recent" ? "title" : "recent";
  }
  if (current === "recent") return "rating";
  if (current === "rating") return "title";
  return "recent";
}

function sortLabel(mode: SortMode): string {
  if (mode === "rating") return t("books.sortRating");
  if (mode === "title") return t("books.sortByTitle");
  return t("books.sortRecent");
}

export function LibraryView({ onSelectBook }: LibraryViewProps) {
  const userId = useCurrentUserId();
  const [statusTab, setStatusTab] = useState<BookStatus>("read");
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [flairFilter, setFlairFilter] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const tabAnimated = useChangedAfterMount(statusTab);

  const {
    data: books = [],
    isLoading,
    isError,
    refetch,
  } = useQuery<BookViewItem[]>({
    queryKey: booksLibraryKey(userId),
    queryFn: fetchBooksLibrary,
    ...volatileQueryOptions,
  });

  const counts = useMemo(() => computeLibraryCounts(books), [books]);
  const availableFlairs = useMemo(
    () => collectLibraryFlairs(books, statusTab),
    [books, statusTab],
  );
  const effectiveFlair =
    flairFilter && availableFlairs.includes(flairFilter) ? flairFilter : null;

  const effectiveSortMode: SortMode =
    statusTab === "to_read" && sortMode === "rating" ? "recent" : sortMode;

  const filteredBooks = useMemo(
    () =>
      filterAndSortBooks(books, {
        status: statusTab,
        search,
        ratingFilter,
        sortMode: effectiveSortMode,
        flairFilter: effectiveFlair,
      }),
    [books, statusTab, search, ratingFilter, effectiveSortMode, effectiveFlair],
  );

  const hasActiveFilters =
    search.trim().length > 0 ||
    effectiveFlair !== null ||
    (statusTab === "read" && ratingFilter !== "all");

  const activeSortText = sortLabel(effectiveSortMode);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {/* Testata con conteggi, ricerca, filtri voto/flair e ordinamento */}
      <header className="relative z-10 shrink-0 space-y-2.5 bg-canvas px-4 pb-3 pt-2 shadow-[var(--ui-bar-shadow)]">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-title font-medium text-primary">
            {statusTab === "read" ? t("books.tabRead") : t("books.tabToRead")}
          </h2>
          <p className="text-meta tabular-nums text-muted">
            {t("books.countsSummary", { read: counts.read, toRead: counts.toRead })}
          </p>
        </div>

        <SearchField
          variant="pill"
          value={search}
          onChange={setSearch}
          placeholder={t("books.searchPlaceholder")}
          ariaLabel={t("books.searchAria")}
          clearAriaLabel={t("books.clearSearchAria")}
        />

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            size="sm"
            ariaLabel={t("books.statusAria")}
            value={statusTab}
            onChange={(next) => {
              setStatusTab(next);
              setFlairFilter(null);
            }}
            options={[
              { value: "read", label: t("books.tabRead") },
              { value: "to_read", label: t("books.tabToRead") },
            ]}
          />

          <Tooltip label={t("books.sortTitle")} side="top">
            <button
              type="button"
              onClick={() => setSortMode((m) => nextSortMode(m, statusTab))}
              aria-label={t("books.sortAria", { mode: activeSortText })}
              className="tap-target ml-auto inline-flex shrink-0 items-center gap-1 rounded-pill bg-surface px-3 py-1 text-micro font-medium text-secondary shadow-soft ring-1 ring-subtle transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-primary active:scale-[0.98]"
            >
              <ArrowDownWideNarrow className="h-3 w-3 text-accent" aria-hidden="true" />
              {t("books.sortPill", { mode: activeSortText })}
            </button>
          </Tooltip>
        </div>

        {statusTab === "read" && (
          <div className="flex flex-wrap gap-1.5">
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
        )}

        {availableFlairs.length > 0 && (
          <div
            role="group"
            aria-label={t("books.flairFilterAria")}
            className="scroll-slim -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5"
          >
            {availableFlairs.map((flair) => (
              <Chip
                key={flair}
                size="sm"
                tone="accent"
                active={effectiveFlair === flair}
                onClick={() =>
                  setFlairFilter((prev) => (prev === flair ? null : flair))
                }
              >
                {flair}
              </Chip>
            ))}
          </div>
        )}
      </header>

      {/* Griglia card (1 colonna su stretto, 2 colonne da >=544px del contenitore) */}
      <div className="scroll-slim min-h-0 flex-1 overflow-y-auto p-4">
        {isLoading ? (
          <div
            role="status"
            aria-label={t("books.loadingLibrary")}
            className="@container grid grid-cols-1 gap-3 @[34rem]:grid-cols-2"
          >
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="flex gap-3 rounded-card bg-surface p-3 shadow-soft"
              >
                <Skeleton className="h-[92px] w-[60px] shrink-0 rounded-control" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-3 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : isError ? (
          <QueryRetryState
            message={t("books.loadError")}
            onRetry={() => void refetch()}
          />
        ) : filteredBooks.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-body text-secondary">
              {hasActiveFilters
                ? t("books.emptyFiltered")
                : statusTab === "read"
                  ? t("books.emptyRead")
                  : t("books.emptyToRead")}
            </p>
            <p className="mt-2 text-meta text-muted">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setRatingFilter("all");
                    setFlairFilter(null);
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
          <div
            key={statusTab}
            className={cn(
              "@container grid grid-cols-1 gap-3 @[34rem]:grid-cols-2",
              tabAnimated && "motion-rise-fast",
            )}
          >
            {filteredBooks.map((book) => {
              const flairs = getBookFlair(book);
              const synopsis =
                book.longDescription?.trim() || book.description?.trim() || "";
              const authorLine = [
                book.authors.join(", ") || t("books.unknownAuthor"),
                book.publishedYear ? String(book.publishedYear) : null,
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => onSelectBook(book)}
                  className="motion-card-lift flex w-full gap-3 rounded-card bg-surface p-3 text-left shadow-soft ring-1 ring-subtle"
                >
                  <BookCoverThumb
                    src={book.coverUrl}
                    title={book.title}
                    sizeClass="h-[92px] w-[60px]"
                    iconClass="h-5 w-5"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-body font-medium leading-snug text-primary">
                      {book.title}
                    </div>
                    <div className="mt-0.5 truncate text-meta text-secondary">
                      {authorLine}
                    </div>

                    {book.status === "read" && (
                      <div className="mt-1.5">
                        {book.rating !== null ? (
                          <StarRating rating={book.rating} size="sm" showNumber />
                        ) : (
                          <span className="text-micro text-muted">
                            {t("books.ratingUnrated")}
                          </span>
                        )}
                      </div>
                    )}

                    {synopsis.length > 0 && (
                      <p className="mt-1.5 line-clamp-2 text-meta text-muted">
                        {synopsis}
                      </p>
                    )}

                    {flairs.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {flairs.slice(0, 4).map((flair) => (
                          <Chip key={flair} size="sm">
                            {flair}
                          </Chip>
                        ))}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
