// PROTOTIPO — Shell «rail» («striscia verticale»). Usa e getta.
// Chat centrata (~72ch) con striscia verticale discreta a destra (52 px) su desktop >= 1024 px.
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  BookOpen,
  Check,
  History,
  MessageSquare,
  Minus,
  Moon,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Sun,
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
import { Markdown } from "@/core/markdown/Markdown";
import {
  PROTO_ASSISTANT_MESSAGE,
  PROTO_BOOKS,
  PROTO_CARD,
  PROTO_USER_MESSAGE,
  type ProtoBook,
} from "../../fixtures";
import { BookCoverBlock } from "./BookCoverBlock";
import "./rail.css";

export interface ShellProps {
  theme: "light" | "dark";
  style: "A1" | "A2";
}

type RailSection = "library" | "search" | "filters";

const NO_COVER_IDS = new Set(["4", "9"]);
const SESSION_OPEN_KEY = "proto-shell-rail:open";
const SESSION_SECTION_KEY = "proto-shell-rail:section";

function readSessionBool(key: string, fallback: boolean): boolean {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readSessionSection(): RailSection {
  try {
    const raw = sessionStorage.getItem(SESSION_SECTION_KEY);
    if (raw === "library" || raw === "search" || raw === "filters") return raw;
  } catch {
    // ignore storage errors
  }
  return "library";
}

function writeSession(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function ratingCircleClasses(rating: number | null): string {
  if (rating === null) {
    return "bg-[var(--rail-recessed)] text-[var(--rail-text-muted)]";
  }
  if (rating >= 9) {
    return "bg-[var(--accent-soft)] text-[var(--accent)]";
  }
  if (rating >= 7) {
    return "bg-[var(--rail-badge-mid)] text-[var(--rail-text-primary)]";
  }
  return "bg-[var(--rail-recessed)] text-[var(--rail-text-secondary)]";
}

export function ShellRail({ theme, style }: ShellProps): JSX.Element {
  const [params, setParams] = useSearchParams();

  // Tema locale sincronizzato con la prop esterna ma controllabile dalla striscia
  const [localTheme, setLocalTheme] = useState<"light" | "dark">(theme);
  useEffect(() => {
    setLocalTheme(theme);
  }, [theme]);

  // Stato pannello desktop ricordato per la sessione
  const [railOpen, setRailOpen] = useState<boolean>(() =>
    readSessionBool(SESSION_OPEN_KEY, false),
  );
  const [railSection, setRailSection] = useState<RailSection>(() =>
    readSessionSection(),
  );

  // Stato mobile/tablet (< 1024 px)
  const [mobileTab, setMobileTab] = useState<"chat" | "library">("chat");

  // Stato conversazione dimostrativa
  const [composer, setComposer] = useState("");
  const [extraMessages, setExtraMessages] = useState<string[]>([]);

  // Stato card HITL + libri
  const dateInputId = useId();
  const noteInputId = useId();
  const [books, setBooks] = useState<ProtoBook[]>(PROTO_BOOKS);
  const [cardStatus, setCardStatus] = useState<"read" | "to_read">(
    PROTO_CARD.status,
  );
  const [cardRating, setCardRating] = useState<number | null>(
    PROTO_CARD.rating,
  );
  const [cardReadAt, setCardReadAt] = useState<string>(PROTO_CARD.readAt);
  const [cardNote, setCardNote] = useState<string>(PROTO_CARD.note);
  const [cardDecision, setCardDecision] = useState<
    "pending" | "confirmed" | "rejected"
  >("pending");
  const [updatedBookId, setUpdatedBookId] = useState<string | null>(null);
  const [unseenLibraryUpdate, setUnseenLibraryUpdate] = useState(false);

  // Filtri libreria
  const [statusFilter, setStatusFilter] = useState<"all" | "read" | "to_read">(
    "all",
  );
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    writeSession(SESSION_OPEN_KEY, String(railOpen));
    if (railOpen) {
      setUnseenLibraryUpdate(false);
    }
  }, [railOpen]);

  useEffect(() => {
    writeSession(SESSION_SECTION_KEY, railSection);
  }, [railSection]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        setRailOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setRailOpen((prev) => (prev ? false : prev));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const focusSearchSoon = () => {
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  };

  const handleRailIconClick = (target: RailSection) => {
    if (!railOpen) {
      setRailSection(target);
      setRailOpen(true);
      if (target === "search") focusSearchSoon();
      return;
    }
    if (railSection === target) {
      setRailOpen(false);
      return;
    }
    setRailSection(target);
    if (target === "search") focusSearchSoon();
  };

  const toggleTheme = () => {
    setLocalTheme((prev) => (prev === "light" ? "dark" : "light"));
  };

  const goLauncher = () => {
    const next = new URLSearchParams(params);
    next.set("surface", "launcher");
    setParams(next, { replace: true });
  };

  const handleComposerSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = composer.trim();
    if (!trimmed) return;
    setExtraMessages((prev) => [...prev, trimmed]);
    setComposer("");
  };

  const handleCardStatusChange = (next: "read" | "to_read") => {
    setCardStatus(next);
    if (next === "to_read") {
      setCardRating(null);
    } else if (cardRating === null) {
      setCardRating(PROTO_CARD.rating);
    }
  };

  const handleConfirmCard = () => {
    setCardDecision("confirmed");
    setBooks((prev) =>
      prev.map((b) =>
        b.id === "2"
          ? {
              ...b,
              status: cardStatus,
              rating: cardStatus === "read" ? cardRating : null,
              readAt: cardStatus === "read" ? cardReadAt || null : null,
              note: cardNote.trim() || null,
            }
          : b,
      ),
    );
    setUpdatedBookId("2");
    if (!railOpen) {
      setUnseenLibraryUpdate(true);
    }
  };

  const stepRating = (delta: number) => {
    if (cardRating === null) {
      setCardRating(delta > 0 ? 7 : 5);
      return;
    }
    const next = cardRating + delta;
    if (next < 1) {
      setCardRating(null);
      return;
    }
    setCardRating(Math.min(10, next));
  };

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

  const hasNonDefaultFilters =
    statusFilter !== "all" || ratingFilter !== "all" || sortMode !== "recent";

  const hasActiveSearchOrFilter =
    search.trim().length > 0 ||
    (statusFilter !== "to_read" && ratingFilter !== "all");

  const libraryPanelContent = (compact: boolean) => (
    <div className="space-y-4">
      {/* Header libreria + tab stato a pillola */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-extralight tracking-tight text-[var(--rail-text-primary)] sm:text-2xl">
            {t("books.tabLibrary")}
          </h2>
          <span className="rounded-full bg-[var(--rail-recessed)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--rail-text-secondary)]">
            {counts.all}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {compact && (
            <button
              type="button"
              onClick={() => setRailOpen(false)}
              aria-label={t("common.close")}
              title="Chiudi libreria (Esc / L)"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--rail-recessed)] text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Avviso discreto se c'è una card HITL ancora in attesa in chat */}
      {cardDecision === "pending" && (
        <div className="flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs text-[var(--accent)]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" />
          <span className="truncate font-medium">
            In attesa in chat: {PROTO_CARD.title}
          </span>
        </div>
      )}

      {/* Switch stato a capsule */}
      <div
        role="tablist"
        aria-label={t("books.statusAria")}
        className="inline-flex w-full rounded-full bg-[var(--rail-recessed)] p-1"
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
                : "text-[var(--rail-text-secondary)] hover:text-[var(--rail-text-primary)]",
            ].join(" ")}
          >
            {tab.label}{" "}
            <span className="ml-0.5 tabular-nums opacity-80">{tab.count}</span>
          </button>
        ))}
      </div>

      {/* Ricerca a pillola */}
      <div
        className={[
          "flex items-center gap-2 rounded-full bg-[var(--rail-recessed)] px-3.5 py-2 transition-shadow",
          compact && railSection === "search"
            ? "ring-2 ring-[var(--accent)]"
            : "focus-within:ring-2 focus-within:ring-[var(--accent)]",
        ].join(" ")}
      >
        <Search className="h-4 w-4 shrink-0 text-[var(--rail-text-muted)]" />
        <input
          ref={compact ? searchInputRef : undefined}
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("books.searchPlaceholder")}
          aria-label={t("books.searchAria")}
          className="w-full bg-transparent text-sm text-[var(--rail-text-primary)] placeholder:text-[var(--rail-text-muted)] focus:outline-none"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            aria-label={t("books.clearSearchAria")}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--rail-surface)] text-[var(--rail-text-muted)] hover:text-[var(--rail-text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Filtri voto + ordinamento a pillole */}
      {statusFilter !== "to_read" && (
        <div
          className={[
            "flex flex-wrap items-center justify-between gap-1.5 rounded-[16px] transition-all",
            compact && railSection === "filters"
              ? "bg-[var(--rail-surface)] p-2 ring-1 ring-[var(--accent)]"
              : "",
          ].join(" ")}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {RATING_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRatingFilter(opt.id)}
                className={[
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  ratingFilter === opt.id
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "bg-[var(--rail-recessed)] text-[var(--rail-text-secondary)] hover:text-[var(--rail-text-primary)]",
                ].join(" ")}
              >
                {opt.label}
              </button>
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
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--rail-recessed)] px-3 py-1 text-xs font-medium text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)]"
          >
            <ArrowDownWideNarrow className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>
              {sortMode === "recent"
                ? t("books.sortRecent")
                : t("books.sortRating")}
            </span>
          </button>
        </div>
      )}

      {/* Elenco libri */}
      {filteredBooks.length === 0 ? (
        <div className="rail-card px-5 py-10 text-center">
          <p className="text-sm text-[var(--rail-text-secondary)]">
            {hasActiveSearchOrFilter
              ? t("books.emptyFiltered")
              : statusFilter === "to_read"
                ? t("books.emptyToRead")
                : t("books.emptyRead")}
          </p>
          {hasActiveSearchOrFilter && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setRatingFilter("all");
              }}
              className="mt-3 rounded-full bg-[var(--accent-soft)] px-4 py-1.5 text-xs font-medium text-[var(--accent)]"
            >
              {t("books.resetFilters")}
            </button>
          )}
        </div>
      ) : (
        <ul
          className={
            compact
              ? "space-y-2.5"
              : "grid grid-cols-1 gap-3 md:grid-cols-2"
          }
        >
          {filteredBooks.map((book) => {
            const isRecentlyUpdated =
              cardDecision === "confirmed" && updatedBookId === book.id;

            return (
              <li
                key={book.id}
                className={[
                  "rail-card flex items-center gap-3.5 p-3.5 transition-shadow",
                  isRecentlyUpdated ? "ring-1 ring-[var(--accent)]" : "",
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
                    <h3 className="truncate text-[14.5px] font-medium leading-snug text-[var(--rail-text-primary)]">
                      {book.title}
                    </h3>
                    {isRecentlyUpdated && (
                      <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        Aggiornato
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[var(--rail-text-secondary)]">
                    {book.authors || t("books.unknownAuthor")}
                    {book.year ? ` · ${book.year}` : ""}
                  </p>
                  {book.status === "read" && book.readAt && (
                    <p className="mt-0.5 text-[11px] capitalize text-[var(--rail-text-muted)]">
                      {formatReadDate(book.readAt)}
                    </p>
                  )}
                  {book.note && (
                    <p className="mt-1.5 line-clamp-2 text-[12px] italic leading-relaxed text-[var(--rail-text-secondary)]">
                      {book.note}
                    </p>
                  )}
                </div>

                {/* Voto in cerchio tinto (forma A3, colori A1/A2) oppure pillola Da leggere */}
                <div className="shrink-0">
                  {book.status === "read" ? (
                    book.rating !== null ? (
                      <div
                        className={`${ratingCircleClasses(book.rating)} flex h-10 w-10 flex-col items-center justify-center rounded-full tabular-nums`}
                      >
                        <span className="text-[14px] font-semibold leading-none">
                          {book.rating}
                        </span>
                        <span className="mt-0.5 text-[8.5px] leading-none opacity-75">
                          {t("books.ratingOutOfTen")}
                        </span>
                      </div>
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--rail-recessed)] text-xs font-medium text-[var(--rail-text-muted)]">
                        --
                      </div>
                    )
                  ) : (
                    <span className="inline-block whitespace-nowrap rounded-full bg-[var(--rail-recessed)] px-2.5 py-1 text-[11px] font-medium text-[var(--rail-text-secondary)]">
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
  );

  return (
    <div
      data-rail-style={style}
      data-rail-theme={localTheme}
      data-theme={localTheme}
      className="rail-root flex min-h-[100dvh] flex-col lg:flex-row"
    >
      {/* COLONNA PRINCIPALE: HEADER + CHAT (~72ch centrata) (+ VISTA LIBRERIA su <1024px) */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="mx-auto w-full max-w-[72ch] px-4 pt-4 pb-3 sm:px-6 lg:pt-7 lg:pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={goLauncher}
                aria-label={t("launcher.backToLauncher")}
                className="inline-flex h-9 items-center gap-2 rounded-full bg-[var(--rail-recessed)] px-3.5 text-xs font-medium text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t("common.appName")}</span>
              </button>

              <div className="min-w-0">
                <div className="flex items-baseline gap-2.5">
                  <h1 className="text-2xl font-extralight tracking-tight text-[var(--rail-text-primary)] sm:text-3xl">
                    {t("books.appName")}
                  </h1>
                  <span className="hidden rounded-full bg-[var(--rail-recessed)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--rail-text-secondary)] sm:inline-block">
                    {t("books.librarianName")}
                  </span>
                </div>
                <p className="truncate text-xs text-[var(--rail-text-muted)]">
                  {t("books.appTagline")}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* Switcher tablet (768–1023 px): qui la striscia non c'è */}
              <div
                role="tablist"
                aria-label={t("books.appName")}
                className="hidden rounded-full bg-[var(--rail-recessed)] p-1 md:inline-flex lg:hidden"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === "chat"}
                  onClick={() => setMobileTab("chat")}
                  className={[
                    "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                    mobileTab === "chat"
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "text-[var(--rail-text-secondary)] hover:text-[var(--rail-text-primary)]",
                  ].join(" ")}
                >
                  {t("books.tabChat")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === "library"}
                  onClick={() => setMobileTab("library")}
                  className={[
                    "relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                    mobileTab === "library"
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "text-[var(--rail-text-secondary)] hover:text-[var(--rail-text-primary)]",
                  ].join(" ")}
                >
                  <span>{t("books.tabLibrary")}</span>
                  <span className="tabular-nums opacity-80">{counts.all}</span>
                  {cardDecision === "pending" && mobileTab !== "library" && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                    />
                  )}
                </button>
              </div>

              {/* Toggle tema su < 1024 px (su desktop è nella striscia) */}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={
                  localTheme === "light"
                    ? t("launcher.switchToDark")
                    : t("launcher.switchToLight")
                }
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--rail-recessed)] text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)] lg:hidden"
              >
                {localTheme === "light" ? (
                  <Moon className="h-4 w-4" />
                ) : (
                  <Sun className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                aria-label={t("chat.historyAria")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--rail-recessed)] text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)]"
              >
                <History className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={t("chat.newChatAria")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] transition-opacity hover:opacity-85"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Contenuto principale centrato su ~72ch */}
        <main className="mx-auto w-full max-w-[72ch] flex-1 px-4 pt-2 pb-24 sm:px-6 md:pb-10 lg:pb-12">
          {/* CHAT (sempre visibile su desktop >= 1024px; tab attivo su < 1024px) */}
          <section
            aria-label={t("books.tabChat")}
            className={mobileTab === "chat" ? "block" : "hidden lg:block"}
          >
            <div className="space-y-5">
              {/* Messaggio utente */}
              <div className="flex justify-end">
                <p
                  className="max-w-[88%] rounded-[24px] bg-[var(--rail-recessed)] px-5 py-3 text-[15px] leading-relaxed text-[var(--rail-text-primary)]"
                  style={{ boxShadow: "var(--rail-shadow-card)" }}
                >
                  {PROTO_USER_MESSAGE}
                </p>
              </div>

              {/* Risposta assistente */}
              <article className="rail-sheet min-w-0 p-5 sm:p-6">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-[11px] font-medium tracking-wide text-[var(--accent)]">
                    {t("books.librarianName")}
                  </span>
                </div>
                <Markdown
                  source={PROTO_ASSISTANT_MESSAGE}
                  className="rail-md"
                />
              </article>

              {extraMessages.map((msg, idx) => (
                <div key={`${msg}-${idx}`} className="flex justify-end">
                  <p
                    className="max-w-[88%] rounded-[24px] bg-[var(--rail-recessed)] px-5 py-3 text-[15px] leading-relaxed text-[var(--rail-text-primary)]"
                    style={{ boxShadow: "var(--rail-shadow-card)" }}
                  >
                    {msg}
                  </p>
                </div>
              ))}

              {/* Card HITL con forme a pillola A3 + colori A1/A2 */}
              <div
                className={
                  cardDecision === "pending"
                    ? "rail-hitl-pending p-5 sm:p-6"
                    : "rail-card p-4 sm:p-5"
                }
              >
                {cardDecision === "pending" ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-full bg-[var(--accent-soft)] px-3.5 py-1 text-xs font-medium text-[var(--accent)]">
                        {cardStatus === "read"
                          ? t("books.headerAddRead")
                          : t("books.headerAddToRead")}
                      </span>
                      <span className="text-[11px] uppercase tracking-[0.12em] text-[var(--rail-text-muted)]">
                        {t("hitl.pendingHeader")}
                      </span>
                    </div>

                    <div className="mt-4 flex items-center gap-4">
                      <BookCoverBlock
                        title={PROTO_CARD.title}
                        coverTone={PROTO_CARD.coverTone}
                        size="lg"
                      />
                      <div className="min-w-0 flex-1">
                        <h2 className="text-xl font-normal tracking-tight text-[var(--rail-text-primary)] sm:text-2xl">
                          {PROTO_CARD.title}
                        </h2>
                        <p className="mt-1 text-sm text-[var(--rail-text-secondary)]">
                          {PROTO_CARD.authors} · {PROTO_CARD.year}
                        </p>
                      </div>
                    </div>

                    <div className="mt-5 space-y-4">
                      {/* Switch Letto / Da leggere a pillola */}
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-medium text-[var(--rail-text-muted)]">
                          {t("books.statusLabel")}
                        </span>
                        <div
                          role="tablist"
                          aria-label={t("books.readingStatusAria")}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--rail-recessed)] p-1"
                        >
                          {(
                            [
                              { value: "read", label: t("books.statusRead") },
                              {
                                value: "to_read",
                                label: t("books.statusToRead"),
                              },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              role="tab"
                              aria-selected={cardStatus === opt.value}
                              onClick={() => handleCardStatusChange(opt.value)}
                              className={[
                                "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                                cardStatus === opt.value
                                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                                  : "text-[var(--rail-text-secondary)] hover:text-[var(--rail-text-primary)]",
                              ].join(" ")}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {cardStatus === "read" && (
                        <>
                          {/* Stepper del voto a capsula */}
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs font-medium text-[var(--rail-text-muted)]">
                              {t("books.ratingLabel")}
                            </span>
                            <div
                              role="group"
                              aria-label={t("books.ratingLabel")}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--rail-recessed)] p-1"
                            >
                              <button
                                type="button"
                                onClick={() => stepRating(-1)}
                                aria-label={t("common.decreaseValue", {
                                  label: t("books.ratingLabel"),
                                })}
                                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--rail-surface)] text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)]"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                disabled={cardRating === null}
                                onClick={() => setCardRating(null)}
                                title={
                                  cardRating !== null
                                    ? t("common.tapToClear")
                                    : undefined
                                }
                                className="min-w-[3.5rem] rounded-full px-2 text-center tabular-nums"
                              >
                                {cardRating === null ? (
                                  <span className="text-base font-light text-[var(--rail-text-muted)]">
                                    --
                                  </span>
                                ) : (
                                  <>
                                    <span className="text-lg font-medium text-[var(--accent)]">
                                      {cardRating}
                                    </span>
                                    <span className="ml-0.5 text-xs text-[var(--rail-text-muted)]">
                                      {t("books.ratingOutOfTen")}
                                    </span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={
                                  cardRating !== null && cardRating >= 10
                                }
                                onClick={() => stepRating(1)}
                                aria-label={t("common.increaseValue", {
                                  label: t("books.ratingLabel"),
                                })}
                                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--rail-surface)] text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)] disabled:opacity-35"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Data lettura a pillola */}
                          <div className="flex items-center justify-between gap-3">
                            <label
                              htmlFor={dateInputId}
                              className="text-xs font-medium text-[var(--rail-text-muted)]"
                            >
                              {t("books.readDateLabel")}
                            </label>
                            <input
                              id={dateInputId}
                              type="date"
                              value={cardReadAt}
                              onChange={(e) => setCardReadAt(e.target.value)}
                              className="rounded-full bg-[var(--rail-recessed)] px-4 py-1.5 text-sm tabular-nums text-[var(--rail-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                            />
                          </div>
                        </>
                      )}

                      {/* Nota personale */}
                      <div>
                        <label htmlFor={noteInputId} className="sr-only">
                          {t("books.notesLabel")}
                        </label>
                        <textarea
                          id={noteInputId}
                          rows={2}
                          value={cardNote}
                          onChange={(e) => setCardNote(e.target.value)}
                          placeholder={t("books.personalNotePlaceholder")}
                          className="w-full resize-none rounded-[18px] bg-[var(--rail-recessed)] px-4 py-2.5 text-sm leading-relaxed text-[var(--rail-text-primary)] placeholder:text-[var(--rail-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                        />
                      </div>
                    </div>

                    {/* Conferma / Scarta a pillola */}
                    <div className="mt-5 flex items-center justify-end gap-2.5">
                      <button
                        type="button"
                        onClick={() => setCardDecision("rejected")}
                        className="rounded-full bg-[var(--rail-recessed)] px-5 py-2 text-sm font-medium text-[var(--rail-text-secondary)] transition-colors hover:text-[var(--rail-text-primary)]"
                      >
                        {t("hitl.reject")}
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmCard}
                        className="rounded-full bg-[var(--accent)] px-6 py-2 text-sm font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-90"
                      >
                        {t("hitl.confirm")}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)]">
                        {cardDecision === "confirmed" ? (
                          <Check className="h-4 w-4 text-[var(--accent)]" />
                        ) : (
                          <X className="h-4 w-4 text-[var(--rail-text-muted)]" />
                        )}
                      </span>
                      <span
                        className={
                          cardDecision === "rejected"
                            ? "truncate text-[var(--rail-text-muted)] line-through"
                            : "truncate font-medium text-[var(--rail-text-primary)]"
                        }
                      >
                        {PROTO_CARD.title}
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--rail-recessed)] px-3 py-0.5 text-xs tabular-nums text-[var(--rail-text-secondary)]">
                        {cardDecision === "rejected"
                          ? t("hitl.rejected")
                          : cardStatus === "read" && cardRating !== null
                            ? `${t("books.statusRead")} · ${cardRating}${t("books.ratingOutOfTen")}`
                            : cardStatus === "read"
                              ? t("books.statusRead")
                              : t("books.statusToRead")}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCardDecision("pending")}
                      className="shrink-0 rounded-full bg-[var(--accent-soft)] px-3.5 py-1 text-xs font-medium text-[var(--accent)] hover:opacity-85"
                    >
                      {t("books.editAction")}
                    </button>
                  </div>
                )}
              </div>

              {/* Composer a capsula piena */}
              <form
                onSubmit={handleComposerSubmit}
                className="flex items-center gap-2 rounded-full bg-[var(--rail-recessed)] py-1.5 pr-1.5 pl-4 focus-within:ring-2 focus-within:ring-[var(--accent)]"
                style={{ boxShadow: "var(--rail-shadow-card)" }}
              >
                <input
                  type="text"
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  placeholder={t("chat.placeholder")}
                  aria-label={t("chat.placeholder")}
                  className="w-full bg-transparent text-sm text-[var(--rail-text-primary)] placeholder:text-[var(--rail-text-muted)] focus:outline-none sm:text-[15px]"
                />
                <button
                  type="submit"
                  aria-label={t("chat.sendAria")}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] transition-opacity hover:opacity-90"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </div>
          </section>

          {/* LIBRERIA SU MOBILE & TABLET (< 1024 px) */}
          <section
            aria-label={t("books.tabLibrary")}
            className={
              mobileTab === "library" ? "block lg:hidden" : "hidden"
            }
          >
            {libraryPanelContent(false)}
          </section>
        </main>
      </div>

      {/* PANNELLO LIBRERIA ESPANSO (~380 px) SOLO DESKTOP (>= 1024 px):
          - 1024–1279 px: overlay ancorato alla striscia (chat resta a ~72ch)
          - >= 1280 px (xl): affiancato, restringe la chat mantenendola usabile */}
      {railOpen && (
        <>
          {/* Backdrop click-away solo per overlay 1024–1279 px */}
          <div
            aria-hidden="true"
            onClick={() => setRailOpen(false)}
            className="fixed inset-0 right-[52px] z-20 hidden bg-[var(--rail-backdrop)] lg:block xl:hidden"
          />

          <aside
            aria-label={t("books.tabLibrary")}
            className="rail-drawer fixed top-0 right-[52px] bottom-0 z-30 hidden w-[380px] overflow-y-auto p-5 lg:block xl:sticky xl:right-auto xl:z-auto xl:h-[100dvh] xl:shrink-0"
            style={{ boxShadow: "var(--rail-shadow-float)" }}
          >
            {libraryPanelContent(true)}
          </aside>
        </>
      )}

      {/* STRISCIA VERTICALE DISCRETA (52 px) SUL BORDO DESTRO — SOLO DESKTOP (>= 1024 px) */}
      <nav
        aria-label="Striscia libreria"
        className="rail-strip sticky top-0 z-40 hidden h-[100dvh] w-[52px] shrink-0 flex-col items-center pt-6 pb-16 lg:flex"
      >
        <div className="flex flex-col items-center gap-3">
          {/* 1. Libreria (con badge conteggio + pallino HITL) */}
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() => handleRailIconClick("library")}
              aria-label={
                cardDecision === "pending"
                  ? `${t("books.tabLibrary")} (${counts.all}) — azione in attesa in chat`
                  : `${t("books.tabLibrary")} (${counts.all})`
              }
              aria-expanded={railOpen}
              aria-pressed={railOpen && railSection === "library"}
              title={
                railOpen
                  ? "Chiudi libreria (L)"
                  : cardDecision === "pending"
                    ? "Apri libreria (L) — card in attesa in chat"
                    : "Apri libreria (L)"
              }
              className={[
                "relative flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                railOpen && railSection === "library"
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--rail-text-muted)] hover:bg-[var(--rail-recessed)] hover:text-[var(--rail-text-primary)]",
              ].join(" ")}
            >
              <BookOpen className="h-4 w-4" />

              {/* Pallino discreto quando c'è una card HITL in attesa o un aggiornamento non visto */}
              {(cardDecision === "pending" || unseenLibraryUpdate) && (
                <span
                  data-testid="rail-hitl-dot"
                  aria-hidden="true"
                  className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--rail-strip)]"
                />
              )}
            </button>

            <span
              className={[
                "rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums",
                railOpen
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "bg-[var(--rail-recessed)] text-[var(--rail-text-muted)]",
              ].join(" ")}
            >
              {counts.all}
            </span>
          </div>

          {/* 2. Ricerca */}
          <button
            type="button"
            onClick={() => handleRailIconClick("search")}
            aria-label={t("books.searchAria")}
            aria-pressed={railOpen && railSection === "search"}
            title="Cerca nella libreria"
            className={[
              "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
              railOpen && railSection === "search"
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--rail-text-muted)] hover:bg-[var(--rail-recessed)] hover:text-[var(--rail-text-primary)]",
            ].join(" ")}
          >
            <Search className="h-4 w-4" />
          </button>

          {/* 3. Filtri */}
          <button
            type="button"
            onClick={() => handleRailIconClick("filters")}
            aria-label="Filtri e ordinamento libreria"
            aria-pressed={railOpen && railSection === "filters"}
            title="Filtra e ordina libreria"
            className={[
              "relative flex h-9 w-9 items-center justify-center rounded-full transition-colors",
              railOpen && railSection === "filters"
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--rail-text-muted)] hover:bg-[var(--rail-recessed)] hover:text-[var(--rail-text-primary)]",
            ].join(" ")}
          >
            <SlidersHorizontal className="h-4 w-4" />
            {hasNonDefaultFilters && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
              />
            )}
          </button>

          {/* Separatore sottile */}
          <div className="my-0.5 h-px w-5 bg-[var(--rail-hairline)]" />

          {/* 4. Toggle tema */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              localTheme === "light"
                ? t("launcher.switchToDark")
                : t("launcher.switchToLight")
            }
            title={
              localTheme === "light"
                ? t("launcher.switchToDark")
                : t("launcher.switchToLight")
            }
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--rail-text-muted)] transition-colors hover:bg-[var(--rail-recessed)] hover:text-[var(--rail-text-primary)]"
          >
            {localTheme === "light" ? (
              <Moon className="h-4 w-4" />
            ) : (
              <Sun className="h-4 w-4" />
            )}
          </button>

          {/* Suggerimento tasto L */}
          <span
            aria-hidden="true"
            className="mt-1 rounded-full bg-[var(--rail-recessed)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--rail-text-muted)]"
          >
            L
          </span>
        </div>
      </nav>

      {/* TAB BAR IN BASSO SOLO MOBILE (< 768 px) — nessuna striscia */}
      <nav
        aria-label={t("books.appName")}
        className="rail-bottom-bar fixed inset-x-0 bottom-0 z-30 px-4 py-2.5 md:hidden"
      >
        <div
          role="tablist"
          aria-label={t("books.appName")}
          className="mx-auto grid max-w-xs grid-cols-2 gap-1.5 rounded-full bg-[var(--rail-recessed)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "chat"}
            onClick={() => setMobileTab("chat")}
            className={[
              "inline-flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium transition-colors",
              mobileTab === "chat"
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "text-[var(--rail-text-secondary)]",
            ].join(" ")}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>{t("books.tabChat")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "library"}
            onClick={() => setMobileTab("library")}
            className={[
              "relative inline-flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium transition-colors",
              mobileTab === "library"
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "text-[var(--rail-text-secondary)]",
            ].join(" ")}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>{t("books.tabLibrary")}</span>
            <span className="tabular-nums opacity-80">{counts.all}</span>
            {cardDecision === "pending" && mobileTab !== "library" && (
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
              />
            )}
          </button>
        </div>
      </nav>
    </div>
  );
}
