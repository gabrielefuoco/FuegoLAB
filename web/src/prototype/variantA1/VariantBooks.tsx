// PROTOTIPO — Direzione A1 («Tono su tono», derivata da A). Usa e getta.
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
  type ProtoBook,
} from "../fixtures";
import { BookCoverBlock } from "./BookCoverBlock";
import type { VariantProps } from "./VariantLauncher";
import "./variantA1.css";

const NO_COVER_IDS = new Set(["4", "9"]);

export function VariantBooks({ theme }: VariantProps): JSX.Element {
  const [params, setParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<"chat" | "library">("chat");

  // Stato locale della conversazione dimostrativa
  const [composer, setComposer] = useState("");
  const [extraMessages, setExtraMessages] = useState<string[]>([]);

  // Stato locale della card HITL + libri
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

  const hasActiveFilters =
    search.trim().length > 0 ||
    (statusFilter !== "to_read" && ratingFilter !== "all");

  return (
    <div
      data-theme={theme}
      className="proto-a1 flex h-[calc(100dvh-6rem)] flex-col overflow-hidden bg-[var(--a1-canvas)] text-[var(--a1-text-primary)] md:h-auto md:min-h-[calc(100dvh-6rem)] md:overflow-visible"
    >
      {/* Header arioso tono su tono: nessuna ombra, separazione per superficie */}
      <header className="shrink-0 px-4 pt-4 pb-3 md:mx-auto md:w-full md:max-w-3xl md:px-6 md:pt-7 md:pb-4 lg:max-w-[1380px] lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={goLauncher}
              aria-label={t("launcher.backToLauncher")}
              className="inline-flex h-9 items-center gap-2 rounded-full bg-[var(--a1-surface)] px-3.5 text-xs font-medium text-[var(--a1-text-secondary)] transition-colors hover:bg-[var(--a1-elevated)] hover:text-[var(--a1-text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("common.appName")}</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-xl font-light tracking-tight text-[var(--a1-text-primary)] sm:text-2xl lg:text-3xl">
                  {t("books.appName")}
                </h1>
                <span className="hidden text-xs text-[var(--a1-text-muted)] sm:inline">
                  {t("books.librarianName")} · {t("books.appTagline")}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Switcher in header SOLO per tablet (768–1023px) */}
            <div
              role="tablist"
              aria-label={t("books.appName")}
              className="hidden rounded-full bg-[var(--a1-surface)] p-1 md:inline-flex lg:hidden"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "chat"}
                onClick={() => setActiveTab("chat")}
                className={[
                  "rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                  activeTab === "chat"
                    ? "bg-[var(--a1-accent-soft)] text-[var(--accent)]"
                    : "text-[var(--a1-text-secondary)] hover:text-[var(--a1-text-primary)]",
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
                  "rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                  activeTab === "library"
                    ? "bg-[var(--a1-accent-soft)] text-[var(--accent)]"
                    : "text-[var(--a1-text-secondary)] hover:text-[var(--a1-text-primary)]",
                ].join(" ")}
              >
                {t("books.tabLibrary")}{" "}
                <span className="ml-1 tabular-nums opacity-75">
                  {counts.all}
                </span>
              </button>
            </div>

            {/* Pillola conteggio desktop (>= 1024px) */}
            <div className="hidden items-center gap-2 rounded-full bg-[var(--a1-surface)] px-3.5 py-1.5 text-xs text-[var(--a1-text-secondary)] lg:inline-flex">
              <span className="tabular-nums">
                {counts.read} {t("books.tabRead").toLowerCase()}
              </span>
              <span className="text-[var(--a1-text-muted)]">·</span>
              <span className="tabular-nums">
                {counts.toRead} {t("books.tabToRead").toLowerCase()}
              </span>
            </div>

            <div className="flex items-center gap-1 rounded-full bg-[var(--a1-surface)] p-1">
              <button
                type="button"
                aria-label={t("chat.historyAria")}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--a1-text-secondary)] transition-colors hover:bg-[var(--a1-elevated)] hover:text-[var(--a1-text-primary)]"
              >
                <History className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={t("chat.newChatAria")}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a1-accent-soft)] text-[var(--accent)] transition-opacity hover:opacity-85"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Area principale:
          - < 768px: scroll interno sul pannello attivo (Chat oppure Libreria) con tab fissi in basso
          - 768–1023px: pannello attivo centrato max-w-3xl, controllato dalle pillole in header
          - >= 1024px: split view 45% Chat+HITL / 55% Libreria su max-w-[1380px] */}
      <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 md:mx-auto md:w-full md:max-w-3xl md:flex-none md:overflow-visible md:px-6 md:pb-8 lg:grid lg:max-w-[1380px] lg:grid-cols-[minmax(0,45fr)_minmax(0,55fr)] lg:items-start lg:gap-6 lg:px-8 lg:pb-8">
        {/* COLONNA SINISTRA (45% su desktop): CONVERSAZIONE + HITL + COMPOSER */}
        <section
          aria-label={t("books.tabChat")}
          className={[
            "min-w-0 flex-col rounded-[20px] bg-[var(--a1-surface)] p-5 sm:p-6 lg:flex",
            activeTab === "chat" ? "flex" : "hidden",
          ].join(" ")}
        >
          <div className="mb-5 flex items-center justify-between gap-3">
            <span className="rounded-full bg-[var(--a1-recessed)] px-3 py-1 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--a1-text-muted)]">
              {t("books.librarianName")}
            </span>
            <span className="text-xs text-[var(--a1-text-muted)]">
              {t("books.tabChat")}
            </span>
          </div>

          <div className="space-y-6">
            {/* Messaggio utente: bolla morbida con tinta soft accentata, zero bordi */}
            <div className="flex justify-end">
              <p className="max-w-[88%] rounded-[18px] bg-[var(--a1-accent-soft)] px-4 py-3 text-[15px] leading-relaxed text-[var(--a1-text-primary)]">
                {PROTO_USER_MESSAGE}
              </p>
            </div>

            {/* Risposta assistente con <Markdown> (elenco, tabella, formula KaTeX) */}
            <article className="min-w-0">
              <Markdown
                source={PROTO_ASSISTANT_MESSAGE}
                className="proto-a1-md"
              />
            </article>

            {extraMessages.map((msg, idx) => (
              <div key={`${msg}-${idx}`} className="flex justify-end">
                <p className="max-w-[88%] rounded-[18px] bg-[var(--a1-accent-soft)] px-4 py-3 text-[15px] leading-relaxed text-[var(--a1-text-primary)]">
                  {msg}
                </p>
              </div>
            ))}

            {/* Card HITL completa: livello più chiaro (--a1-elevated) + unico bordo hairline forte */}
            <div className="rounded-[20px] border border-[var(--a1-hairline)] bg-[var(--a1-elevated)] p-5 sm:p-6">
              {cardDecision === "pending" ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-[var(--a1-accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent)]">
                      {cardStatus === "read"
                        ? t("books.headerAddRead")
                        : t("books.headerAddToRead")}
                    </span>
                    <span className="text-[11px] uppercase tracking-[0.12em] text-[var(--a1-text-muted)]">
                      {t("hitl.pendingHeader")}
                    </span>
                  </div>

                  <div className="mt-4 flex items-start gap-4">
                    <BookCoverBlock
                      title={PROTO_CARD.title}
                      coverTone={PROTO_CARD.coverTone}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 pt-0.5">
                      <h2 className="text-xl font-normal tracking-tight text-[var(--a1-text-primary)] sm:text-2xl">
                        {PROTO_CARD.title}
                      </h2>
                      <p className="mt-1 text-sm text-[var(--a1-text-secondary)]">
                        {PROTO_CARD.authors} · {PROTO_CARD.year}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 space-y-4">
                    {/* Switch Letto / Da leggere */}
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-[var(--a1-text-muted)]">
                        {t("books.statusLabel")}
                      </span>
                      <div
                        role="tablist"
                        aria-label={t("books.readingStatusAria")}
                        className="inline-flex rounded-full bg-[var(--a1-recessed)] p-1"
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
                              "rounded-full px-3.5 py-1 text-xs transition-colors",
                              cardStatus === opt.value
                                ? "bg-[var(--a1-elevated)] font-medium text-[var(--a1-text-primary)]"
                                : "text-[var(--a1-text-muted)] hover:text-[var(--a1-text-primary)]",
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
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-medium text-[var(--a1-text-muted)]">
                            {t("books.ratingLabel")}
                          </span>
                          <div
                            role="group"
                            aria-label={t("books.ratingLabel")}
                            className="inline-flex items-center gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => stepRating(-1)}
                              aria-label={t("common.decreaseValue", {
                                label: t("books.ratingLabel"),
                              })}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a1-recessed)] text-[var(--a1-text-secondary)] transition-colors hover:text-[var(--a1-text-primary)]"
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
                              className="min-w-[3.5rem] rounded-full px-2 py-0.5 text-center tabular-nums transition-colors hover:bg-[var(--a1-recessed)]"
                            >
                              {cardRating === null ? (
                                <span className="text-lg font-light text-[var(--a1-text-muted)]">
                                  --
                                </span>
                              ) : (
                                <>
                                  <span className="text-xl font-normal text-[var(--a1-text-primary)]">
                                    {cardRating}
                                  </span>
                                  <span className="ml-0.5 text-xs text-[var(--a1-text-muted)]">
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
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a1-recessed)] text-[var(--a1-text-secondary)] transition-colors hover:text-[var(--a1-text-primary)] disabled:opacity-35"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Data lettura */}
                        <div className="flex items-center justify-between gap-3">
                          <label
                            htmlFor={dateInputId}
                            className="text-xs font-medium text-[var(--a1-text-muted)]"
                          >
                            {t("books.readDateLabel")}
                          </label>
                          <input
                            id={dateInputId}
                            type="date"
                            value={cardReadAt}
                            onChange={(e) => setCardReadAt(e.target.value)}
                            className="rounded-[10px] bg-[var(--a1-recessed)] px-3 py-1.5 text-sm tabular-nums text-[var(--a1-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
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
                        className="w-full resize-none rounded-[12px] bg-[var(--a1-recessed)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--a1-text-primary)] placeholder:text-[var(--a1-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                      />
                    </div>
                  </div>

                  {/* Conferma / Scarta */}
                  <div className="mt-5 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setCardDecision("rejected")}
                      className="rounded-[11px] bg-[var(--a1-recessed)] px-4 py-2 text-sm text-[var(--a1-text-secondary)] transition-colors hover:text-[var(--a1-text-primary)]"
                    >
                      {t("hitl.reject")}
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmCard}
                      className="rounded-[11px] bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-90"
                    >
                      {t("hitl.confirm")}
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-4 text-sm">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--a1-accent-soft)]">
                      {cardDecision === "confirmed" ? (
                        <Check className="h-4 w-4 text-[var(--accent)]" />
                      ) : (
                        <X className="h-4 w-4 text-[var(--a1-text-muted)]" />
                      )}
                    </span>
                    <span
                      className={
                        cardDecision === "rejected"
                          ? "truncate text-[var(--a1-text-muted)] line-through"
                          : "truncate font-medium text-[var(--a1-text-primary)]"
                      }
                    >
                      {PROTO_CARD.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--a1-recessed)] px-2.5 py-0.5 text-xs tabular-nums text-[var(--a1-text-secondary)]">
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
                    className="shrink-0 rounded-full bg-[var(--a1-accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent)] hover:opacity-85"
                  >
                    {t("books.editAction")}
                  </button>
                </div>
              )}
            </div>

            {/* Composer tonale morbido: incavato su superficie senza bordi */}
            <form
              onSubmit={handleComposerSubmit}
              className="flex items-center gap-2 rounded-[14px] bg-[var(--a1-recessed)] p-1.5 pl-4 focus-within:ring-2 focus-within:ring-[var(--accent)]"
            >
              <input
                type="text"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder={t("chat.placeholder")}
                aria-label={t("chat.placeholder")}
                className="w-full bg-transparent text-[15px] text-[var(--a1-text-primary)] placeholder:text-[var(--a1-text-muted)] focus:outline-none"
              />
              <button
                type="submit"
                aria-label={t("chat.sendAria")}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent)] text-[var(--accent-fg)] transition-opacity hover:opacity-90"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>

        {/* COLONNA DESTRA (55% su desktop): LIBRERIA (10 libri, chip, badge voto) */}
        <section
          aria-label={t("books.tabLibrary")}
          className={[
            "min-w-0 flex-col rounded-[20px] bg-[var(--a1-surface)] p-5 sm:p-6 lg:flex",
            activeTab === "library" ? "flex" : "hidden",
          ].join(" ")}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-extralight tracking-tight text-[var(--a1-text-primary)]">
              {t("books.tabLibrary")}
            </h2>

            {/* Tab stato in pillola morbida */}
            <div
              role="tablist"
              aria-label={t("books.statusAria")}
              className="inline-flex rounded-full bg-[var(--a1-recessed)] p-1"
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
                    "rounded-full px-3 py-1 text-xs transition-colors",
                    statusFilter === tab.id
                      ? "bg-[var(--a1-elevated)] font-medium text-[var(--a1-text-primary)]"
                      : "text-[var(--a1-text-muted)] hover:text-[var(--a1-text-primary)]",
                  ].join(" ")}
                >
                  {tab.label}{" "}
                  <span className="ml-0.5 tabular-nums opacity-75">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Ricerca, filtri a pillola e ordinamento */}
          <div className="mt-4 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="flex flex-1 items-center gap-2.5 rounded-[12px] bg-[var(--a1-recessed)] px-3.5 py-2.5 focus-within:ring-2 focus-within:ring-[var(--accent)]">
                <Search className="h-4 w-4 shrink-0 text-[var(--a1-text-muted)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("books.searchPlaceholder")}
                  aria-label={t("books.searchAria")}
                  className="w-full bg-transparent text-sm text-[var(--a1-text-primary)] placeholder:text-[var(--a1-text-muted)] focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label={t("books.clearSearchAria")}
                    className="rounded-full p-0.5 text-[var(--a1-text-muted)] hover:text-[var(--a1-text-primary)]"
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
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] bg-[var(--a1-recessed)] px-3.5 text-xs font-medium text-[var(--a1-text-secondary)] transition-colors hover:text-[var(--a1-text-primary)]"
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
                      "rounded-full px-3.5 py-1.5 text-xs transition-colors",
                      ratingFilter === opt.id
                        ? "bg-[var(--a1-accent-soft)] font-medium text-[var(--accent)]"
                        : "bg-[var(--a1-recessed)] text-[var(--a1-text-secondary)] hover:text-[var(--a1-text-primary)]",
                    ].join(" ")}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Griglia libri tonale: card più chiare (--a1-elevated) separate solo da spazio, 0 bordi, 0 ombre */}
          {filteredBooks.length === 0 ? (
            <div className="mt-6 rounded-[18px] bg-[var(--a1-elevated)] px-6 py-12 text-center">
              <p className="text-base text-[var(--a1-text-secondary)]">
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
                  className="mt-4 rounded-full bg-[var(--a1-accent-soft)] px-4 py-1.5 text-xs font-medium text-[var(--accent)]"
                >
                  {t("books.resetFilters")}
                </button>
              )}
            </div>
          ) : (
            <ul className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              {filteredBooks.map((book) => {
                const isHighRating =
                  book.status === "read" &&
                  book.rating !== null &&
                  book.rating >= 9;

                return (
                  <li
                    key={book.id}
                    className="flex items-start gap-3.5 rounded-[16px] bg-[var(--a1-elevated)] p-4"
                  >
                    <BookCoverBlock
                      title={book.title}
                      coverTone={book.coverTone}
                      hasCover={!NO_COVER_IDS.has(book.id)}
                      size="md"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-[15px] font-medium leading-snug text-[var(--a1-text-primary)]">
                          {book.title}
                        </h3>

                        {/* Badge voto a pillola morbida */}
                        <div className="shrink-0">
                          {book.status === "read" ? (
                            book.rating !== null ? (
                              <span
                                className={[
                                  "inline-flex items-baseline rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums",
                                  isHighRating
                                    ? "bg-[var(--a1-accent-soft)] text-[var(--accent)]"
                                    : "bg-[var(--a1-recessed)] text-[var(--a1-text-primary)]",
                                ].join(" ")}
                              >
                                <span>{book.rating}</span>
                                <span className="ml-0.5 text-[10px] opacity-70">
                                  {t("books.ratingOutOfTen")}
                                </span>
                              </span>
                            ) : (
                              <span className="inline-block rounded-full bg-[var(--a1-recessed)] px-2.5 py-0.5 text-xs tabular-nums text-[var(--a1-text-muted)]">
                                --
                              </span>
                            )
                          ) : (
                            <span className="inline-block rounded-full bg-[var(--a1-recessed)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--a1-text-muted)]">
                              {t("books.statusToRead")}
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="mt-1 text-[13px] text-[var(--a1-text-secondary)]">
                        {book.authors || t("books.unknownAuthor")}
                        {book.year ? ` · ${book.year}` : ""}
                      </p>

                      {book.status === "read" && book.readAt && (
                        <p className="mt-1 text-[11.5px] capitalize text-[var(--a1-text-muted)]">
                          {formatReadDate(book.readAt)}
                        </p>
                      )}

                      {book.note && (
                        <p className="mt-2 rounded-[10px] bg-[var(--a1-surface)] px-2.5 py-1.5 text-[12.5px] italic leading-relaxed text-[var(--a1-text-secondary)]">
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
      </main>

      {/* Tab in basso SOLO su telefono (< 768px) */}
      <nav
        aria-label={t("books.appName")}
        className="shrink-0 bg-[var(--a1-canvas)] px-4 pt-2 pb-3 md:hidden"
      >
        <div
          role="tablist"
          className="grid grid-cols-2 gap-1.5 rounded-[18px] bg-[var(--a1-surface)] p-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "chat"}
            onClick={() => setActiveTab("chat")}
            className={[
              "flex items-center justify-center gap-2 rounded-[12px] py-2.5 text-xs font-medium transition-colors",
              activeTab === "chat"
                ? "bg-[var(--a1-accent-soft)] text-[var(--accent)]"
                : "text-[var(--a1-text-secondary)]",
            ].join(" ")}
          >
            <MessageSquare className="h-4 w-4" />
            <span>{t("books.tabChat")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "library"}
            onClick={() => setActiveTab("library")}
            className={[
              "flex items-center justify-center gap-2 rounded-[12px] py-2.5 text-xs font-medium transition-colors",
              activeTab === "library"
                ? "bg-[var(--a1-accent-soft)] text-[var(--accent)]"
                : "text-[var(--a1-text-secondary)]",
            ].join(" ")}
          >
            <BookOpen className="h-4 w-4" />
            <span>{t("books.tabLibrary")}</span>
            <span className="rounded-full bg-[var(--a1-recessed)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--a1-text-muted)]">
              {counts.all}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
