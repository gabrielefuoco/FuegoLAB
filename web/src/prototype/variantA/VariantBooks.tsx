// PROTOTIPO — Direzione A («Chiaro e arioso»). Usa e getta.
import { useId, useMemo, useState, type FormEvent, type JSX } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  Check,
  History,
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

const NO_COVER_IDS = new Set(["4", "9"]);

export function VariantBooks(_props: VariantProps): JSX.Element {
  const [params, setParams] = useSearchParams();
  const [activeNav, setActiveNav] = useState<"chat" | "library">("chat");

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

  const jumpTo = (target: "chat" | "library") => {
    setActiveNav(target);
    const el = document.getElementById(`proto-a-${target}`);
    el?.scrollIntoView({ behavior: "auto", block: "start" });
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
    <div className="min-h-[100dvh] bg-canvas text-primary">
      {/* Header arioso: solo tipografia, zero barra grigia o bordi pesanti */}
      <header className="mx-auto w-full max-w-2xl px-6 pt-7 pb-6 sm:px-8 sm:pt-10">
        <div className="flex items-center justify-between text-muted">
          <button
            type="button"
            onClick={goLauncher}
            aria-label={t("launcher.backToLauncher")}
            className="inline-flex items-center gap-2 py-1 text-xs tracking-wide hover:text-primary"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("common.appName")}</span>
          </button>

          <div className="flex items-center gap-4">
            <button
              type="button"
              aria-label={t("chat.historyAria")}
              className="p-1 hover:text-primary"
            >
              <History className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={t("chat.newChatAria")}
              className="p-1 text-accent hover:opacity-80"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extralight tracking-tight text-primary sm:text-4xl">
              {t("books.appName")}
            </h1>
            <p className="mt-1 text-xs tracking-wide text-muted">
              {t("books.librarianName")} · {t("books.appTagline")}
            </p>
          </div>

          <nav
            aria-label={t("books.appName")}
            className="flex items-center gap-6 text-sm"
          >
            <button
              type="button"
              onClick={() => jumpTo("chat")}
              className={
                activeNav === "chat"
                  ? "border-b-2 border-accent pb-1 font-medium text-primary"
                  : "pb-1 text-muted hover:text-primary"
              }
            >
              {t("books.tabChat")}
            </button>
            <button
              type="button"
              onClick={() => jumpTo("library")}
              className={
                activeNav === "library"
                  ? "border-b-2 border-accent pb-1 font-medium text-primary"
                  : "pb-1 text-muted hover:text-primary"
              }
            >
              {t("books.tabLibrary")}{" "}
              <span className="ml-1 text-xs tabular-nums text-muted">
                {counts.all}
              </span>
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl px-6 pb-28 sm:px-8">
        {/* SEZIONE 1: CONVERSAZIONE + HITL (colonna di lettura unica e ariosa) */}
        <section id="proto-a-chat" className="pt-4">
          <div className="space-y-10">
            {/* Messaggio utente: superficie quasi invisibile, nessun bordo */}
            <div className="flex justify-end">
              <p className="max-w-[85%] rounded-2xl bg-surface/65 px-5 py-3.5 text-[15px] leading-relaxed text-primary">
                {PROTO_USER_MESSAGE}
              </p>
            </div>

            {/* Risposta assistente con Markdown GFM + KaTeX */}
            <article className="min-w-0">
              <p className="mb-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted">
                {t("books.librarianName")}
              </p>
              <Markdown
                source={PROTO_ASSISTANT_MESSAGE}
                className="text-[16px] leading-[1.75]"
              />
            </article>

            {extraMessages.map((msg, idx) => (
              <div key={`${msg}-${idx}`} className="flex justify-end">
                <p className="max-w-[85%] rounded-2xl bg-surface/65 px-5 py-3.5 text-[15px] leading-relaxed text-primary">
                  {msg}
                </p>
              </div>
            ))}

            {/* Card HITL: foglio leggero su tela bianca, aria generosa */}
            <div className="rounded-2xl border border-subtle/80 bg-canvas p-6 sm:p-8">
              {cardDecision === "pending" ? (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium tracking-wide text-accent">
                      {cardStatus === "read"
                        ? t("books.headerAddRead")
                        : t("books.headerAddToRead")}
                    </span>
                    <span className="text-[11px] uppercase tracking-[0.14em] text-muted">
                      {t("hitl.pendingHeader")}
                    </span>
                  </div>

                  <div className="mt-5 flex items-start gap-5">
                    <BookCoverBlock
                      title={PROTO_CARD.title}
                      coverTone={PROTO_CARD.coverTone}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 pt-0.5">
                      <h2 className="text-2xl font-normal tracking-tight text-primary">
                        {PROTO_CARD.title}
                      </h2>
                      <p className="mt-1 text-sm text-secondary">
                        {PROTO_CARD.authors} · {PROTO_CARD.year}
                      </p>
                    </div>
                  </div>

                  <div className="mt-7 space-y-6">
                    {/* Switch Letto / Da leggere */}
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-xs tracking-wide text-muted">
                        {t("books.statusLabel")}
                      </span>
                      <div
                        role="tablist"
                        aria-label={t("books.readingStatusAria")}
                        className="flex items-center gap-5 text-sm"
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
                            className={
                              cardStatus === opt.value
                                ? "border-b-2 border-accent pb-0.5 font-medium text-primary"
                                : "pb-0.5 text-muted hover:text-primary"
                            }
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
                            className="inline-flex items-center gap-3"
                          >
                            <button
                              type="button"
                              onClick={() => stepRating(-1)}
                              aria-label={t("common.decreaseValue", {
                                label: t("books.ratingLabel"),
                              })}
                              className="flex h-8 w-8 items-center justify-center rounded-full text-secondary hover:bg-surface hover:text-primary"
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
                              className="min-w-[3.5rem] text-center tabular-nums"
                            >
                              {cardRating === null ? (
                                <span className="text-lg font-light text-muted">
                                  --
                                </span>
                              ) : (
                                <>
                                  <span className="text-2xl font-light text-primary">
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
                              className="flex h-8 w-8 items-center justify-center rounded-full text-secondary hover:bg-surface hover:text-primary disabled:opacity-35"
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
                            className="border-b border-subtle bg-transparent py-1 text-sm tabular-nums text-primary focus:border-strong focus:outline-none"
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
                        className="w-full resize-none border-b border-subtle bg-transparent py-2 text-sm leading-relaxed text-primary placeholder:text-muted focus:border-strong focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Conferma / Scarta */}
                  <div className="mt-7 flex items-center justify-end gap-6">
                    <button
                      type="button"
                      onClick={() => setCardDecision("rejected")}
                      className="text-sm text-muted hover:text-primary"
                    >
                      {t("hitl.reject")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardDecision("confirmed")}
                      className="rounded-full bg-accent px-6 py-2 text-sm font-medium text-accent-fg hover:opacity-90"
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
                    <span className="shrink-0 text-xs text-secondary tabular-nums">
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
                    className="shrink-0 text-xs font-medium text-accent hover:underline"
                  >
                    {t("books.editAction")}
                  </button>
                </div>
              )}
            </div>

            {/* Composer minimale a riga aperta */}
            <form
              onSubmit={handleComposerSubmit}
              className="flex items-center gap-3 border-b border-subtle pb-3 pt-2 focus-within:border-strong"
            >
              <input
                type="text"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder={t("chat.placeholder")}
                aria-label={t("chat.placeholder")}
                className="w-full bg-transparent text-base text-primary placeholder:text-muted focus:outline-none"
              />
              <button
                type="submit"
                aria-label={t("chat.sendAria")}
                className="shrink-0 p-1.5 text-accent hover:opacity-80 disabled:opacity-35"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>

        {/* SEZIONE 2: LIBRERIA (righe alte, colonna singola, respiro verticale) */}
        <section
          id="proto-a-library"
          className="mt-20 border-t border-subtle/60 pt-16 sm:mt-24 sm:pt-20"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h2 className="text-3xl font-extralight tracking-tight text-primary">
              {t("books.tabLibrary")}
            </h2>

            {/* Tab stato senza scatole */}
            <div
              role="tablist"
              aria-label={t("books.statusAria")}
              className="flex items-center gap-5 text-sm"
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
                  className={
                    statusFilter === tab.id
                      ? "border-b-2 border-accent pb-1 font-medium text-primary"
                      : "pb-1 text-muted hover:text-primary"
                  }
                >
                  {tab.label}{" "}
                  <span className="ml-0.5 text-xs tabular-nums text-muted">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Ricerca e filtri leggeri */}
          <div className="mt-8 space-y-5">
            <div className="flex items-center gap-3 border-b border-subtle pb-2.5 focus-within:border-strong">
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
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  {RATING_FILTER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRatingFilter(opt.id)}
                      className={
                        ratingFilter === opt.id
                          ? "font-medium text-accent underline underline-offset-4"
                          : "text-muted hover:text-primary"
                      }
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
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-secondary hover:text-primary"
                >
                  <ArrowDownWideNarrow className="h-3.5 w-3.5 text-accent" />
                  {sortMode === "recent"
                    ? t("books.sortRecent")
                    : t("books.sortRating")}
                </button>
              </div>
            )}
          </div>

          {/* Elenco libri: righe alte, zero griglia di card */}
          {filteredBooks.length === 0 ? (
            <div className="py-16 text-center">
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
                  className="mt-3 text-sm font-medium text-accent hover:underline"
                >
                  {t("books.resetFilters")}
                </button>
              )}
            </div>
          ) : (
            <ul className="mt-6 divide-y divide-subtle/50">
              {filteredBooks.map((book) => (
                <li
                  key={book.id}
                  className="flex items-start gap-5 py-6 sm:gap-6 sm:py-7"
                >
                  <BookCoverBlock
                    title={book.title}
                    coverTone={book.coverTone}
                    hasCover={!NO_COVER_IDS.has(book.id)}
                    size="md"
                  />

                  <div className="min-w-0 flex-1">
                    <h3 className="text-lg font-normal leading-snug text-primary sm:text-xl">
                      {book.title}
                    </h3>
                    <p className="mt-1 text-sm text-secondary">
                      {book.authors || t("books.unknownAuthor")}
                      {book.year ? ` · ${book.year}` : ""}
                    </p>
                    {book.status === "read" && book.readAt && (
                      <p className="mt-1.5 text-xs capitalize text-muted">
                        {formatReadDate(book.readAt)}
                      </p>
                    )}
                    {book.note && (
                      <p className="mt-3 text-sm italic leading-relaxed text-secondary">
                        {book.note}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 pt-0.5 text-right">
                    {book.status === "read" ? (
                      book.rating !== null ? (
                        <div className="tabular-nums">
                          <span className="text-2xl font-light text-primary">
                            {book.rating}
                          </span>
                          <span className="ml-0.5 text-xs text-muted">
                            {t("books.ratingOutOfTen")}
                          </span>
                        </div>
                      ) : (
                        <span className="text-lg font-light text-muted">
                          --
                        </span>
                      )
                    ) : (
                      <span className="text-xs text-muted">
                        {t("books.statusToRead")}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
