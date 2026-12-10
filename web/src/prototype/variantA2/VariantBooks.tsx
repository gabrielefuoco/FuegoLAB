// PROTOTIPO — Direzione A2 («Carta morbida»). Usa e getta.
import { useId, useMemo, useState, type FormEvent, type JSX } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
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
} from "../fixtures";
import { BookCoverBlock } from "./BookCoverBlock";
import type { VariantProps } from "./VariantLauncher";
import "./soft-paper.css";

const NO_COVER_IDS = new Set(["4", "9"]);

export function VariantBooks({ theme }: VariantProps): JSX.Element {
  const [params, setParams] = useSearchParams();
  // Su mobile (<768px) e tablet (768-1023px) mostra una vista alla volta;
  // su desktop (>=1024px) entrambe sono visibili nello split view 45% / 55%.
  const [activeTab, setActiveTab] = useState<"chat" | "library">("chat");

  // Stato locale della conversazione dimostrativa
  const [composer, setComposer] = useState("");
  const [extraMessages, setExtraMessages] = useState<string[]>([]);

  // Stato locale della card HITL
  const dateInputId = useId();
  const noteInputId = useId();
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

  // Stato locale filtri libreria
  const [statusFilter, setStatusFilter] = useState<"all" | "read" | "to_read">(
    "all",
  );
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");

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

  const counts = useMemo(() => {
    let read = 0;
    let toRead = 0;
    for (const book of PROTO_BOOKS) {
      if (book.status === "read") read++;
      else toRead++;
    }
    return { all: PROTO_BOOKS.length, read, toRead };
  }, []);

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = PROTO_BOOKS.filter((book) => {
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
  }, [statusFilter, search, ratingFilter, sortMode]);

  const hasActiveFilters =
    search.trim().length > 0 ||
    (statusFilter !== "to_read" && ratingFilter !== "all");

  return (
    <div
      data-a2-theme={theme}
      className="a2-root flex min-h-[100dvh] flex-col"
    >
      {/* Header arioso: nav back + azioni chat + switch solo su tablet (768–1023px) */}
      <header className="mx-auto w-full max-w-[1360px] px-5 pt-6 pb-4 sm:px-8 lg:pt-8">
        <div className="flex items-center justify-between text-muted">
          <button
            type="button"
            onClick={goLauncher}
            aria-label={t("launcher.backToLauncher")}
            className="a2-control inline-flex items-center gap-2 px-2.5 py-1.5 text-xs tracking-wide hover:bg-surface hover:text-primary"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("common.appName")}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={t("chat.historyAria")}
              className="a2-control p-2 hover:bg-surface hover:text-primary"
            >
              <History className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={t("chat.newChatAria")}
              className="a2-control bg-accent-soft p-2 text-accent hover:opacity-85"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-b border-subtle pb-4">
          <div>
            <h1 className="text-3xl font-extralight tracking-tight text-primary sm:text-4xl">
              {t("books.appName")}
            </h1>
            <p className="mt-1 text-xs tracking-wide text-muted">
              {t("books.librarianName")} · {t("books.appTagline")}
            </p>
          </div>

          {/* Selettore vista solo su tablet (768–1023px); mobile usa tab in basso, desktop ha split view */}
          <div
            role="tablist"
            aria-label={t("books.appName")}
            className="a2-pill hidden bg-surface p-1 md:inline-flex lg:hidden"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "chat"}
              onClick={() => setActiveTab("chat")}
              className={[
                "a2-pill px-4 py-1.5 text-xs font-medium transition-colors",
                activeTab === "chat"
                  ? "bg-accent text-accent-fg"
                  : "text-secondary hover:text-primary",
              ].join(" ")}
            >
              {t("books.tabChat")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "library"}
              onClick={() => setActiveTab("library")}
              className={[
                "a2-pill px-4 py-1.5 text-xs font-medium transition-colors",
                activeTab === "library"
                  ? "bg-accent text-accent-fg"
                  : "text-secondary hover:text-primary",
              ].join(" ")}
            >
              {t("books.tabLibrary")}{" "}
              <span className="ml-1 tabular-nums opacity-80">{counts.all}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main responsive:
          - <768px: 1 colonna (Chat oppure Libreria, guidata dalla tab bar in basso)
          - 768–1023px: 1 vista centrata (max-w-3xl) con griglia 2 colonne in Libreria
          - >=1024px: split view 45% Chat (sx) + 55% Libreria (dx) su max-w-[1360px] */}
      <main className="mx-auto w-full max-w-[1360px] flex-1 px-5 pt-4 pb-8 sm:px-8 lg:pb-12">
        <div className="mx-auto max-w-3xl lg:grid lg:max-w-none lg:grid-cols-[minmax(0,45fr)_minmax(0,55fr)] lg:items-start lg:gap-8">
          {/* COLONNA SINISTRA (45% su desktop): CONVERSAZIONE + CARD HITL + COMPOSER */}
          <section
            aria-label={t("books.tabChat")}
            className={
              activeTab === "chat" ? "block min-w-0" : "hidden min-w-0 lg:block"
            }
          >
            <div className="space-y-6">
              {/* Messaggio utente: bolla carta morbida leggermente tintata */}
              <div className="flex justify-end">
                <p className="a2-bubble-user max-w-[88%] px-5 py-3.5 text-[15px] leading-relaxed text-primary">
                  {PROTO_USER_MESSAGE}
                </p>
              </div>

              {/* Risposta assistente in foglio carta sollevato dall'ombra (nessun bordo) */}
              <article className="a2-sheet min-w-0 p-5 sm:p-6">
                <div className="mb-3 flex items-center gap-2">
                  <span className="a2-pill bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium tracking-wide text-accent">
                    {t("books.librarianName")}
                  </span>
                </div>
                <Markdown
                  source={PROTO_ASSISTANT_MESSAGE}
                  className="text-[15px] leading-[1.7] sm:text-[15.5px]"
                />
              </article>

              {extraMessages.map((msg, idx) => (
                <div key={`${msg}-${idx}`} className="flex justify-end">
                  <p className="a2-bubble-user max-w-[88%] px-5 py-3.5 text-[15px] leading-relaxed text-primary">
                    {msg}
                  </p>
                </div>
              ))}

              {/* Card HITL completa: hairline 1px solo quando in attesa di conferma */}
              <div
                className={
                  cardDecision === "pending"
                    ? "a2-hitl-pending p-5 sm:p-6"
                    : "a2-card p-5"
                }
              >
                {cardDecision === "pending" ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="a2-pill bg-accent-soft px-3 py-1 text-xs font-medium text-accent">
                        {cardStatus === "read"
                          ? t("books.headerAddRead")
                          : t("books.headerAddToRead")}
                      </span>
                      <span className="text-[11px] uppercase tracking-[0.12em] text-muted">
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
                        <h2 className="text-xl font-normal tracking-tight text-primary sm:text-2xl">
                          {PROTO_CARD.title}
                        </h2>
                        <p className="mt-1 text-sm text-secondary">
                          {PROTO_CARD.authors} · {PROTO_CARD.year}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 space-y-5">
                      {/* Switch Letto / Da leggere */}
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-xs tracking-wide text-muted">
                          {t("books.statusLabel")}
                        </span>
                        <div
                          role="tablist"
                          aria-label={t("books.readingStatusAria")}
                          className="a2-pill inline-flex bg-surface p-1"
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
                                "a2-pill px-3.5 py-1 text-xs font-medium transition-colors",
                                cardStatus === opt.value
                                  ? "bg-accent text-accent-fg"
                                  : "text-secondary hover:text-primary",
                              ].join(" ")}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {cardStatus === "read" && (
                        <>
                          {/* Stepper del voto */}
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-xs tracking-wide text-muted">
                              {t("books.ratingLabel")}
                            </span>
                            <div
                              role="group"
                              aria-label={t("books.ratingLabel")}
                              className="inline-flex items-center gap-2.5"
                            >
                              <button
                                type="button"
                                onClick={() => stepRating(-1)}
                                aria-label={t("common.decreaseValue", {
                                  label: t("books.ratingLabel"),
                                })}
                                className="a2-control flex h-8 w-8 items-center justify-center bg-surface text-secondary hover:text-primary"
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
                                className="a2-pill min-w-[4rem] bg-accent-soft px-3 py-1 text-center tabular-nums"
                              >
                                {cardRating === null ? (
                                  <span className="text-base font-light text-muted">
                                    --
                                  </span>
                                ) : (
                                  <>
                                    <span className="text-lg font-medium text-accent">
                                      {cardRating}
                                    </span>
                                    <span className="ml-0.5 text-xs text-muted">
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
                                className="a2-control flex h-8 w-8 items-center justify-center bg-surface text-secondary hover:text-primary disabled:opacity-35"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Data lettura */}
                          <div className="flex items-center justify-between gap-4">
                            <label
                              htmlFor={dateInputId}
                              className="text-xs tracking-wide text-muted"
                            >
                              {t("books.readDateLabel")}
                            </label>
                            <input
                              id={dateInputId}
                              type="date"
                              value={cardReadAt}
                              onChange={(e) => setCardReadAt(e.target.value)}
                              className="a2-control border border-subtle bg-surface px-3 py-1.5 text-sm tabular-nums text-primary focus:border-strong focus:outline-none"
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
                          className="a2-control w-full resize-none border border-subtle bg-surface px-3.5 py-2.5 text-sm leading-relaxed text-primary placeholder:text-muted focus:border-strong focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Conferma / Scarta (bottoni a raggio medio 10px) */}
                    <div className="mt-6 flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => setCardDecision("rejected")}
                        className="a2-control px-4 py-2 text-sm text-secondary hover:bg-surface hover:text-primary"
                      >
                        {t("hitl.reject")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCardDecision("confirmed")}
                        className="a2-control bg-accent px-5 py-2 text-sm font-medium text-accent-fg hover:opacity-90"
                      >
                        {t("hitl.confirm")}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-4 text-sm">
                    <div className="flex min-w-0 items-center gap-3">
                      {cardDecision === "confirmed" ? (
                        <Check className="h-4 w-4 shrink-0 text-accent" />
                      ) : (
                        <X className="h-4 w-4 shrink-0 text-muted" />
                      )}
                      <span
                        className={
                          cardDecision === "rejected"
                            ? "truncate text-muted line-through"
                            : "truncate font-medium text-primary"
                        }
                      >
                        {PROTO_CARD.title}
                      </span>
                      <span className="a2-pill shrink-0 bg-surface px-2.5 py-0.5 text-xs text-secondary tabular-nums">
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
                      className="a2-control shrink-0 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent-soft"
                    >
                      {t("books.editAction")}
                    </button>
                  </div>
                )}
              </div>

              {/* Composer in foglio morbido (input & bottone 10px) */}
              <form
                onSubmit={handleComposerSubmit}
                className="a2-sheet flex items-center gap-2.5 p-2.5 pl-4"
              >
                <input
                  type="text"
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  placeholder={t("chat.placeholder")}
                  aria-label={t("chat.placeholder")}
                  className="a2-control w-full bg-transparent py-1.5 text-sm text-primary placeholder:text-muted focus:outline-none sm:text-base"
                />
                <button
                  type="submit"
                  aria-label={t("chat.sendAria")}
                  className="a2-control inline-flex h-9 w-9 shrink-0 items-center justify-center bg-accent text-accent-fg hover:opacity-90 disabled:opacity-35"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </div>
          </section>

          {/* COLONNA DESTRA (55% su desktop): LIBRERIA CON 10 LIBRI, CHIP A PILLOLA E BADGE VOTO */}
          <section
            aria-label={t("books.tabLibrary")}
            className={
              activeTab === "library"
                ? "block min-w-0"
                : "hidden min-w-0 lg:block"
            }
          >
            <div className="a2-sheet p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-extralight tracking-tight text-primary sm:text-[28px]">
                  {t("books.tabLibrary")}
                </h2>

                {/* Tab stato a pillola */}
                <div
                  role="tablist"
                  aria-label={t("books.statusAria")}
                  className="a2-pill inline-flex bg-surface p-1"
                >
                  {(
                    [
                      {
                        id: "all",
                        label: t("books.ratingAll"),
                        count: counts.all,
                      },
                      {
                        id: "read",
                        label: t("books.tabRead"),
                        count: counts.read,
                      },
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
                        "a2-pill px-3 py-1 text-xs font-medium transition-colors",
                        statusFilter === tab.id
                          ? "bg-accent text-accent-fg"
                          : "text-secondary hover:text-primary",
                      ].join(" ")}
                    >
                      {tab.label}{" "}
                      <span className="ml-0.5 tabular-nums opacity-80">
                        {tab.count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Ricerca (10px) e filtri a chip pillola */}
              <div className="mt-5 space-y-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="a2-control flex flex-1 items-center gap-2.5 bg-surface px-3.5 py-2.5 focus-within:ring-1 focus-within:ring-strong">
                    <Search className="h-4 w-4 shrink-0 text-muted" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t("books.searchPlaceholder")}
                      aria-label={t("books.searchAria")}
                      className="w-full bg-transparent text-sm text-primary placeholder:text-muted focus:outline-none"
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        aria-label={t("books.clearSearchAria")}
                        className="text-muted hover:text-primary"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {statusFilter !== "to_read" && (
                    <button
                      type="button"
                      onClick={() =>
                        setSortMode((m) =>
                          m === "recent" ? "rating" : "recent",
                        )
                      }
                      title={t("books.sortTitle")}
                      aria-label={t("books.sortAria", {
                        mode:
                          sortMode === "recent"
                            ? t("books.sortRecent")
                            : t("books.sortRating"),
                      })}
                      className="a2-control inline-flex shrink-0 items-center gap-1.5 bg-surface px-3.5 py-2.5 text-xs font-medium text-secondary hover:text-primary"
                    >
                      <ArrowDownWideNarrow className="h-3.5 w-3.5 text-accent" />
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
                          "a2-pill px-3 py-1 text-xs font-medium transition-colors",
                          ratingFilter === opt.id
                            ? "bg-accent-soft text-accent"
                            : "bg-surface text-secondary hover:text-primary",
                        ].join(" ")}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Elenco libri: card morbide sollevate dall'ombra, niente bordi.
                Tablet (768–1023px): 2 colonne; Mobile e split-view desktop: 1 colonna ariosa. */}
            {filteredBooks.length === 0 ? (
              <div className="a2-card mt-4 py-14 text-center">
                <p className="text-base text-secondary">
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
                    className="a2-control mt-4 bg-accent-soft px-4 py-2 text-xs font-medium text-accent hover:opacity-85"
                  >
                    {t("books.resetFilters")}
                  </button>
                )}
              </div>
            ) : (
              <ul className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-1">
                {filteredBooks.map((book) => (
                  <li
                    key={book.id}
                    className="a2-card flex items-start gap-4 p-4 sm:gap-5 sm:p-5"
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
                          <h3 className="text-base font-normal leading-snug text-primary sm:text-lg">
                            {book.title}
                          </h3>
                          <p className="mt-0.5 text-sm text-secondary">
                            {book.authors || t("books.unknownAuthor")}
                            {book.year ? ` · ${book.year}` : ""}
                          </p>
                        </div>

                        {/* Badge voto a pillola con tinta soft */}
                        <div className="shrink-0 pt-0.5">
                          {book.status === "read" ? (
                            book.rating !== null ? (
                              <span
                                className={[
                                  "a2-pill inline-flex items-baseline gap-0.5 px-3 py-1 tabular-nums",
                                  book.rating >= 9
                                    ? "bg-accent-soft text-accent"
                                    : "bg-surface text-primary",
                                ].join(" ")}
                              >
                                <span className="text-base font-medium">
                                  {book.rating}
                                </span>
                                <span className="text-[11px] text-muted">
                                  {t("books.ratingOutOfTen")}
                                </span>
                              </span>
                            ) : (
                              <span className="a2-pill inline-flex bg-surface px-3 py-1 text-xs font-medium text-muted tabular-nums">
                                --
                              </span>
                            )
                          ) : (
                            <span className="a2-pill inline-flex bg-surface px-3 py-1 text-xs font-medium text-secondary">
                              {t("books.statusToRead")}
                            </span>
                          )}
                        </div>
                      </div>

                      {book.status === "read" && book.readAt && (
                        <p className="mt-1.5 text-xs capitalize text-muted">
                          {formatReadDate(book.readAt)}
                        </p>
                      )}
                      {book.note && (
                        <p className="mt-2.5 text-sm italic leading-relaxed text-secondary">
                          {book.note}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>

      {/* Tab bar in basso SOLO su mobile (< 768px) */}
      <nav
        aria-label={t("books.appName")}
        className="a2-bottom-bar sticky bottom-0 z-30 mt-auto px-4 py-2.5 md:hidden"
      >
        <div
          role="tablist"
          aria-label={t("books.appName")}
          className="mx-auto grid max-w-sm grid-cols-2 gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "chat"}
            onClick={() => setActiveTab("chat")}
            className={[
              "a2-pill inline-flex items-center justify-center gap-2 py-2.5 text-xs font-medium transition-colors",
              activeTab === "chat"
                ? "bg-accent text-accent-fg"
                : "bg-surface text-secondary",
            ].join(" ")}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>{t("books.tabChat")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "library"}
            onClick={() => setActiveTab("library")}
            className={[
              "a2-pill inline-flex items-center justify-center gap-2 py-2.5 text-xs font-medium transition-colors",
              activeTab === "library"
                ? "bg-accent text-accent-fg"
                : "bg-surface text-secondary",
            ].join(" ")}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>
              {t("books.tabLibrary")}{" "}
              <span className="tabular-nums opacity-85">{counts.all}</span>
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
