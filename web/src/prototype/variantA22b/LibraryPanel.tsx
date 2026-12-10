// PROTOTIPO — A2.2b («Due fasce leggere + pannello trascinabile»). Usa e getta.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  Maximize2,
  Minimize2,
  Search,
  X,
} from "lucide-react";
import {
  formatReadDate,
  matchesRatingFilter,
  RATING_FILTER_OPTIONS,
  type RatingFilter,
  type SortMode,
} from "@/apps/books/bookUtils";
import { t } from "@/core/i18n/strings.it";
import type { ProtoBook } from "../fixtures";
import { BookCoverBlock } from "./BookCoverBlock";

const NO_COVER_IDS = new Set(["4", "9"]);

function ratingCircleClass(rating: number | null): string {
  if (rating === null) {
    return "bg-[var(--a2-paper-soft)] text-[var(--a2-text-muted)]";
  }
  if (rating >= 9) {
    return "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35";
  }
  if (rating >= 7) {
    return "bg-[var(--a2b-tint-lavender)] text-[var(--a2-text-primary)]";
  }
  return "bg-[var(--a2b-tint-peach)] text-[var(--a2-text-primary)]";
}

export interface LibraryPanelProps {
  books: ProtoBook[];
  highlightedBookId: string | null;
  onClose?: () => void;
  showCloseButton?: boolean;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  panelWidthLabel?: string;
}

export function LibraryPanel({
  books,
  highlightedBookId,
  onClose,
  showCloseButton = true,
  isFullScreen = false,
  onToggleFullScreen,
  panelWidthLabel,
}: LibraryPanelProps) {
  const [statusFilter, setStatusFilter] = useState<"all" | "read" | "to_read">(
    "all",
  );
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const bookRefs = useRef<Record<string, HTMLLIElement | null>>({});

  useEffect(() => {
    if (!highlightedBookId) return;
    setStatusFilter("all");
    setSearch("");
    setRatingFilter("all");
    const el = bookRefs.current[highlightedBookId];
    if (el) {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [highlightedBookId]);

  const counts = useMemo(() => {
    let read = 0;
    let toRead = 0;
    for (const book of books) {
      if (book.status === "read") read++;
      else toRead++;
    }
    return { all: books.length, read, toRead };
  }, [books]);

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = books.filter((book) => {
      if (statusFilter !== "all" && book.status !== statusFilter) return false;
      if (q) {
        const hay = `${book.title} ${book.authors}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== "to_read" && ratingFilter !== "all") {
        if (book.status === "to_read") return false;
        return matchesRatingFilter(book.rating, ratingFilter);
      }
      return true;
    });

    if (sortMode === "rating") {
      return [...list].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    }
    return list;
  }, [books, statusFilter, search, ratingFilter, sortMode]);

  const hasActiveFilters =
    search.trim().length > 0 ||
    (statusFilter !== "to_read" && ratingFilter !== "all");

  return (
    <div className="a22b-tile flex h-full flex-col overflow-hidden">
      {/* Header pannello libreria */}
      <div className="shrink-0 p-5 pb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 className="text-xl font-extralight tracking-tight text-[var(--a2-text-primary)] sm:text-2xl">
              {t("books.tabLibrary")}
            </h2>
            <span className="rounded-full bg-[var(--a2-paper-soft)] px-2.5 py-0.5 text-xs font-medium tabular-nums text-[var(--a2-text-secondary)]">
              {counts.all}
            </span>
            {panelWidthLabel && (
              <span
                data-testid="a22b-panel-size"
                className="hidden rounded-full bg-[var(--a2b-tint-ivory)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--a2-text-muted)] lg:inline-block"
              >
                {panelWidthLabel}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onToggleFullScreen && (
              <button
                type="button"
                onClick={onToggleFullScreen}
                aria-label={
                  isFullScreen ? "Ripristina larghezza" : "Espandi a tutto schermo"
                }
                title={
                  isFullScreen
                    ? "Ripristina larghezza (doppio click maniglia)"
                    : "Tutto schermo (doppio click maniglia)"
                }
                className="hidden h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper-soft)] text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)] lg:flex"
              >
                {isFullScreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            {showCloseButton && onClose && (
              <>
                <kbd className="hidden rounded-full bg-[var(--a2-paper-soft)] px-2 py-0.5 font-mono text-[10px] text-[var(--a2-text-muted)] lg:inline-block">
                  Esc
                </kbd>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t("common.close")}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper-soft)] text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Tab stato in capsula pillola */}
        <div
          role="tablist"
          aria-label={t("books.statusAria")}
          className="mt-4 inline-flex w-full items-center gap-1 rounded-full bg-[var(--a2-paper-soft)] p-1"
        >
          {(
            [
              { id: "all", label: t("books.ratingAll"), count: counts.all },
              { id: "read", label: t("books.tabRead"), count: counts.read },
              {
                id: "to_read",
                label: t("books.tabToRead"),
                count: counts.toRead,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={[
                "flex-1 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors",
                statusFilter === tab.id
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "text-[var(--a2-text-secondary)] hover:text-[var(--a2-text-primary)]",
              ].join(" ")}
            >
              {tab.label}{" "}
              <span className="ml-0.5 tabular-nums opacity-80">
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Ricerca a pillola e ordinamento */}
        <div className="mt-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="flex flex-1 items-center gap-2 rounded-full bg-[var(--a2-paper-soft)] px-3.5 py-2 focus-within:ring-1 focus-within:ring-[var(--accent)]">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--a2-text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("books.searchPlaceholder")}
                aria-label={t("books.searchAria")}
                className="w-full bg-transparent text-sm text-[var(--a2-text-primary)] placeholder:text-[var(--a2-text-muted)] focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label={t("books.clearSearchAria")}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--a2-text-muted)] hover:text-[var(--a2-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {statusFilter !== "to_read" && (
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
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--a2-paper-soft)] px-3 py-2 text-xs font-medium text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)]"
              >
                <ArrowDownWideNarrow className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>
                  {sortMode === "recent"
                    ? t("books.sortRecent")
                    : t("books.sortRating")}
                </span>
              </button>
            )}
          </div>

          {statusFilter !== "to_read" && (
            <div className="flex flex-wrap items-center gap-1.5">
              {RATING_FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRatingFilter(opt.id)}
                  className={[
                    "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    ratingFilter === opt.id
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35"
                      : "bg-[var(--a2-paper-soft)] text-[var(--a2-text-secondary)] hover:text-[var(--a2-text-primary)]",
                  ].join(" ")}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Lista libri: righe-capsula (24px) separate da 8px (space-y-2 / gap-2) su colori A2 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        {filteredBooks.length === 0 ? (
          <div className="a22b-capsule bg-[var(--a2b-tint-ivory)] py-12 text-center">
            <p className="text-sm text-[var(--a2-text-secondary)]">
              {hasActiveFilters
                ? t("books.emptyFiltered")
                : statusFilter === "to_read"
                  ? t("books.emptyToRead")
                  : t("books.emptyRead")}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setRatingFilter("all");
                }}
                className="mt-4 rounded-full bg-[var(--accent-soft)] px-4 py-1.5 text-xs font-medium text-[var(--accent)]"
              >
                {t("books.resetFilters")}
              </button>
            )}
          </div>
        ) : (
          <ul
            className={
              isFullScreen
                ? "grid grid-cols-1 gap-2 lg:grid-cols-2"
                : "space-y-2"
            }
          >
            {filteredBooks.map((book, index) => {
              const isHighlighted = highlightedBookId === book.id;
              const capsuleBg =
                index % 2 === 0
                  ? "bg-[var(--a2b-tint-ivory)]"
                  : "bg-[var(--a2-paper-soft)]";

              return (
                <li
                  key={book.id}
                  ref={(el) => {
                    bookRefs.current[book.id] = el;
                  }}
                  className={[
                    "a22b-capsule flex items-center gap-3.5 px-4 py-3 transition-shadow",
                    capsuleBg,
                    isHighlighted
                      ? "ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--a2-paper)]"
                      : "",
                  ].join(" ")}
                >
                  <BookCoverBlock
                    title={book.title}
                    coverTone={book.coverTone}
                    hasCover={!NO_COVER_IDS.has(book.id)}
                    size="md"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-[15px] font-medium leading-snug text-[var(--a2-text-primary)]">
                        {book.title}
                      </h3>
                      {isHighlighted && (
                        <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                          Aggiornato
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[var(--a2-text-secondary)]">
                      {book.authors || t("books.unknownAuthor")}
                      {book.year ? ` · ${book.year}` : ""}
                    </p>
                    {book.status === "read" && book.readAt && (
                      <p className="mt-1 text-[11px] capitalize text-[var(--a2-text-muted)]">
                        {formatReadDate(book.readAt)}
                      </p>
                    )}
                    {book.note && (
                      <p className="mt-1.5 line-clamp-2 text-xs italic leading-relaxed text-[var(--a2-text-secondary)]">
                        {book.note}
                      </p>
                    )}
                  </div>

                  {/* Voto in cerchio tinto (forma A3, palette calda A2) oppure pillola Da leggere */}
                  <div className="shrink-0">
                    {book.status === "read" ? (
                      book.rating !== null ? (
                        <div
                          className={`${ratingCircleClass(book.rating)} flex h-11 w-11 flex-col items-center justify-center rounded-full tabular-nums`}
                        >
                          <span className="text-[15px] font-semibold leading-none">
                            {book.rating}
                          </span>
                          <span className="mt-0.5 text-[9px] leading-none opacity-80">
                            {t("books.ratingOutOfTen")}
                          </span>
                        </div>
                      ) : (
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--a2-paper-soft)] text-sm font-medium text-[var(--a2-text-muted)]">
                          --
                        </div>
                      )
                    ) : (
                      <span className="inline-block rounded-full bg-[var(--a2b-tint-peach)] px-3 py-1.5 text-[11px] font-medium whitespace-nowrap text-[var(--a2-text-secondary)]">
                        {t("books.statusToRead")}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
