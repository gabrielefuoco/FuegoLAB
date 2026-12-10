// PROTOTIPO — Mix M («Capsule su carta morbida»). Usa e getta.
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
import "./tokens.css";

const NO_COVER_IDS = new Set(["4", "9"]);

function ratingCircleClass(rating: number | null): string {
  if (rating === null) {
    return "bg-[var(--m-tint-sand)] text-[var(--m-text-secondary)]";
  }
  if (rating >= 9) {
    return "bg-[var(--m-tint-sage)] text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]/45";
  }
  if (rating >= 7) {
    return "bg-[var(--m-tint-lavender)] text-[var(--m-text-primary)]";
  }
  return "bg-[var(--m-tint-peach)] text-[var(--m-text-primary)]";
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
      data-m-theme={theme}
      className="m-root flex min-h-[100dvh] flex-col"
    >
      {/* Header arioso a piena larghezza desktop con pillole morbide e accento leggibile */}
      <header className="mx-auto w-full max-w-[1440px] px-4 pt-4 pb-3 sm:px-6 lg:px-8 lg:pt-6 lg:pb-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={goLauncher}
              aria-label={t("launcher.backToLauncher")}
              className="m-focus inline-flex shrink-0 items-center gap-2 rounded-full bg-[var(--m-paper)] px-3.5 py-2 text-xs font-medium text-[var(--m-text-primary)] transition-colors hover:bg-[var(--m-tint-sand)]"
              style={{ boxShadow: "var(--m-shadow-soft)" }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("common.appName")}</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-extralight tracking-tight text-[var(--m-text-primary)] sm:text-3xl">
                  {t("books.appName")}
                </h1>
                <span className="hidden items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-[11px] font-medium text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]/40 sm:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                  {t("books.librarianName")}
                </span>
              </div>
              <p className="truncate text-xs text-[var(--m-text-muted)]">
                {t("books.appTagline")}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Switch a pillola su tablet (768–1023px); <768px usa tab in basso; >=1024px split view */}
            <div
              role="tablist"
              aria-label={t("books.appName")}
              className="hidden items-center gap-1 rounded-full bg-[var(--m-paper)] p-1 md:inline-flex lg:hidden"
              style={{ boxShadow: "var(--m-shadow-soft)" }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === "chat"}
                onClick={() => setMobileTab("chat")}
                className={[
                  "m-focus rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                  mobileTab === "chat"
                    ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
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
                  "m-focus rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                  mobileTab === "library"
                    ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
                ].join(" ")}
              >
                {t("books.tabLibrary")}{" "}
                <span className="ml-0.5 tabular-nums opacity-85">
                  {counts.all}
                </span>
              </button>
            </div>

            <button
              type="button"
              aria-label={t("chat.historyAria")}
              className="m-focus flex h-10 w-10 items-center justify-center rounded-full bg-[var(--m-paper)] text-[var(--m-text-secondary)] transition-colors hover:bg-[var(--m-tint-sand)] hover:text-[var(--m-text-primary)]"
              style={{ boxShadow: "var(--m-shadow-soft)" }}
            >
              <History className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={t("chat.newChatAria")}
              className="m-focus flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] transition-opacity hover:opacity-90"
              style={{ boxShadow: "var(--m-shadow-soft)" }}
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Split view su desktop >= 1024px (45% chat / 55% libreria); colonna singola < 1024px */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-2 pb-24 sm:px-6 lg:grid lg:grid-cols-[minmax(0,45fr)_minmax(0,55fr)] lg:items-start lg:gap-8 lg:px-8 lg:pb-14">
        {/* COLONNA SINISTRA (45%): CHAT + MARKDOWN + CARD HITL + COMPOSER */}
        <section
          aria-label={t("books.tabChat")}
          className={[
            "mx-auto w-full max-w-2xl min-w-0 lg:mx-0 lg:max-w-none",
            mobileTab !== "chat" ? "hidden lg:block" : "block",
          ].join(" ")}
        >
          <div className="space-y-4">
            {/* Messaggio utente in capsula lavanda calda */}
            <div className="flex justify-end">
              <p className="m-capsule max-w-[88%] bg-[var(--m-tint-lavender)] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--m-text-primary)]">
                {PROTO_USER_MESSAGE}
              </p>
            </div>

            {/* Risposta assistente in capsula carta quasi bianca con ombra morbida */}
            <article className="m-capsule min-w-0 bg-[var(--m-paper)] p-5 sm:p-6">
              <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]/35">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
                {t("books.librarianName")}
              </span>
              <Markdown
                source={PROTO_ASSISTANT_MESSAGE}
                className="m-prose text-[15px] leading-[1.68]"
              />
            </article>

            {extraMessages.map((msg, idx) => (
              <div key={`${msg}-${idx}`} className="flex justify-end">
                <p className="m-capsule max-w-[88%] bg-[var(--m-tint-lavender)] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--m-text-primary)]">
                  {msg}
                </p>
              </div>
            ))}

            {/* Card HITL: raggio 28px (A3) + ombra float e hairline solo dove serve un confine netto (A2) */}
            <div
              className={
                cardDecision === "pending"
                  ? "m-hitl-pending p-5 sm:p-6"
                  : "m-hitl-settled p-5"
              }
            >
              {cardDecision === "pending" ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3.5 py-1 text-xs font-medium text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]">
                      <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                      {cardStatus === "read"
                        ? t("books.headerAddRead")
                        : t("books.headerAddToRead")}
                    </span>
                    <span className="text-[11px] uppercase tracking-[0.12em] text-[var(--m-text-muted)]">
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
                      <h2 className="text-2xl font-normal tracking-tight text-[var(--m-text-primary)]">
                        {PROTO_CARD.title}
                      </h2>
                      <p className="mt-1 text-sm text-[var(--m-text-secondary)]">
                        {PROTO_CARD.authors} · {PROTO_CARD.year}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 space-y-4">
                    {/* Switch Letto / Da leggere a capsula con accento pieno sul tab attivo */}
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-[var(--m-text-secondary)]">
                        {t("books.statusLabel")}
                      </span>
                      <div
                        role="tablist"
                        aria-label={t("books.readingStatusAria")}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--m-tint-sand)] p-1"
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
                              "m-focus rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                              cardStatus === opt.value
                                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                                : "text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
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
                          <span className="text-xs font-medium text-[var(--m-text-secondary)]">
                            {t("books.ratingLabel")}
                          </span>
                          <div
                            role="group"
                            aria-label={t("books.ratingLabel")}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--m-tint-sand)] p-1"
                          >
                            <button
                              type="button"
                              onClick={() => stepRating(-1)}
                              aria-label={t("common.decreaseValue", {
                                label: t("books.ratingLabel"),
                              })}
                              className="m-focus flex h-8 w-8 items-center justify-center rounded-full bg-[var(--m-paper)] text-[var(--m-text-primary)] transition-colors hover:bg-[var(--m-elevated)]"
                              style={{ boxShadow: "var(--m-shadow-soft)" }}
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
                              className="m-focus min-w-[3.75rem] rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-center tabular-nums ring-1 ring-[var(--accent)]/35"
                            >
                              {cardRating === null ? (
                                <span className="text-base font-medium text-[var(--m-text-muted)]">
                                  --
                                </span>
                              ) : (
                                <>
                                  <span className="text-lg font-semibold text-[var(--m-text-primary)]">
                                    {cardRating}
                                  </span>
                                  <span className="ml-0.5 text-xs text-[var(--m-text-secondary)]">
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
                              className="m-focus flex h-8 w-8 items-center justify-center rounded-full bg-[var(--m-paper)] text-[var(--m-text-primary)] transition-colors hover:bg-[var(--m-elevated)] disabled:opacity-35"
                              style={{ boxShadow: "var(--m-shadow-soft)" }}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Data lettura in pillola con hairline */}
                        <div className="flex items-center justify-between gap-3">
                          <label
                            htmlFor={dateInputId}
                            className="text-xs font-medium text-[var(--m-text-secondary)]"
                          >
                            {t("books.readDateLabel")}
                          </label>
                          <input
                            id={dateInputId}
                            type="date"
                            value={cardReadAt}
                            onChange={(e) => setCardReadAt(e.target.value)}
                            className="m-focus rounded-full border border-[var(--m-hairline)] bg-[var(--m-tint-sand)] px-4 py-1.5 text-sm tabular-nums text-[var(--m-text-primary)]"
                          />
                        </div>
                      </>
                    )}

                    {/* Nota personale in capsula morbida (20px) */}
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
                        className="m-focus w-full resize-none rounded-[20px] border border-[var(--m-hairline)] bg-[var(--m-tint-sand)] px-4 py-3 text-sm leading-relaxed text-[var(--m-text-primary)] placeholder:text-[var(--m-text-muted)]"
                      />
                    </div>
                  </div>

                  {/* Conferma / Scarta a pillole con bottone primario ad alto contrasto */}
                  <div className="mt-6 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setCardDecision("rejected")}
                      className="m-focus rounded-full bg-[var(--m-tint-sand)] px-5 py-2.5 text-sm font-medium text-[var(--m-text-secondary)] transition-colors hover:text-[var(--m-text-primary)]"
                    >
                      {t("hitl.reject")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardDecision("confirmed")}
                      className="m-focus rounded-full bg-[var(--accent)] px-6 py-2.5 text-sm font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-90"
                      style={{ boxShadow: "var(--m-shadow-soft)" }}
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
                          ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                          : "bg-[var(--m-tint-peach)] text-[var(--m-text-primary)]",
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
                          ? "truncate text-[var(--m-text-muted)] line-through"
                          : "truncate font-medium text-[var(--m-text-primary)]"
                      }
                    >
                      {PROTO_CARD.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--m-tint-sand)] px-3 py-1 text-xs tabular-nums text-[var(--m-text-secondary)]">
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
                    className="m-focus shrink-0 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]/40 hover:opacity-85"
                  >
                    {t("books.editAction")}
                  </button>
                </div>
              )}
            </div>

            {/* Composer a capsula piena su carta morbida */}
            <form
              onSubmit={handleComposerSubmit}
              className="flex items-center gap-2 rounded-full border border-[var(--m-hairline)] bg-[var(--m-paper)] py-2 pl-5 pr-2 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/30"
              style={{ boxShadow: "var(--m-shadow-soft)" }}
            >
              <input
                type="text"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder={t("chat.placeholder")}
                aria-label={t("chat.placeholder")}
                className="w-full bg-transparent text-sm text-[var(--m-text-primary)] placeholder:text-[var(--m-text-muted)] focus:outline-none sm:text-base"
              />
              <button
                type="submit"
                aria-label={t("chat.sendAria")}
                className="m-focus flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] transition-opacity hover:opacity-90 disabled:opacity-35"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>

        {/* COLONNA DESTRA (55%): LIBRERIA A LISTA DI CAPSULE SEPARATE DA 8 PX (NON GRIGLIA) */}
        <section
          aria-label={t("books.tabLibrary")}
          className={[
            "mx-auto w-full max-w-2xl min-w-0 lg:mx-0 lg:max-w-none",
            mobileTab !== "library" ? "hidden lg:block" : "block",
          ].join(" ")}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-extralight tracking-tight text-[var(--m-text-primary)] sm:text-3xl">
              {t("books.tabLibrary")}
            </h2>

            {/* Tab stato in capsula con accento pieno sul tab selezionato */}
            <div
              role="tablist"
              aria-label={t("books.statusAria")}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--m-paper)] p-1"
              style={{ boxShadow: "var(--m-shadow-soft)" }}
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
                    "m-focus rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                    statusFilter === tab.id
                      ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
                  ].join(" ")}
                >
                  {tab.label}{" "}
                  <span className="ml-0.5 tabular-nums opacity-85">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Ricerca e filtri a pillola */}
          <div className="mt-4 space-y-3">
            <div
              className="flex items-center gap-2.5 rounded-full border border-[var(--m-hairline)] bg-[var(--m-paper)] px-4 py-2.5 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/30"
              style={{ boxShadow: "var(--m-shadow-soft)" }}
            >
              <Search className="h-4 w-4 shrink-0 text-[var(--m-text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("books.searchPlaceholder")}
                aria-label={t("books.searchAria")}
                className="w-full bg-transparent text-sm text-[var(--m-text-primary)] placeholder:text-[var(--m-text-muted)] focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label={t("books.clearSearchAria")}
                  className="m-focus flex h-6 w-6 items-center justify-center rounded-full bg-[var(--m-tint-sand)] text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]"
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
                        "m-focus rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                        ratingFilter === opt.id
                          ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                          : "bg-[var(--m-paper)] text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
                      ].join(" ")}
                      style={{ boxShadow: "var(--m-shadow-soft)" }}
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
                  className={[
                    "m-focus inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                    sortMode === "rating"
                      ? "bg-[var(--accent-soft)] text-[var(--m-text-primary)] ring-1 ring-[var(--accent)]"
                      : "bg-[var(--m-paper)] text-[var(--m-text-primary)] hover:bg-[var(--m-tint-sand)]",
                  ].join(" ")}
                  style={{ boxShadow: "var(--m-shadow-soft)" }}
                >
                  <ArrowDownWideNarrow className="h-3.5 w-3.5 text-[var(--accent)]" />
                  {sortMode === "recent"
                    ? t("books.sortRecent")
                    : t("books.sortRating")}
                </button>
              </div>
            )}
          </div>

          {/* Lista di capsule (raggio 24px) separate da 8px (space-y-2) su carta A2, NON griglia */}
          {filteredBooks.length === 0 ? (
            <div className="m-capsule mt-6 bg-[var(--m-paper)] px-6 py-12 text-center">
              <p className="text-base text-[var(--m-text-secondary)]">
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
                  className="m-focus mt-4 rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-medium text-[var(--accent-fg)]"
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
                    ? "bg-[var(--m-paper)]"
                    : "bg-[var(--m-tint-ivory)]";

                return (
                  <li
                    key={book.id}
                    className={`${capsuleBg} m-capsule flex items-center gap-4 px-4 py-3.5 sm:px-5 sm:py-4`}
                  >
                    <BookCoverBlock
                      title={book.title}
                      coverTone={book.coverTone}
                      hasCover={!NO_COVER_IDS.has(book.id)}
                      size="md"
                    />

                    <div className="min-w-0 flex-1">
                      <h3 className="text-[16px] font-normal leading-snug text-[var(--m-text-primary)] sm:text-[17px]">
                        {book.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-[var(--m-text-secondary)] sm:text-sm">
                        {book.authors || t("books.unknownAuthor")}
                        {book.year ? ` · ${book.year}` : ""}
                      </p>
                      {book.status === "read" && book.readAt && (
                        <p className="mt-1 text-[11px] capitalize text-[var(--m-text-muted)]">
                          {formatReadDate(book.readAt)}
                        </p>
                      )}
                      {book.note && (
                        <p className="mt-1.5 text-xs italic leading-relaxed text-[var(--m-text-secondary)]">
                          {book.note}
                        </p>
                      )}
                    </div>

                    {/* Voto in cerchio tinto oppure badge Da leggere a pillola (tinte SOLO come sfondi, testo neutro) */}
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
                          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--m-tint-sand)] text-sm font-medium text-[var(--m-text-secondary)]">
                            --
                          </div>
                        )
                      ) : (
                        <span className="inline-block rounded-full bg-[var(--m-tint-peach)] px-3 py-1.5 text-[11px] font-medium whitespace-nowrap text-[var(--m-text-primary)]">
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

      {/* Tab in basso SOLO su telefono (< 768px): capsula flottante con hairline e accento pieno sul tab attivo */}
      <nav
        aria-label={t("books.appName")}
        className="pointer-events-none fixed inset-x-0 bottom-3 z-30 flex justify-start pl-4 sm:justify-center sm:pl-0 md:hidden"
      >
        <div className="m-pill-floating pointer-events-auto inline-flex items-center gap-1 p-1">
          <button
            type="button"
            onClick={() => setMobileTab("chat")}
            className={[
              "m-focus inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-colors",
              mobileTab === "chat"
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
            ].join(" ")}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {t("books.tabChat")}
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("library")}
            className={[
              "m-focus inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-colors",
              mobileTab === "library"
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "text-[var(--m-text-secondary)] hover:text-[var(--m-text-primary)]",
            ].join(" ")}
          >
            <BookOpen className="h-3.5 w-3.5" />
            {t("books.tabLibrary")}
            <span className="tabular-nums opacity-85">{counts.all}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
