// PROTOTIPO — Direzione A3 («Capsule»). Usa e getta.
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

const NO_COVER_IDS = new Set(["4", "9"]);

function ratingCircleBg(rating: number | null): string {
  if (rating === null) return "bg-[var(--a3-sabbia-badge)]";
  if (rating >= 9) return "bg-[var(--a3-salvia-badge)]";
  if (rating >= 7) return "bg-[var(--a3-lavanda-badge)]";
  return "bg-[var(--a3-pesca-badge)]";
}

export function VariantBooks({ theme }: VariantProps): JSX.Element {
  const [params, setParams] = useSearchParams();
  const [mobileTab, setMobileTab] = useState<"chat" | "library">("chat");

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
      data-a3-theme={theme}
      className="a3-root min-h-[100dvh] bg-canvas text-primary"
    >
      {/* Header arioso a piena larghezza desktop, nessuna linea né bordo */}
      <header className="mx-auto w-full max-w-[1440px] px-4 pt-4 pb-3 sm:px-6 lg:px-8 lg:pt-5 lg:pb-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={goLauncher}
              aria-label={t("launcher.backToLauncher")}
              className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[var(--a3-sabbia)] px-3.5 py-2 text-xs font-medium text-primary hover:bg-[var(--a3-salvia)] focus-visible:outline-none"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("common.appName")}</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-baseline gap-3">
                <h1 className="text-2xl font-extralight tracking-tight text-primary sm:text-3xl">
                  {t("books.appName")}
                </h1>
                <span className="hidden rounded-full bg-[var(--a3-lavanda)] px-3 py-0.5 text-[11px] font-medium text-secondary sm:inline-block">
                  {t("books.librarianName")}
                </span>
              </div>
              <p className="truncate text-xs text-muted">
                {t("books.appTagline")}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label={t("chat.historyAria")}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--a3-sabbia)] text-secondary hover:bg-[var(--a3-lavanda)] hover:text-primary"
            >
              <History className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={t("chat.newChatAria")}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--a3-salvia-badge)] text-primary hover:opacity-85"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Split view su desktop >= 1024px (45% chat / 55% libreria); colonna singola < 1024px con tab in basso */}
      <main className="mx-auto w-full max-w-[1440px] px-4 pb-28 sm:px-6 lg:grid lg:grid-cols-[minmax(0,45fr)_minmax(0,55fr)] lg:items-start lg:gap-8 lg:px-8 lg:pb-16">
        {/* COLONNA SINISTRA (45%): CHAT + MARKDOWN + CARD HITL + COMPOSER */}
        <section
          aria-label={t("books.tabChat")}
          className={[
            "mx-auto w-full max-w-2xl lg:mx-0 lg:max-w-none",
            mobileTab !== "chat" ? "hidden lg:block" : "block",
          ].join(" ")}
        >
          <div className="space-y-4">
            {/* Messaggio utente in capsula lavanda */}
            <div className="flex justify-end">
              <p className="max-w-[88%] rounded-[24px] bg-[var(--a3-lavanda)] px-5 py-3 text-[15px] leading-relaxed text-primary">
                {PROTO_USER_MESSAGE}
              </p>
            </div>

            {/* Risposta assistente con Markdown GFM + KaTeX */}
            <article className="min-w-0">
              <span className="mb-2 inline-block rounded-full bg-[var(--a3-sabbia)] px-3.5 py-1 text-[11px] font-medium uppercase tracking-[0.14em] text-secondary">
                {t("books.librarianName")}
              </span>
              <Markdown
                source={PROTO_ASSISTANT_MESSAGE}
                className="a3-prose text-[15px] leading-[1.65]"
              />
            </article>

            {extraMessages.map((msg, idx) => (
              <div key={`${msg}-${idx}`} className="flex justify-end">
                <p className="max-w-[88%] rounded-[24px] bg-[var(--a3-lavanda)] px-5 py-3.5 text-[15px] leading-relaxed text-primary">
                  {msg}
                </p>
              </div>
            ))}

            {/* Card HITL: UNICO elemento in rilievo (ombra minima, zero bordi) */}
            <div
              className="rounded-[28px] bg-[var(--a3-hitl-bg)] p-5 sm:p-7"
              style={{ boxShadow: "var(--a3-hitl-shadow)" }}
            >
              {cardDecision === "pending" ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-[var(--a3-salvia-badge)] px-3.5 py-1 text-xs font-medium text-primary">
                      {cardStatus === "read"
                        ? t("books.headerAddRead")
                        : t("books.headerAddToRead")}
                    </span>
                    <span className="text-[11px] uppercase tracking-[0.12em] text-muted">
                      {t("hitl.pendingHeader")}
                    </span>
                  </div>

                  <div className="mt-5 flex items-center gap-4 sm:gap-5">
                    <BookCoverBlock
                      title={PROTO_CARD.title}
                      coverTone={PROTO_CARD.coverTone}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-2xl font-normal tracking-tight text-primary">
                        {PROTO_CARD.title}
                      </h2>
                      <p className="mt-1 text-sm text-secondary">
                        {PROTO_CARD.authors} · {PROTO_CARD.year}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 space-y-4">
                    {/* Switch Letto / Da leggere a capsula */}
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-secondary">
                        {t("books.statusLabel")}
                      </span>
                      <div
                        role="tablist"
                        aria-label={t("books.readingStatusAria")}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--a3-sabbia)] p-1"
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
                              "rounded-full px-4 py-1.5 text-xs font-medium",
                              cardStatus === opt.value
                                ? "bg-[var(--a3-salvia-badge)] text-primary"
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
                        {/* Stepper del voto a capsula */}
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-medium text-secondary">
                            {t("books.ratingLabel")}
                          </span>
                          <div
                            role="group"
                            aria-label={t("books.ratingLabel")}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--a3-pesca)] p-1"
                          >
                            <button
                              type="button"
                              onClick={() => stepRating(-1)}
                              aria-label={t("common.decreaseValue", {
                                label: t("books.ratingLabel"),
                              })}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-canvas/80 text-primary hover:bg-canvas"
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
                              className="min-w-[3.5rem] px-2 text-center tabular-nums"
                            >
                              {cardRating === null ? (
                                <span className="text-base font-medium text-muted">
                                  --
                                </span>
                              ) : (
                                <>
                                  <span className="text-lg font-semibold text-primary">
                                    {cardRating}
                                  </span>
                                  <span className="ml-0.5 text-xs text-secondary">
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
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-canvas/80 text-primary hover:bg-canvas disabled:opacity-35"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Data lettura in pillola */}
                        <div className="flex items-center justify-between gap-3">
                          <label
                            htmlFor={dateInputId}
                            className="text-xs font-medium text-secondary"
                          >
                            {t("books.readDateLabel")}
                          </label>
                          <input
                            id={dateInputId}
                            type="date"
                            value={cardReadAt}
                            onChange={(e) => setCardReadAt(e.target.value)}
                            className="rounded-full bg-[var(--a3-sabbia)] px-4 py-1.5 text-sm tabular-nums text-primary focus:outline-none"
                          />
                        </div>
                      </>
                    )}

                    {/* Nota personale in capsula morbida */}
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
                        className="w-full resize-none rounded-[20px] bg-[var(--a3-sabbia)] px-4 py-3 text-sm leading-relaxed text-primary placeholder:text-muted focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Conferma / Scarta a pillole */}
                  <div className="mt-6 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setCardDecision("rejected")}
                      className="rounded-full bg-[var(--a3-sabbia)] px-5 py-2.5 text-sm font-medium text-secondary hover:text-primary"
                    >
                      {t("hitl.reject")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardDecision("confirmed")}
                      className="rounded-full bg-[var(--accent)] px-6 py-2.5 text-sm font-medium text-[var(--accent-fg)] hover:opacity-90"
                    >
                      {t("hitl.confirm")}
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={[
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        cardDecision === "confirmed"
                          ? "bg-[var(--a3-salvia-badge)] text-primary"
                          : "bg-[var(--a3-pesca-badge)] text-secondary",
                      ].join(" ")}
                    >
                      {cardDecision === "confirmed" ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <X className="h-4 w-4" />
                      )}
                    </span>
                    <span
                      className={
                        cardDecision === "rejected"
                          ? "truncate text-muted line-through"
                          : "truncate font-medium text-primary"
                      }
                    >
                      {PROTO_CARD.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--a3-sabbia)] px-3 py-1 text-xs text-secondary tabular-nums">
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
                    className="shrink-0 rounded-full bg-[var(--a3-lavanda-badge)] px-3.5 py-1.5 text-xs font-medium text-primary hover:opacity-85"
                  >
                    {t("books.editAction")}
                  </button>
                </div>
              )}
            </div>

            {/* Composer a capsula piena */}
            <form
              onSubmit={handleComposerSubmit}
              className="flex items-center gap-2 rounded-full bg-[var(--a3-sabbia)] py-2 pl-5 pr-2"
            >
              <input
                type="text"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder={t("chat.placeholder")}
                aria-label={t("chat.placeholder")}
                className="w-full bg-transparent text-sm text-primary placeholder:text-muted focus:outline-none sm:text-base"
              />
              <button
                type="submit"
                aria-label={t("chat.sendAria")}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-35"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>

        {/* COLONNA DESTRA (55%): LIBRERIA A CAPSULE CON TINTA ALTERNATA */}
        <section
          aria-label={t("books.tabLibrary")}
          className={[
            "mx-auto w-full max-w-2xl lg:mx-0 lg:max-w-none",
            mobileTab !== "library" ? "hidden lg:block" : "block",
          ].join(" ")}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-extralight tracking-tight text-primary sm:text-3xl">
              {t("books.tabLibrary")}
            </h2>

            {/* Tab stato in capsula contenitore */}
            <div
              role="tablist"
              aria-label={t("books.statusAria")}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--a3-sabbia)] p-1"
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
                    "rounded-full px-3.5 py-1.5 text-xs font-medium",
                    statusFilter === tab.id
                      ? "bg-[var(--a3-salvia-badge)] text-primary"
                      : "text-secondary hover:text-primary",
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

          {/* Ricerca e filtri a pillola */}
          <div className="mt-4 space-y-3">
            <div className="flex items-center gap-2.5 rounded-full bg-[var(--a3-sabbia)] px-4 py-2.5">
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
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-canvas/70 text-secondary hover:text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {statusFilter !== "to_read" && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {RATING_FILTER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRatingFilter(opt.id)}
                      className={[
                        "rounded-full px-3.5 py-1.5 text-xs font-medium",
                        ratingFilter === opt.id
                          ? "bg-[var(--a3-lavanda-badge)] text-primary"
                          : "bg-[var(--a3-sabbia)] text-secondary hover:text-primary",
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
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--a3-pesca)] px-3.5 py-1.5 text-xs font-medium text-primary hover:bg-[var(--a3-pesca-badge)]"
                >
                  <ArrowDownWideNarrow className="h-3.5 w-3.5" />
                  {sortMode === "recent"
                    ? t("books.sortRecent")
                    : t("books.sortRating")}
                </button>
              </div>
            )}
          </div>

          {/* Elenco libri: capsule (raggio 24px) separate da 8px (space-y-2) e tinta alternata Sabbia / Salvia, zero bordi */}
          {filteredBooks.length === 0 ? (
            <div className="mt-6 rounded-[24px] bg-[var(--a3-sabbia)] px-6 py-12 text-center">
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
                  className="mt-4 rounded-full bg-[var(--a3-salvia-badge)] px-5 py-2 text-xs font-medium text-primary"
                >
                  {t("books.resetFilters")}
                </button>
              )}
            </div>
          ) : (
            <ul className="mt-4 space-y-2">
              {filteredBooks.map((book, index) => {
                const capsuleBg =
                  index % 2 === 0
                    ? "bg-[var(--a3-sabbia)]"
                    : "bg-[var(--a3-salvia)]";

                return (
                  <li
                    key={book.id}
                    className={`${capsuleBg} flex items-center gap-4 rounded-[24px] px-4 py-3.5 sm:px-5 sm:py-4`}
                  >
                    <BookCoverBlock
                      title={book.title}
                      coverTone={book.coverTone}
                      hasCover={!NO_COVER_IDS.has(book.id)}
                      size="md"
                    />

                    <div className="min-w-0 flex-1">
                      <h3 className="text-[16px] font-normal leading-snug text-primary sm:text-[17px]">
                        {book.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-secondary sm:text-sm">
                        {book.authors || t("books.unknownAuthor")}
                        {book.year ? ` · ${book.year}` : ""}
                      </p>
                      {book.status === "read" && book.readAt && (
                        <p className="mt-1 text-[11px] capitalize text-muted">
                          {formatReadDate(book.readAt)}
                        </p>
                      )}
                      {book.note && (
                        <p className="mt-1.5 text-xs italic leading-relaxed text-secondary">
                          {book.note}
                        </p>
                      )}
                    </div>

                    {/* Voto in cerchio tinto oppure badge Da leggere a pillola */}
                    <div className="shrink-0">
                      {book.status === "read" ? (
                        book.rating !== null ? (
                          <div
                            className={`${ratingCircleBg(book.rating)} flex h-11 w-11 flex-col items-center justify-center rounded-full tabular-nums`}
                          >
                            <span className="text-[15px] font-semibold leading-none text-primary">
                              {book.rating}
                            </span>
                            <span className="mt-0.5 text-[9px] leading-none text-secondary">
                              {t("books.ratingOutOfTen")}
                            </span>
                          </div>
                        ) : (
                          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--a3-sabbia-badge)] text-sm font-medium text-secondary">
                            --
                          </div>
                        )
                      ) : (
                        <span className="inline-block rounded-full bg-[var(--a3-pesca-badge)] px-3 py-1.5 text-[11px] font-medium whitespace-nowrap text-primary">
                          {t("books.statusToRead")}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>

      {/* Tab in basso solo sotto 1024px (mobile + tablet): capsula piatta senza bordi né ombre */}
      <nav
        aria-label={t("books.appName")}
        className="pointer-events-none fixed inset-x-0 bottom-3 z-30 flex justify-start pl-4 sm:justify-center sm:pl-0 lg:hidden"
      >
        <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-[var(--a3-sabbia-badge)] p-1">
          <button
            type="button"
            onClick={() => setMobileTab("chat")}
            className={[
              "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium",
              mobileTab === "chat"
                ? "bg-[var(--a3-lavanda-badge)] text-primary"
                : "text-secondary hover:text-primary",
            ].join(" ")}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {t("books.tabChat")}
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("library")}
            className={[
              "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium",
              mobileTab === "library"
                ? "bg-[var(--a3-salvia-badge)] text-primary"
                : "text-secondary hover:text-primary",
            ].join(" ")}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {t("books.tabLibrary")}
            <span className="tabular-nums opacity-75">{counts.all}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
