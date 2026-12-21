import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LayoutGrid, List } from "lucide-react";
import type { BookStatus } from "@fuegolab/shared/books";
import { useCurrentUserId, volatileQueryOptions } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import {
  CollectionView,
  IconButton,
  QueryRetryState,
  cn,
  useChangedAfterMount,
  type CollectionViewMode,
  type FilterGroup,
  type FilterValues,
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
  formatRating,
} from "../bookUtils";
import { BookCoverThumb } from "../hitl/bookHitlRenderers";
import { booksLibraryKey, fetchBooksLibrary } from "../booksApi";
import { StarRating } from "./StarRating";

export interface LibraryViewProps {
  onSelectBook: (book: BookViewItem) => void;
}

const VIEW_MODE_KEY_PREFIX = "fuegolab:books-view:";

function readStoredViewMode(userId: string): CollectionViewMode {
  if (typeof window === "undefined") return "grid";
  try {
    const raw = window.localStorage.getItem(`${VIEW_MODE_KEY_PREFIX}${userId}`);
    return raw === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

function writeStoredViewMode(userId: string, mode: CollectionViewMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${VIEW_MODE_KEY_PREFIX}${userId}`, mode);
  } catch {
    // localStorage non disponibile (es. privacy mode): nessun errore bloccante.
  }
}

function parseRatingFilter(raw: FilterValues[string]): RatingFilter {
  if (raw === "9-10" || raw === "7-8" || raw === "1-6" || raw === "unrated") {
    return raw;
  }
  return "all";
}

function parseSortMode(raw: FilterValues[string]): SortMode {
  if (raw === "rating" || raw === "title") return raw;
  return "recent";
}

export function LibraryView({ onSelectBook }: LibraryViewProps) {
  const userId = useCurrentUserId();
  const [statusTab, setStatusTab] = useState<BookStatus>("read");
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [flairFilter, setFlairFilter] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [viewMode, setViewMode] = useState<CollectionViewMode>(() =>
    readStoredViewMode(userId),
  );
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

  const activeFilterCount =
    (statusTab === "read" && ratingFilter !== "all" ? 1 : 0) +
    (effectiveFlair !== null ? 1 : 0) +
    (effectiveSortMode !== "recent" ? 1 : 0);

  const hasActiveFilters = search.trim().length > 0 || activeFilterCount > 0;

  const filterGroups = useMemo<FilterGroup[]>(() => {
    const groups: FilterGroup[] = [];

    if (statusTab === "read") {
      groups.push({
        id: "rating",
        label: t("books.ratingLabel"),
        kind: "rating",
        multiple: false,
        options: RATING_FILTER_OPTIONS.map((opt) => ({
          value: opt.id,
          label: opt.label,
        })),
      });
    }

    if (availableFlairs.length > 0) {
      groups.push({
        id: "genre",
        label: t("books.genreFilterLabel"),
        kind: "chips",
        multiple: false,
        options: availableFlairs.map((genre) => ({
          value: genre,
          label: genre,
        })),
      });
    }

    const sortOptions =
      statusTab === "read"
        ? [
            { value: "recent", label: t("books.sortRecent") },
            { value: "rating", label: t("books.sortRating") },
            { value: "title", label: t("books.sortByTitle") },
          ]
        : [
            { value: "recent", label: t("books.sortRecent") },
            { value: "title", label: t("books.sortByTitle") },
          ];

    groups.push({
      id: "sort",
      label: t("books.sortLabel"),
      kind: "chips",
      multiple: false,
      options: sortOptions,
    });

    return groups;
  }, [statusTab, availableFlairs]);

  const filterValues = useMemo<FilterValues>(() => {
    const values: FilterValues = {
      sort: effectiveSortMode,
    };
    if (statusTab === "read") {
      values.rating = ratingFilter;
    }
    if (effectiveFlair) {
      values.genre = effectiveFlair;
    }
    return values;
  }, [statusTab, ratingFilter, effectiveFlair, effectiveSortMode]);

  const handleApplyFilters = (next: FilterValues) => {
    if (statusTab === "read") {
      setRatingFilter(parseRatingFilter(next.rating));
    }
    setFlairFilter(typeof next.genre === "string" && next.genre ? next.genre : null);
    setSortMode(parseSortMode(next.sort));
  };

  const handleResetFilters = () => {
    setRatingFilter("all");
    setFlairFilter(null);
    setSortMode("recent");
  };

  const handleToggleViewMode = () => {
    const next: CollectionViewMode = viewMode === "grid" ? "list" : "grid";
    setViewMode(next);
    writeStoredViewMode(userId, next);
  };

  const nextViewModeLabel =
    viewMode === "grid" ? t("ui.switchToList") : t("ui.switchToGrid");

  const tabs = useMemo(
    () => [
      { id: "read", label: t("books.tabRead"), count: counts.read },
      { id: "to_read", label: t("books.tabToRead"), count: counts.toRead },
    ],
    [counts.read, counts.toRead],
  );

  const emptyState = (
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
              handleResetFilters();
            }}
            className="tap-target font-medium text-accent-ink hover:underline"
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
  );

  return (
    <div className="scroll-slim @container h-full min-h-0 overflow-y-auto bg-canvas px-4 pb-6 pt-2">
      <CollectionView
        tabs={tabs}
        activeTab={statusTab}
        onTabChange={(next) => {
          setStatusTab(next as BookStatus);
          setFlairFilter(null);
        }}
        tabsAriaLabel={t("books.statusAria")}
        headerActions={
          <IconButton
            variant="bare"
            size="lg"
            aria-label={nextViewModeLabel}
            onClick={handleToggleViewMode}
          >
            {viewMode === "grid" ? (
              <List className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <LayoutGrid className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            )}
          </IconButton>
        }
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t("books.searchPlaceholder"),
          ariaLabel: t("books.searchAria"),
        }}
        filters={{
          activeCount: activeFilterCount,
          groups: filterGroups,
          values: filterValues,
          onApply: handleApplyFilters,
          onReset: handleResetFilters,
        }}
        isEmpty={!isLoading && !isError && filteredBooks.length === 0}
        empty={emptyState}
      >
        {isLoading ? (
          viewMode === "grid" ? (
            <div
              role="status"
              aria-label={t("books.loadingLibrary")}
              className="grid grid-cols-3 gap-3 pt-1 @[30rem]:grid-cols-4 @[44rem]:grid-cols-5"
            >
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="aspect-[2/3] w-full rounded-card" />
                  <Skeleton className="h-3 w-4/5" />
                  <Skeleton className="h-2.5 w-3/5" />
                </div>
              ))}
            </div>
          ) : (
            <div
              role="status"
              aria-label={t("books.loadingLibrary")}
              className="divide-y divide-subtle"
            >
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex gap-3 py-3">
                  <Skeleton className="h-[76px] w-[52px] shrink-0 rounded-card" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                </div>
              ))}
            </div>
          )
        ) : isError ? (
          <QueryRetryState
            message={t("books.loadError")}
            onRetry={() => void refetch()}
          />
        ) : viewMode === "grid" ? (
          <div
            key={`${statusTab}-grid`}
            data-view-mode="grid"
            className={cn(
              "grid grid-cols-3 gap-x-3 gap-y-4 pt-1 @[30rem]:grid-cols-4 @[44rem]:grid-cols-5",
              tabAnimated && "motion-rise-fast",
            )}
          >
            {filteredBooks.map((book) => {
              const authorText = book.authors.join(", ") || t("books.unknownAuthor");
              return (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => onSelectBook(book)}
                  className="group flex min-w-0 cursor-pointer flex-col text-left transition-opacity hover:opacity-85 active:opacity-75"
                >
                  <BookCoverThumb
                    src={book.coverUrl}
                    title={book.title}
                    sizeClass="aspect-[2/3] w-full"
                    iconClass="h-6 w-6"
                  />
                  <span className="mt-1.5 line-clamp-2 text-meta font-medium leading-tight text-primary">
                    {book.title}
                  </span>
                  <span className="mt-0.5 truncate text-micro text-secondary">
                    {authorText}
                  </span>
                  {book.status === "read" && book.rating !== null && (
                    <span className="mt-0.5 text-data tabular-nums text-muted">
                      {"★ " + formatRating(book.rating)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div
            key={`${statusTab}-list`}
            data-view-mode="list"
            className={cn(
              "divide-y divide-subtle",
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
                  className="flex w-full cursor-pointer gap-3 py-3 text-left transition-colors hover:bg-elevated/40 active:bg-elevated/70"
                >
                  <BookCoverThumb
                    src={book.coverUrl}
                    title={book.title}
                    sizeClass="h-[76px] w-[52px]"
                    iconClass="h-5 w-5"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-title text-primary">
                      {book.title}
                    </div>
                    <div className="mt-0.5 truncate text-meta text-secondary">
                      {authorLine}
                    </div>

                    {book.status === "read" && (
                      <div className="mt-1">
                        {book.rating !== null ? (
                          <StarRating rating={book.rating} size="sm" showNumber />
                        ) : (
                          <span className="text-data text-muted">
                            {t("books.ratingUnrated")}
                          </span>
                        )}
                      </div>
                    )}

                    {synopsis.length > 0 && (
                      <p className="mt-1 line-clamp-2 text-meta text-muted">
                        {synopsis}
                      </p>
                    )}

                    {flairs.length > 0 && (
                      <p className="mt-1 truncate text-data text-muted">
                        {flairs.slice(0, 3).join(" · ")}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </CollectionView>
    </div>
  );
}
