// PROTOTIPO — Shell «tabs»: una sola vista alla volta su ogni larghezza,
// scelta da un segmented nell'header (`Chat` · `Libreria (10)`). Usa e getta.
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  History,
  MessageSquare,
  Minus,
  Plus,
  Search,
  Send,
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
import "./tabs.css";

export interface ShellProps {
  theme: "light" | "dark";
  style: "A1" | "A2";
}

type TabId = "chat" | "library";

const SESSION_TAB_KEY = "proto-shell-tabs:activeTab";
const NO_COVER_IDS = new Set(["4", "9"]);

function readSessionTab(): TabId {
  try {
    const saved = window.sessionStorage.getItem(SESSION_TAB_KEY);
    if (saved === "chat" || saved === "library") return saved;
  } catch {
    // sessionStorage non disponibile (es. contesti ristretti)
  }
  return "chat";
}

function writeSessionTab(tab: TabId): void {
  try {
    window.sessionStorage.setItem(SESSION_TAB_KEY, tab);
  } catch {
    // ignore
  }
}

export function ShellTabs({ theme, style }: ShellProps): JSX.Element {
  const [params, setParams] = useSearchParams();
  const [activeTab, setActiveTabState] = useState<TabId>(() => readSessionTab());

  // Stato conversazione
  const [composer, setComposer] = useState("");
  const [extraMessages, setExtraMessages] = useState<string[]>([]);

  // Stato card HITL + libri
  const dateInputId = useId();
  const noteInputId = useId();
  const chatTabRef = useRef<HTMLButtonElement>(null);
  const libraryTabRef = useRef<HTMLButtonElement>(null);

  const [books, setBooks] = useState<ProtoBook[]>(PROTO_BOOKS);
  const [cardStatus, setCardStatus] = useState<"read" | "to_read">(PROTO_CARD.status);
  const [cardRating, setCardRating] = useState<number | null>(PROTO_CARD.rating);
  const [cardReadAt, setCardReadAt] = useState<string>(PROTO_CARD.readAt);
  const [cardNote, setCardNote] = useState<string>(PROTO_CARD.note);
  const [cardDecision, setCardDecision] = useState<"pending" | "confirmed" | "rejected">("pending");

  // Feedback compensativo dopo conferma (toast + pallino sul tab Libreria + evidenziazione libro)
  const [feedback, setFeedback] = useState<{ label: string; bookTitle: string } | null>(null);
  const [unseenLibraryUpdate, setUnseenLibraryUpdate] = useState(false);
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(null);

  // Filtri libreria
  const [statusFilter, setStatusFilter] = useState<"all" | "read" | "to_read">("all");
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");

  const setActiveTab = useCallback((next: TabId) => {
    setActiveTabState(next);
    writeSessionTab(next);
    if (next === "library") {
      setUnseenLibraryUpdate(false);
      setFeedback(null);
    }
    window.scrollTo(0, 0);
  }, []);

  const jumpToLibrary = useCallback(() => {
    setStatusFilter("all");
    setSearch("");
    setRatingFilter("all");
    setHighlightedBookId("2");
    setActiveTab("library");
  }, [setActiveTab]);

  // Scorciatoie da tastiera globali: `L` alterna Chat/Libreria, `Esc` torna a Chat
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        setActiveTab(activeTab === "chat" ? "library" : "chat");
      } else if (e.key === "Escape" && activeTab === "library") {
        e.preventDefault();
        setActiveTab("chat");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, setActiveTab]);

  const handleSegmentedKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next: TabId = activeTab === "chat" ? "library" : "chat";
      setActiveTab(next);
      if (next === "chat") chatTabRef.current?.focus();
      else libraryTabRef.current?.focus();
    }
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
    setFeedback({
      label: cardStatus === "read" ? "Aggiunto a Letti" : "Aggiunto a Da leggere",
      bookTitle: PROTO_CARD.title,
    });
    setUnseenLibraryUpdate(true);
    setHighlightedBookId("2");
  };

  const handleRejectCard = () => {
    setCardDecision("rejected");
    setFeedback(null);
    setUnseenLibraryUpdate(false);
  };

  const handleEditCard = () => {
    setCardDecision("pending");
    setFeedback(null);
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

  const hasActiveFilters =
    search.trim().length > 0 || (statusFilter !== "to_read" && ratingFilter !== "all");

  const activePillClasses =
    style === "A2"
      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
      : "bg-[var(--accent-soft)] text-[var(--accent)]";

  return (
    <div
      data-shell-style={style}
      data-shell-theme={theme}
      className="tabs-shell flex min-h-[100dvh] flex-col"
    >
      {/* Header unico su ogni larghezza: back + titolo, segmented centrale, azioni chat.
          Su mobile (<768px) il segmented passa sulla seconda riga dell'header (nessuna bottom bar). */}
      <header className="tabs-header sticky top-0 z-30">
        <div className="mx-auto w-full max-w-5xl px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 md:grid md:grid-cols-[1fr_auto_1fr]">
            {/* Sinistra: Back + Titolo */}
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={goLauncher}
                aria-label={t("launcher.backToLauncher")}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--shell-recessed)] px-3 text-xs font-medium text-[var(--shell-text-secondary)] transition-colors hover:text-[var(--shell-text-primary)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t("common.appName")}</span>
              </button>

              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <h1 className="truncate text-xl font-light tracking-tight text-[var(--shell-text-primary)] sm:text-2xl">
                    {t("books.appName")}
                  </h1>
                  <span className="hidden rounded-full bg-[var(--shell-recessed)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--shell-text-muted)] lg:inline-block">
                    {t("books.librarianName")}
                  </span>
                </div>
              </div>
            </div>

            {/* Centro (desktop) / Riga 2 piena (mobile): Segmented Chat · Libreria (10) */}
            <div className="order-3 w-full md:order-2 md:w-auto">
              <div
                role="tablist"
                aria-label={t("books.appName")}
                onKeyDown={handleSegmentedKeyDown}
                className="grid w-full grid-cols-2 rounded-full bg-[var(--shell-recessed)] p-1 md:inline-flex md:w-auto md:items-center md:gap-1"
              >
                <button
                  ref={chatTabRef}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "chat"}
                  onClick={() => setActiveTab("chat")}
                  className={[
                    "inline-flex items-center justify-center gap-2 rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                    activeTab === "chat"
                      ? activePillClasses
                      : "text-[var(--shell-text-secondary)] hover:text-[var(--shell-text-primary)]",
                  ].join(" ")}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{t("books.tabChat")}</span>
                </button>

                <button
                  ref={libraryTabRef}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "library"}
                  onClick={() => setActiveTab("library")}
                  className={[
                    "relative inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                    activeTab === "library"
                      ? activePillClasses
                      : "text-[var(--shell-text-secondary)] hover:text-[var(--shell-text-primary)]",
                  ].join(" ")}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>
                    {t("books.tabLibrary")}{" "}
                    <span className="tabular-nums opacity-85">({counts.all})</span>
                  </span>
                  {unseenLibraryUpdate && activeTab !== "library" && (
                    <span
                      aria-label="Libreria aggiornata"
                      className="ml-0.5 h-2 w-2 rounded-full bg-[var(--accent)]"
                    />
                  )}
                </button>
              </div>
            </div>

            {/* Destra: Azioni chat */}
            <div className="order-2 flex items-center justify-end gap-1.5 md:order-3">
              <button
                type="button"
                aria-label={t("chat.historyAria")}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--shell-recessed)] text-[var(--shell-text-secondary)] transition-colors hover:text-[var(--shell-text-primary)]"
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
        </div>
      </header>

      {/* Main: occupa tutta la larghezza, una sola vista alla volta */}
      <main className="mx-auto w-full flex-1 px-4 pt-5 pb-12 sm:px-6 lg:px-8">
        {activeTab === "chat" ? (
          <section
            role="tabpanel"
            aria-label={t("books.tabChat")}
            className="mx-auto w-full max-w-[72ch] space-y-5"
          >
            {/* Messaggio utente */}
            <div className="flex justify-end">
              <p className="tabs-user-bubble max-w-[85%] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--shell-text-primary)]">
                {PROTO_USER_MESSAGE}
              </p>
            </div>

            {/* Risposta assistente con Markdown (tabella + formula KaTeX) */}
            <article className="tabs-sheet min-w-0 p-5 sm:p-6">
              <div className="mb-3 flex items-center gap-2">
                <span className="rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-[11px] font-medium tracking-wide text-[var(--accent)]">
                  {t("books.librarianName")}
                </span>
              </div>
              <Markdown source={PROTO_ASSISTANT_MESSAGE} />
            </article>

            {extraMessages.map((msg, idx) => (
              <div key={`${msg}-${idx}`} className="flex justify-end">
                <p className="tabs-user-bubble max-w-[85%] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--shell-text-primary)]">
                  {msg}
                </p>
              </div>
            ))}

            {/* Card HITL con forme a pillola A3 e colori A1/A2 */}
            <div
              className={
                cardDecision === "pending"
                  ? "tabs-hitl-pending p-5 sm:p-6"
                  : "tabs-card p-5"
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
                    <span className="text-[11px] uppercase tracking-[0.12em] text-[var(--shell-text-muted)]">
                      {t("hitl.pendingHeader")}
                    </span>
                  </div>

                  <div className="mt-5 flex items-start gap-4 sm:gap-5">
                    <BookCoverBlock
                      title={PROTO_CARD.title}
                      coverTone={PROTO_CARD.coverTone}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 pt-0.5">
                      <h2 className="text-xl font-normal tracking-tight text-[var(--shell-text-primary)] sm:text-2xl">
                        {PROTO_CARD.title}
                      </h2>
                      <p className="mt-1 text-sm text-[var(--shell-text-secondary)]">
                        {PROTO_CARD.authors} · {PROTO_CARD.year}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 space-y-5">
                    {/* Switch Letto / Da leggere a pillola */}
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-xs tracking-wide text-[var(--shell-text-muted)]">
                        {t("books.statusLabel")}
                      </span>
                      <div
                        role="tablist"
                        aria-label={t("books.readingStatusAria")}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--shell-recessed)] p-1"
                      >
                        {(
                          [
                            { value: "read", label: t("books.statusRead") },
                            { value: "to_read", label: t("books.statusToRead") },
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
                                ? activePillClasses
                                : "text-[var(--shell-text-secondary)] hover:text-[var(--shell-text-primary)]",
                            ].join(" ")}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {cardStatus === "read" && (
                      <>
                        {/* Stepper del voto a capsula (forma A3, colori A1/A2) */}
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-xs tracking-wide text-[var(--shell-text-muted)]">
                            {t("books.ratingLabel")}
                          </span>
                          <div
                            role="group"
                            aria-label={t("books.ratingLabel")}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--shell-recessed)] p-1"
                          >
                            <button
                              type="button"
                              onClick={() => stepRating(-1)}
                              aria-label={t("common.decreaseValue", {
                                label: t("books.ratingLabel"),
                              })}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--shell-elevated)] text-[var(--shell-text-secondary)] transition-colors hover:text-[var(--shell-text-primary)]"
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
                              className="min-w-[3.75rem] rounded-full px-2.5 py-0.5 text-center tabular-nums"
                            >
                              {cardRating === null ? (
                                <span className="text-base font-light text-[var(--shell-text-muted)]">
                                  --
                                </span>
                              ) : (
                                <>
                                  <span className="text-lg font-medium text-[var(--accent)]">
                                    {cardRating}
                                  </span>
                                  <span className="ml-0.5 text-xs text-[var(--shell-text-muted)]">
                                    {t("books.ratingOutOfTen")}
                                  </span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={cardRating !== null && cardRating >= 10}
                              onClick={() => stepRating(1)}
                              aria-label={t("common.increaseValue", {
                                label: t("books.ratingLabel"),
                              })}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--shell-elevated)] text-[var(--shell-text-secondary)] transition-colors hover:text-[var(--shell-text-primary)] disabled:opacity-35"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Data lettura a pillola */}
                        <div className="flex items-center justify-between gap-4">
                          <label
                            htmlFor={dateInputId}
                            className="text-xs tracking-wide text-[var(--shell-text-muted)]"
                          >
                            {t("books.readDateLabel")}
                          </label>
                          <input
                            id={dateInputId}
                            type="date"
                            value={cardReadAt}
                            onChange={(e) => setCardReadAt(e.target.value)}
                            className="rounded-full border border-[var(--shell-hairline)] bg-[var(--shell-recessed)] px-4 py-1.5 text-sm tabular-nums text-[var(--shell-text-primary)] focus:border-[var(--shell-hairline-strong)] focus:outline-none"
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
                        className="w-full resize-none rounded-[18px] border border-[var(--shell-hairline)] bg-[var(--shell-recessed)] px-4 py-2.5 text-sm leading-relaxed text-[var(--shell-text-primary)] placeholder:text-[var(--shell-text-muted)] focus:border-[var(--shell-hairline-strong)] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Conferma / Scarta a pillola */}
                  <div className="mt-6 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={handleRejectCard}
                      className="rounded-full bg-[var(--shell-recessed)] px-5 py-2 text-sm text-[var(--shell-text-secondary)] transition-colors hover:text-[var(--shell-text-primary)]"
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
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)]">
                      {cardDecision === "confirmed" ? (
                        <Check className="h-4 w-4 text-[var(--accent)]" />
                      ) : (
                        <X className="h-4 w-4 text-[var(--shell-text-muted)]" />
                      )}
                    </span>
                    <span
                      className={
                        cardDecision === "rejected"
                          ? "truncate text-[var(--shell-text-muted)] line-through"
                          : "truncate font-medium text-[var(--shell-text-primary)]"
                      }
                    >
                      {PROTO_CARD.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--shell-recessed)] px-3 py-0.5 text-xs tabular-nums text-[var(--shell-text-secondary)]">
                      {cardDecision === "rejected"
                        ? t("hitl.rejected")
                        : cardStatus === "read" && cardRating !== null
                          ? `${t("books.statusRead")} · ${cardRating}${t("books.ratingOutOfTen")}`
                          : cardStatus === "read"
                            ? t("books.statusRead")
                            : t("books.statusToRead")}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {cardDecision === "confirmed" && (
                      <button
                        type="button"
                        onClick={jumpToLibrary}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent)] hover:opacity-85"
                      >
                        <span>Vedi in libreria</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleEditCard}
                      className="rounded-full bg-[var(--shell-recessed)] px-3.5 py-1.5 text-xs font-medium text-[var(--shell-text-secondary)] hover:text-[var(--shell-text-primary)]"
                    >
                      {t("books.editAction")}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Feedback compensativo dopo conferma HITL: barra a pillola con salto diretto alla Libreria */}
            {feedback && (
              <div
                role="status"
                aria-live="polite"
                className="tabs-toast flex flex-wrap items-center justify-between gap-3 rounded-full px-4 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <span className="truncate font-medium text-[var(--shell-text-primary)]">
                    {feedback.label}
                  </span>
                  <span className="hidden truncate text-[var(--shell-text-muted)] sm:inline">
                    · {feedback.bookTitle}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={jumpToLibrary}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-90"
                  >
                    <span>Vedi in libreria</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    aria-label={t("common.closeNotification")}
                    className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--shell-text-muted)] hover:bg-[var(--shell-recessed)] hover:text-[var(--shell-text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Composer a capsula piena */}
            <form
              onSubmit={handleComposerSubmit}
              className="tabs-composer flex items-center gap-2 rounded-full py-2 pl-5 pr-2"
            >
              <input
                type="text"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder={t("chat.placeholder")}
                aria-label={t("chat.placeholder")}
                className="w-full bg-transparent text-sm text-[var(--shell-text-primary)] placeholder:text-[var(--shell-text-muted)] focus:outline-none sm:text-base"
              />
              <button
                type="submit"
                aria-label={t("chat.sendAria")}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] transition-opacity hover:opacity-90"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </section>
        ) : (
          <section
            role="tabpanel"
            aria-label={t("books.tabLibrary")}
            className="mx-auto w-full max-w-4xl"
          >
            {/* Header filtri libreria */}
            <div className="tabs-sheet p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-extralight tracking-tight text-[var(--shell-text-primary)] sm:text-[28px]">
                    {t("books.tabLibrary")}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--shell-text-muted)]">
                    {counts.read} {t("books.tabRead").toLowerCase()} · {counts.toRead}{" "}
                    {t("books.tabToRead").toLowerCase()}
                  </p>
                </div>

                {/* Tab stato a pillola */}
                <div
                  role="tablist"
                  aria-label={t("books.statusAria")}
                  className="inline-flex rounded-full bg-[var(--shell-recessed)] p-1"
                >
                  {(
                    [
                      { id: "all", label: t("books.ratingAll"), count: counts.all },
                      { id: "read", label: t("books.tabRead"), count: counts.read },
                      { id: "to_read", label: t("books.tabToRead"), count: counts.toRead },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={statusFilter === tab.id}
                      onClick={() => setStatusFilter(tab.id)}
                      className={[
                        "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                        statusFilter === tab.id
                          ? activePillClasses
                          : "text-[var(--shell-text-secondary)] hover:text-[var(--shell-text-primary)]",
                      ].join(" ")}
                    >
                      {tab.label}{" "}
                      <span className="ml-0.5 tabular-nums opacity-80">{tab.count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Ricerca a capsula e filtri a pillola */}
              <div className="mt-5 space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex flex-1 items-center gap-2.5 rounded-full bg-[var(--shell-recessed)] px-4 py-2.5 focus-within:ring-1 focus-within:ring-[var(--shell-hairline-strong)]">
                    <Search className="h-4 w-4 shrink-0 text-[var(--shell-text-muted)]" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t("books.searchPlaceholder")}
                      aria-label={t("books.searchAria")}
                      className="w-full bg-transparent text-sm text-[var(--shell-text-primary)] placeholder:text-[var(--shell-text-muted)] focus:outline-none"
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        aria-label={t("books.clearSearchAria")}
                        className="rounded-full p-0.5 text-[var(--shell-text-muted)] hover:text-[var(--shell-text-primary)]"
                      >
                        <X className="h-4 w-4" />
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
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--shell-recessed)] px-4 py-2.5 text-xs font-medium text-[var(--shell-text-secondary)] transition-colors hover:text-[var(--shell-text-primary)]"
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
                  <div className="flex flex-wrap items-center gap-2">
                    {RATING_FILTER_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRatingFilter(opt.id)}
                        className={[
                          "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
                          ratingFilter === opt.id
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "bg-[var(--shell-recessed)] text-[var(--shell-text-secondary)] hover:text-[var(--shell-text-primary)]",
                        ].join(" ")}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Elenco libri: 1 colonna su mobile, 2 colonne su tablet/desktop (>=768px) */}
            {filteredBooks.length === 0 ? (
              <div className="tabs-card mt-4 py-14 text-center">
                <p className="text-base text-[var(--shell-text-secondary)]">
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
                    className="mt-4 rounded-full bg-[var(--accent-soft)] px-4 py-2 text-xs font-medium text-[var(--accent)] hover:opacity-85"
                  >
                    {t("books.resetFilters")}
                  </button>
                )}
              </div>
            ) : (
              <ul className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {filteredBooks.map((book) => {
                  const isHighRating =
                    book.status === "read" && book.rating !== null && book.rating >= 9;
                  const isHighlighted = highlightedBookId === book.id;

                  return (
                    <li
                      key={book.id}
                      className={[
                        "tabs-card flex items-start gap-4 p-4 sm:p-5",
                        isHighlighted ? "ring-1 ring-[var(--accent)]" : "",
                      ].join(" ")}
                    >
                      <BookCoverBlock
                        title={book.title}
                        coverTone={book.coverTone}
                        hasCover={!NO_COVER_IDS.has(book.id)}
                        size="md"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-normal leading-snug text-[var(--shell-text-primary)] sm:text-lg">
                                {book.title}
                              </h3>
                              {isHighlighted && (
                                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                                  Aggiornato
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-sm text-[var(--shell-text-secondary)]">
                              {book.authors || t("books.unknownAuthor")}
                              {book.year ? ` · ${book.year}` : ""}
                            </p>
                          </div>

                          {/* Voto in cerchio tinto (forma A3, colori A1/A2) oppure pillola Da leggere */}
                          <div className="shrink-0">
                            {book.status === "read" ? (
                              book.rating !== null ? (
                                <div
                                  className={[
                                    "flex h-11 w-11 flex-col items-center justify-center rounded-full tabular-nums",
                                    isHighRating
                                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                                      : "bg-[var(--shell-recessed)] text-[var(--shell-text-primary)]",
                                  ].join(" ")}
                                >
                                  <span className="text-[15px] font-semibold leading-none">
                                    {book.rating}
                                  </span>
                                  <span className="mt-0.5 text-[9px] leading-none opacity-75">
                                    {t("books.ratingOutOfTen")}
                                  </span>
                                </div>
                              ) : (
                                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--shell-recessed)] text-sm font-medium text-[var(--shell-text-muted)] tabular-nums">
                                  --
                                </div>
                              )
                            ) : (
                              <span className="inline-block whitespace-nowrap rounded-full bg-[var(--shell-recessed)] px-3 py-1.5 text-[11px] font-medium text-[var(--shell-text-secondary)]">
                                {t("books.statusToRead")}
                              </span>
                            )}
                          </div>
                        </div>

                        {book.status === "read" && book.readAt && (
                          <p className="mt-1.5 text-xs capitalize text-[var(--shell-text-muted)]">
                            {formatReadDate(book.readAt)}
                          </p>
                        )}
                        {book.note && (
                          <p className="mt-2.5 text-sm italic leading-relaxed text-[var(--shell-text-secondary)]">
                            {book.note}
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
