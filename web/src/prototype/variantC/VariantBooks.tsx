// PROTOTIPO — usa e getta. Direzione C ("Strumento"): Chat + HITL + Libreria tabellare densa.

import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  Check,
  Minus,
  Plus,
  Search,
  SendHorizontal,
  X,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Markdown } from "@/core/markdown/Markdown";
import {
  PROTO_ASSISTANT_MESSAGE,
  PROTO_BOOKS,
  PROTO_CARD,
  PROTO_USER_MESSAGE,
  type ProtoBook,
} from "../fixtures";
import { CoverSquare } from "./CoverSquare";

export interface VariantBooksProps {
  theme: "light" | "dark";
}

type StatusTab = "all" | "read" | "to_read";
type RatingFilter = "all" | "9-10" | "7-8" | "1-6" | "unrated";
type SortMode = "recent" | "rating";
type HitlState = "pending" | "confirmed" | "rejected";

const NO_COVER_IDS = new Set(["4", "9"]);

const RATING_CHIPS: readonly { id: RatingFilter; label: string }[] = [
  { id: "all", label: t("books.ratingAll") },
  { id: "9-10", label: t("books.ratingHigh") },
  { id: "7-8", label: t("books.ratingMid") },
  { id: "1-6", label: t("books.ratingLow") },
  { id: "unrated", label: t("books.ratingUnrated") },
];

function matchesRating(rating: number | null, filter: RatingFilter): boolean {
  if (filter === "all") return true;
  if (filter === "9-10") return rating !== null && rating >= 9;
  if (filter === "7-8") return rating !== null && rating >= 7 && rating <= 8;
  if (filter === "1-6") return rating !== null && rating <= 6;
  return rating === null;
}

export function VariantBooks({ theme }: VariantBooksProps) {
  const [params, setParams] = useSearchParams();
  const [mobileTab, setMobileTab] = useState<"chat" | "library">("library");
  const [books, setBooks] = useState<ProtoBook[]>(PROTO_BOOKS);

  // Library state — default "all" to show full 10-book density immediately
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [selectedId, setSelectedId] = useState<string>(PROTO_BOOKS[0]?.id ?? "1");

  // HITL state
  const [hitlState, setHitlState] = useState<HitlState>("pending");
  const [cardStatus, setCardStatus] = useState<"read" | "to_read">(PROTO_CARD.status);
  const [cardRating, setCardRating] = useState<number | null>(PROTO_CARD.rating);
  const [cardDate, setCardDate] = useState<string>(PROTO_CARD.readAt);
  const [cardNote, setCardNote] = useState<string>(PROTO_CARD.note);
  const [composer, setComposer] = useState("");

  const stats = useMemo(() => {
    let read = 0;
    let toRead = 0;
    let ratingSum = 0;
    let ratingCount = 0;
    for (const b of books) {
      if (b.status === "read") {
        read += 1;
        if (b.rating !== null) {
          ratingSum += b.rating;
          ratingCount += 1;
        }
      } else {
        toRead += 1;
      }
    }
    const avg = ratingCount > 0 ? (ratingSum / ratingCount).toFixed(2) : "—";
    return { total: books.length, read, toRead, avg };
  }, [books]);

  const chipCounts = useMemo(() => {
    const base = statusTab === "all" ? books : books.filter((b) => b.status === statusTab);
    return {
      all: base.length,
      "9-10": base.filter((b) => matchesRating(b.rating, "9-10")).length,
      "7-8": base.filter((b) => matchesRating(b.rating, "7-8")).length,
      "1-6": base.filter((b) => matchesRating(b.rating, "1-6")).length,
      unrated: base.filter((b) => matchesRating(b.rating, "unrated")).length,
    } satisfies Record<RatingFilter, number>;
  }, [books, statusTab]);

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = books.filter((b) => {
      if (statusTab !== "all" && b.status !== statusTab) return false;
      if (!matchesRating(b.rating, ratingFilter)) return false;
      if (q) {
        const hay = `${b.title} ${b.authors}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (sortMode === "rating") {
      return [...list].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    }
    return list;
  }, [books, statusTab, ratingFilter, search, sortMode]);

  const selectedBook = useMemo(
    () => books.find((b) => b.id === selectedId) ?? filteredBooks[0] ?? books[0],
    [books, selectedId, filteredBooks],
  );

  const backToLauncher = () => {
    const next = new URLSearchParams(params);
    next.set("surface", "launcher");
    setParams(next, { replace: true });
  };

  const handleConfirmCard = () => {
    setHitlState("confirmed");
    setBooks((prev) =>
      prev.map((b) =>
        b.id === "2"
          ? {
              ...b,
              status: cardStatus,
              rating: cardStatus === "read" ? cardRating : null,
              readAt: cardStatus === "read" ? cardDate || null : null,
              note: cardNote.trim() || null,
            }
          : b,
      ),
    );
  };

  const stepRating = (delta: number) => {
    setCardRating((prev) => {
      if (prev === null) return delta > 0 ? 7 : 5;
      const next = prev + delta;
      if (next < 1) return 1;
      if (next > 10) return 10;
      return next;
    });
  };

  return (
    <div
      data-theme={theme}
      className="proto-c flex min-h-[calc(100dvh-6rem)] flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] lg:h-[calc(100dvh-6rem)] lg:overflow-hidden"
    >
      {/* Top compact telemetry & status bar */}
      <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={backToLauncher}
            aria-label={t("launcher.backToLauncher")}
            title={t("launcher.backToLauncher")}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <span className="h-2 w-2 shrink-0 rounded-[1px] bg-[var(--accent)]" />
          <span className="text-xs font-semibold tracking-tight text-[var(--text-primary)]">
            {t("books.appName")}
          </span>
          <span className="hidden text-xs text-[var(--text-muted)] sm:inline">·</span>
          <span className="hidden text-[11px] text-[var(--text-secondary)] sm:inline">
            {t("books.librarianName")}
          </span>
          <span className="proto-c-mono hidden rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] md:inline">
            {t("chat.ctxKilo", { value: 18 })}
          </span>
        </div>

        {/* Live counts & mean rating */}
        <div className="proto-c-mono flex shrink-0 items-center gap-2.5 text-[11px]">
          <span className="flex items-center gap-1 text-[var(--text-secondary)]">
            <span className="text-[var(--text-muted)]">{t("books.tabRead")}</span>
            <strong className="font-semibold text-[var(--text-primary)]">
              {String(stats.read).padStart(2, "0")}
            </strong>
          </span>
          <span className="text-[var(--border-strong)]">|</span>
          <span className="flex items-center gap-1 text-[var(--text-secondary)]">
            <span className="text-[var(--text-muted)]">{t("books.tabToRead")}</span>
            <strong className="font-semibold text-[var(--text-primary)]">
              {String(stats.toRead).padStart(2, "0")}
            </strong>
          </span>
          <span className="text-[var(--border-strong)]">|</span>
          <span className="flex items-center gap-1">
            <span className="text-[var(--text-muted)]">Ø {t("books.ratingLabel")}</span>
            <strong className="font-semibold text-[var(--accent)]">{stats.avg}</strong>
          </span>
          <span className="hidden rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 text-[9px] uppercase text-[var(--text-muted)] xl:inline">
            {theme}
          </span>
        </div>
      </header>

      {/* Mobile view switch */}
      <div className="grid shrink-0 grid-cols-2 border-b border-[var(--border-strong)] bg-[var(--bg-surface)] lg:hidden">
        {(["library", "chat"] as const).map((tab) => {
          const active = mobileTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setMobileTab(tab)}
              className={[
                "h-8 border-b-2 text-xs font-medium",
                active
                  ? "border-[var(--accent)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-muted)]",
              ].join(" ")}
            >
              {tab === "library" ? t("books.tabLibrary") : t("books.tabChat")}
            </button>
          );
        })}
      </div>

      {/* Main split workspace */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* LEFT PANE: Console Chat + HITL */}
        <section
          className={[
            "min-h-0 flex-col border-[var(--border-strong)] lg:flex lg:w-[44%] lg:border-r",
            mobileTab === "chat" ? "flex flex-1" : "hidden",
          ].join(" ")}
        >
          {/* Chat sub-header */}
          <div className="flex h-7 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5">
            <span className="proto-c-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              {t("books.tabChat")} · {t("books.librarianName")}
            </span>
            <span className="proto-c-mono text-[10px] text-[var(--text-muted)]">
              {t("chat.newChatTitle")}
            </span>
          </div>

          {/* Messages + HITL stream */}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 py-2">
            {/* User prompt entry */}
            <div className="border-l-2 border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1">
              <div className="proto-c-mono flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                <span>&gt; USER</span>
                <span>19:42</span>
              </div>
              <p className="text-[11.5px] leading-snug text-[var(--text-primary)]">{PROTO_USER_MESSAGE}</p>
            </div>

            {/* Assistant markdown response */}
            <div className="border-l-2 border-[var(--accent)] pl-2 py-0.5">
              <div className="proto-c-mono mb-0.5 flex items-center justify-between text-[10px] text-[var(--accent)]">
                <span>{t("books.librarianName").toUpperCase()}</span>
                <span className="text-[var(--text-muted)]">19:42</span>
              </div>
              <Markdown source={PROTO_ASSISTANT_MESSAGE} className="proto-c-md" />
            </div>

            {/* HITL Action Panel */}
            <div className="border border-[var(--border-strong)] bg-[var(--bg-surface)]">
              <div className="flex h-6 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2">
                <span className="proto-c-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                  {cardStatus === "read" ? t("books.headerAddRead") : t("books.headerAddToRead")}
                </span>
                <span className="proto-c-mono text-[10px] text-[var(--text-muted)]">
                  {t("hitl.pendingHeader")} · 1/1
                </span>
              </div>

              {hitlState === "pending" ? (
                <div>
                  {/* Book identity + status switch */}
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2 py-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <CoverSquare title={PROTO_CARD.title} tone={PROTO_CARD.coverTone} size="xs" />
                      <div className="min-w-0">
                        <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {PROTO_CARD.title}
                        </span>
                        <span className="ml-1.5 text-[11px] text-[var(--text-secondary)]">
                          {PROTO_CARD.authors} · <span className="proto-c-mono">{PROTO_CARD.year}</span>
                        </span>
                      </div>
                    </div>

                    <div
                      role="group"
                      aria-label={t("books.readingStatusAria")}
                      className="inline-flex shrink-0 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5"
                    >
                      {(
                        [
                          { id: "read", label: t("books.statusRead") },
                          { id: "to_read", label: t("books.statusToRead") },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCardStatus(opt.id)}
                          className={[
                            "rounded-[1px] px-1.5 py-0.5 text-[10px] font-medium",
                            cardStatus === opt.id
                              ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                          ].join(" ")}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Rating Stepper + Date in one compact row */}
                  {cardStatus === "read" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2 py-1">
                      <div className="flex items-center gap-1" aria-label={t("books.ratingLabel")}>
                        <span className="mr-0.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          {t("books.ratingLabel")}
                        </span>
                        <button
                          type="button"
                          onClick={() => stepRating(-1)}
                          aria-label={t("common.decreaseValue", { label: t("books.ratingLabel") })}
                          className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <Minus className="h-2.5 w-2.5" />
                        </button>
                        <span className="proto-c-mono inline-flex h-5 min-w-[2.9rem] items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 text-[11px] font-semibold text-[var(--text-primary)]">
                          {cardRating !== null ? `${String(cardRating).padStart(2, "0")}${t("books.ratingOutOfTen")}` : "—"}
                        </span>
                        <button
                          type="button"
                          onClick={() => stepRating(1)}
                          aria-label={t("common.increaseValue", { label: t("books.ratingLabel") })}
                          className="inline-flex h-5 w-5 items-center justify-center rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <Plus className="h-2.5 w-2.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <label
                          htmlFor="proto-c-read-date"
                          className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]"
                        >
                          {t("fitnessHitl.checkinDateLabel")}
                        </label>
                        <input
                          id="proto-c-read-date"
                          type="date"
                          value={cardDate}
                          onChange={(e) => setCardDate(e.target.value)}
                          className="proto-c-mono h-5 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1 text-[10px] text-[var(--text-primary)] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Note + action buttons */}
                  <div className="flex items-center gap-1.5 px-2 py-1.5">
                    <input
                      type="text"
                      value={cardNote}
                      onChange={(e) => setCardNote(e.target.value)}
                      placeholder={t("books.personalNotePlaceholder")}
                      className="h-6 min-w-0 flex-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setHitlState("rejected")}
                      className="h-6 shrink-0 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {t("hitl.reject")}
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmCard}
                      className="h-6 shrink-0 rounded-[2px] bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-[var(--accent-fg)]"
                    >
                      {t("hitl.confirm")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex h-8 items-center gap-2 px-2 text-xs">
                  {hitlState === "confirmed" ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                  ) : (
                    <X className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
                  )}
                  <span
                    className={[
                      "truncate font-medium",
                      hitlState === "rejected"
                        ? "text-[var(--text-muted)] line-through"
                        : "text-[var(--text-primary)]",
                    ].join(" ")}
                  >
                    {PROTO_CARD.title}
                  </span>
                  <span className="proto-c-mono ml-auto shrink-0 text-[11px] text-[var(--text-secondary)]">
                    {hitlState === "rejected"
                      ? t("hitl.rejected")
                      : `${cardStatus === "read" ? t("books.statusRead") : t("books.statusToRead")}${cardStatus === "read" && cardRating !== null ? ` · ${cardRating}${t("books.ratingOutOfTen")}` : ""}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHitlState("pending")}
                    className="ml-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--accent)] hover:border-[var(--border-strong)]"
                  >
                    {t("books.editAction")}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Command composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setComposer("");
            }}
            className="flex shrink-0 items-center gap-1.5 border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5"
          >
            <span className="proto-c-mono text-xs font-semibold text-[var(--accent)]">&gt;</span>
            <input
              type="text"
              value={composer}
              onChange={(e) => setComposer(e.target.value)}
              placeholder={t("chat.placeholder")}
              className="h-7 min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <button
              type="submit"
              aria-label={t("chat.sendAria")}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] bg-[var(--accent)] text-[var(--accent-fg)]"
            >
              <SendHorizontal className="h-3.5 w-3.5" />
            </button>
          </form>
        </section>

        {/* RIGHT PANE: Dense Tabular Library */}
        <section
          className={[
            "min-h-0 flex-1 flex-col bg-[var(--bg-canvas)] lg:flex",
            mobileTab === "library" ? "flex" : "hidden",
          ].join(" ")}
        >
          {/* Control deck: status switch + search + sort + always-visible filter chips */}
          <div className="shrink-0 space-y-1.5 border-b border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Status switch */}
              <div
                role="tablist"
                aria-label={t("books.statusAria")}
                className="inline-flex rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5"
              >
                {(
                  [
                    { id: "all", label: t("books.ratingAll"), count: stats.total },
                    { id: "read", label: t("books.tabRead"), count: stats.read },
                    { id: "to_read", label: t("books.tabToRead"), count: stats.toRead },
                  ] as const
                ).map((tab) => {
                  const active = statusTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatusTab(tab.id)}
                      className={[
                        "inline-flex items-center gap-1 rounded-[1px] px-2 py-0.5 text-[11px] font-medium",
                        active
                          ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]",
                      ].join(" ")}
                    >
                      <span>{tab.label}</span>
                      <span className="proto-c-mono text-[10px] text-[var(--accent)]">
                        {String(tab.count).padStart(2, "0")}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Search input */}
              <div className="flex h-6 min-w-[120px] flex-1 items-center gap-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 focus-within:border-[var(--border-strong)]">
                <Search className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("books.searchPlaceholder")}
                  aria-label={t("books.searchAria")}
                  className="w-full bg-transparent text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label={t("books.clearSearchAria")}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Sort button */}
              <button
                type="button"
                onClick={() => setSortMode((m) => (m === "recent" ? "rating" : "recent"))}
                title={t("books.sortTitle")}
                aria-label={t("books.sortAria", {
                  mode: sortMode === "recent" ? t("books.sortRecent") : t("books.sortRating"),
                })}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <ArrowDownWideNarrow className="h-3 w-3 text-[var(--accent)]" />
                <span>
                  {sortMode === "recent" ? t("books.sortRecent") : t("books.sortRating")}
                </span>
              </button>
            </div>

            {/* Always-visible compact filter chips */}
            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
              {RATING_CHIPS.map((chip) => {
                const active = ratingFilter === chip.id;
                const count = chipCounts[chip.id];
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setRatingFilter(chip.id)}
                    className={[
                      "inline-flex h-5 shrink-0 items-center gap-1 rounded-[2px] border px-1.5 text-[10px]",
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]",
                    ].join(" ")}
                  >
                    <span>{chip.label}</span>
                    <span className="proto-c-mono text-[9px] opacity-80">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Table column header (28px) */}
          <div className="proto-c-mono grid h-7 shrink-0 grid-cols-[20px_18px_minmax(0,1fr)_36px_42px] items-center gap-2 border-b border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)] sm:grid-cols-[22px_18px_minmax(0,1.45fr)_minmax(0,0.95fr)_38px_46px_76px_64px]">
            <span>#</span>
            <span aria-hidden="true" />
            <span>{t("books.appName")}</span>
            <span className="hidden sm:block">·</span>
            <span className="text-right">YYYY</span>
            <span className="text-right">{t("books.ratingLabel")}</span>
            <span className="hidden text-right sm:block">
              {t("fitnessHitl.checkinDateLabel")}
            </span>
            <span className="hidden text-right sm:block">{t("books.statusLabel")}</span>
          </div>

          {/* Dense table rows (32px height each) */}
          <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {filteredBooks.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
                <span className="text-xs text-[var(--text-secondary)]">
                  {t("books.emptyFiltered")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setRatingFilter("all");
                    setStatusTab("all");
                  }}
                  className="rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]"
                >
                  {t("books.resetFilters")}
                </button>
              </div>
            ) : (
              filteredBooks.map((book, idx) => {
                const isSelected = selectedBook?.id === book.id;
                const hasCover = !NO_COVER_IDS.has(book.id);
                const ratingClass =
                  book.rating === null
                    ? "text-[var(--text-muted)]"
                    : book.rating >= 9
                      ? "text-[var(--accent)]"
                      : book.rating >= 7
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]";

                return (
                  <button
                    key={book.id}
                    type="button"
                    onClick={() => setSelectedId(book.id)}
                    className={[
                      "grid h-8 w-full grid-cols-[20px_18px_minmax(0,1fr)_36px_42px] items-center gap-2 px-2.5 text-left sm:grid-cols-[22px_18px_minmax(0,1.45fr)_minmax(0,0.95fr)_38px_46px_76px_64px]",
                      isSelected
                        ? "border-l-2 border-l-[var(--accent)] bg-[var(--bg-elevated)] pl-[8px]"
                        : "hover:bg-[var(--bg-surface)]",
                    ].join(" ")}
                  >
                    <span className="proto-c-mono text-[10px] text-[var(--text-muted)]">
                      {String(idx + 1).padStart(2, "0")}
                    </span>

                    <CoverSquare
                      title={book.title}
                      tone={hasCover ? book.coverTone : null}
                      size="xs"
                    />

                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {book.title}
                      </span>
                      {book.note && (
                        <span
                          aria-hidden="true"
                          className="h-1 w-1 shrink-0 rounded-full bg-[var(--accent)]"
                        />
                      )}
                    </span>

                    <span className="hidden truncate text-[11px] text-[var(--text-secondary)] sm:block">
                      {book.authors}
                    </span>

                    <span className="proto-c-mono text-right text-[11px] text-[var(--text-muted)]">
                      {book.year ?? "—"}
                    </span>

                    <span className={`proto-c-mono text-right text-xs font-semibold ${ratingClass}`}>
                      {book.rating !== null ? `${book.rating}/10` : "—"}
                    </span>

                    <span className="proto-c-mono hidden text-right text-[11px] text-[var(--text-muted)] sm:block">
                      {book.readAt ?? "—"}
                    </span>

                    <span className="hidden justify-end sm:flex">
                      <span
                        className={[
                          "proto-c-mono truncate rounded-[2px] border px-1 py-0.5 text-[9px]",
                          book.status === "read"
                            ? "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-muted)]",
                        ].join(" ")}
                      >
                        {book.status === "read" ? t("books.statusRead") : t("books.statusToRead")}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Compact bottom inspector strip for selected row */}
          {selectedBook && (
            <div className="shrink-0 border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {selectedBook.title}
                  </span>
                  <span className="ml-2 text-[11px] text-[var(--text-secondary)]">
                    {selectedBook.authors}
                  </span>
                </div>
                <div className="proto-c-mono flex shrink-0 items-center gap-2 text-[11px]">
                  <span className="text-[var(--text-muted)]">{selectedBook.year ?? "—"}</span>
                  <span className="text-[var(--accent)]">
                    {selectedBook.rating !== null
                      ? `${selectedBook.rating}${t("books.ratingOutOfTen")}`
                      : t("books.ratingUnrated")}
                  </span>
                  {selectedBook.readAt && (
                    <span className="text-[var(--text-muted)]">{selectedBook.readAt}</span>
                  )}
                </div>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                <span className="proto-c-mono mr-1.5 text-[10px] uppercase text-[var(--text-secondary)]">
                  {t("books.notesLabel")}:
                </span>
                {selectedBook.note ?? "—"}
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
