// PROTOTIPO — Direzione B: «Editoriale» (usa e getta).
// Risponde a «che cosa deve sembrare?»: un supplemento letterario a colonna stretta (~62ch),
// titoli in serif, corpo in sans, filetti orizzontali al posto di riquadri, cifre di rivista,
// copertine piccole monocrome e piena leggibilità sia in chiaro che in scuro.

import "./editorial.css";
import { useMemo, useState } from "react";
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowUpRight,
  Search,
  SendHorizontal,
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
  PROTO_APPS,
  PROTO_ASSISTANT_MESSAGE,
  PROTO_BOOKS,
  PROTO_USER_MESSAGE,
} from "../fixtures";
import { EditorialCover } from "./EditorialCover";
import { EditorialHitlCard } from "./EditorialHitlCard";

export interface VariantProps {
  theme: "light" | "dark";
}

// Due titoli senza copertina (uno in Letti, uno in Da leggere) per verificare la resa dell'indice.
const MISSING_COVER_IDS = new Set(["4", "9"]);

export function VariantLauncher({ theme }: VariantProps) {
  return (
    <div
      data-b-theme={theme}
      className="b-sans min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      <div className="mx-auto w-full max-w-[62ch] px-5 pb-16 pt-8 sm:px-6 sm:pt-12">
        {/* Testata editoriale */}
        <header className="border-t-2 border-[var(--text-primary)] pt-4">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-[var(--text-muted)]">
            <span>{t("common.appName")}</span>
            <div className="flex items-center gap-4">
              <span>
                {theme === "light"
                  ? t("launcher.themeLight")
                  : t("launcher.themeDark")}
              </span>
              <button
                type="button"
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {t("launcher.logout")}
              </button>
            </div>
          </div>

          <h1 className="b-serif mt-5 border-b border-[var(--border-strong)] pb-4 text-3xl font-normal tracking-tight text-[var(--text-primary)] sm:text-4xl">
            {t("launcher.yourApps")}
          </h1>
        </header>

        {/* Sommario delle app — solo filetti orizzontali, nessun riquadro */}
        <main className="mt-2">
          {PROTO_APPS.map((app, index) => {
            const numeral = String(index + 1).padStart(2, "0");
            return (
              <button
                key={app.id}
                type="button"
                className="group flex w-full items-start gap-5 border-b border-[var(--border-subtle)] py-6 text-left hover:bg-[var(--bg-surface)]"
              >
                <span className="b-serif w-10 shrink-0 pt-0.5 text-3xl leading-none tabular-nums text-[var(--text-muted)] group-hover:text-[var(--accent)]">
                  {numeral}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 className="b-serif text-2xl font-normal leading-snug text-[var(--text-primary)]">
                      {app.name}
                    </h2>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--accent)]" />
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">
                    {app.tagline}
                  </p>
                  <p className="mt-2.5 text-[11px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    {app.count}
                  </p>
                </div>
              </button>
            );
          })}
        </main>
      </div>
    </div>
  );
}

export function VariantBooks({ theme }: VariantProps) {
  const [activeSection, setActiveSection] = useState<"chat" | "library">("chat");
  const [statusTab, setStatusTab] = useState<"read" | "to_read">("read");
  const [search, setSearch] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [draft, setDraft] = useState("");

  const counts = useMemo(() => {
    let read = 0;
    let toRead = 0;
    for (const book of PROTO_BOOKS) {
      if (book.status === "read") read++;
      else toRead++;
    }
    return { read, toRead };
  }, []);

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = PROTO_BOOKS.filter((book) => {
      if (book.status !== statusTab) return false;
      if (q) {
        const hay = `${book.title} ${book.authors}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusTab === "read") {
        return matchesRatingFilter(book.rating, ratingFilter);
      }
      return true;
    });

    if (statusTab === "read" && sortMode === "rating") {
      return [...filtered].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    }
    return filtered;
  }, [statusTab, search, ratingFilter, sortMode]);

  const hasActiveFilters =
    search.trim().length > 0 ||
    (statusTab === "read" && ratingFilter !== "all");

  const jumpTo = (section: "chat" | "library") => {
    setActiveSection(section);
    const id = section === "chat" ? "b-section-chat" : "b-section-library";
    document.getElementById(id)?.scrollIntoView();
  };

  return (
    <div
      data-b-theme={theme}
      className="b-sans min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      <div className="mx-auto w-full max-w-[62ch] px-5 pb-16 pt-6 sm:px-6 sm:pt-10">
        {/* Testata del fascicolo Libri */}
        <header className="border-t-2 border-[var(--text-primary)] pt-3.5">
          <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.12em] text-[var(--text-muted)]">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3 w-3" />
              <span>{t("launcher.backToLauncher")}</span>
            </button>
            <span>{t("books.librarianName")}</span>
          </div>

          <div className="mt-4 pb-4">
            <h1 className="b-serif text-3xl font-normal tracking-tight text-[var(--text-primary)] sm:text-4xl">
              {t("books.appName")}
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {t("books.appTagline")}
            </p>
          </div>

          {/* Barra di navigazione tra le due parti della colonna */}
          <nav
            aria-label={t("books.appName")}
            className="flex items-center gap-6 border-y border-[var(--border-subtle)] text-xs"
          >
            <button
              type="button"
              onClick={() => jumpTo("chat")}
              className={[
                "-mb-px border-b-2 py-2.5 font-medium",
                activeSection === "chat"
                  ? "border-[var(--accent)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]",
              ].join(" ")}
            >
              {t("books.tabChat")}
            </button>
            <button
              type="button"
              onClick={() => jumpTo("library")}
              className={[
                "-mb-px inline-flex items-baseline gap-1.5 border-b-2 py-2.5 font-medium",
                activeSection === "library"
                  ? "border-[var(--accent)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]",
              ].join(" ")}
            >
              <span>{t("books.tabLibrary")}</span>
              <span className="b-serif text-sm tabular-nums text-[var(--text-muted)]">
                {PROTO_BOOKS.length}
              </span>
            </button>
          </nav>
        </header>

        {/* PARTE I — Conversazione + Scheda HITL */}
        <section id="b-section-chat" className="pt-7">
          {/* Messaggio utente: nota di lettura con filetto laterale, nessuna bolla */}
          <div className="border-l-2 border-[var(--border-strong)] pl-4">
            <p className="text-[15px] italic leading-[1.65] text-[var(--text-secondary)]">
              {PROTO_USER_MESSAGE}
            </p>
          </div>

          {/* Risposta assistente con <Markdown> (elenco, tabella, formula) */}
          <article className="mt-7">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--accent)]">
              {t("books.librarianName")}
            </div>
            <Markdown
              source={PROTO_ASSISTANT_MESSAGE}
              className="b-editorial-prose"
            />
          </article>

          {/* Scheda HITL */}
          <EditorialHitlCard />

          {/* Compositore minimale a filetto inferiore */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setDraft("");
            }}
            className="mt-6 flex items-center gap-2 border-b border-[var(--border-strong)] pb-2 focus-within:border-[var(--accent)]"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t("chat.placeholder")}
              aria-label={t("chat.placeholder")}
              className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            <button
              type="submit"
              aria-label={t("chat.sendAria")}
              className="shrink-0 p-1 text-[var(--text-secondary)] hover:text-[var(--accent)]"
            >
              <SendHorizontal className="h-4 w-4" />
            </button>
          </form>
        </section>

        {/* PARTE II — Indice della Libreria */}
        <section
          id="b-section-library"
          className="mt-12 border-t-2 border-[var(--text-primary)] pt-6"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h2 className="b-serif text-2xl font-normal text-[var(--text-primary)] sm:text-3xl">
              {t("books.tabLibrary")}
            </h2>

            {/* Tab Letti / Da leggere */}
            <div
              role="tablist"
              aria-label={t("books.statusAria")}
              className="flex items-baseline gap-5"
            >
              {(
                [
                  { id: "read", label: t("books.tabRead"), count: counts.read },
                  {
                    id: "to_read",
                    label: t("books.tabToRead"),
                    count: counts.toRead,
                  },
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
                      "inline-flex items-baseline gap-1.5 border-b-2 pb-1 text-xs",
                      active
                        ? "border-[var(--accent)] font-medium text-[var(--text-primary)]"
                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]",
                    ].join(" ")}
                  >
                    <span>{tab.label}</span>
                    <span className="b-serif text-base tabular-nums">
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Ricerca a filetto singolo */}
          <div className="mt-5 flex items-center gap-2 border-b border-[var(--border-subtle)] pb-2 focus-within:border-[var(--text-primary)]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("books.searchPlaceholder")}
              aria-label={t("books.searchAria")}
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label={t("books.clearSearchAria")}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Filtri voto + ordinamento (solo Letti) */}
          {statusTab === "read" && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-2.5">
              <div className="no-scrollbar flex flex-wrap items-center gap-3.5 overflow-x-auto">
                {RATING_FILTER_OPTIONS.map((chip) => {
                  const active = ratingFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setRatingFilter(chip.id)}
                      className={[
                        "border-b pb-0.5 text-[11px]",
                        active
                          ? "border-[var(--accent)] font-medium text-[var(--text-primary)]"
                          : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]",
                      ].join(" ")}
                    >
                      {chip.label}
                    </button>
                  );
                })}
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
                className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ArrowDownWideNarrow className="h-3 w-3 text-[var(--accent)]" />
                <span>
                  {sortMode === "recent"
                    ? t("books.sortRecent")
                    : t("books.sortRating")}
                </span>
              </button>
            </div>
          )}

          {/* Elenco libri: indice aperto con soli filetti orizzontali */}
          <div className="mt-1">
            {filteredBooks.length === 0 ? (
              <div className="border-b border-[var(--border-subtle)] py-10 text-center">
                <p className="b-serif text-base text-[var(--text-secondary)]">
                  {hasActiveFilters
                    ? t("books.emptyFiltered")
                    : statusTab === "read"
                      ? t("books.emptyRead")
                      : t("books.emptyToRead")}
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setRatingFilter("all");
                    }}
                    className="mt-2 border-b border-[var(--accent)] text-xs font-medium text-[var(--accent)]"
                  >
                    {t("books.resetFilters")}
                  </button>
                )}
              </div>
            ) : (
              <div>
                {filteredBooks.map((book) => {
                  const missingCover = MISSING_COVER_IDS.has(book.id);
                  return (
                    <article
                      key={book.id}
                      className="flex items-start gap-4 border-b border-[var(--border-subtle)] py-4"
                    >
                      <EditorialCover
                        title={book.title}
                        coverTone={book.coverTone}
                        missing={missingCover}
                      />

                      <div className="min-w-0 flex-1">
                        <h3 className="b-serif text-[17px] font-normal leading-[1.3] text-[var(--text-primary)]">
                          {book.title}
                        </h3>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          <span>
                            {book.authors || t("books.unknownAuthor")}
                          </span>
                          {book.year ? (
                            <span className="tabular-nums"> · {book.year}</span>
                          ) : null}
                          {book.status === "read" && book.readAt ? (
                            <span className="capitalize text-[var(--text-muted)]">
                              {" · "}
                              {formatReadDate(book.readAt)}
                            </span>
                          ) : null}
                        </p>
                        {book.note && (
                          <p className="mt-1.5 text-xs italic leading-relaxed text-[var(--text-muted)]">
                            «{book.note}»
                          </p>
                        )}
                      </div>

                      {book.status === "read" && (
                        <div className="shrink-0 pt-0.5 text-right tabular-nums">
                          {book.rating !== null ? (
                            <div className="inline-flex items-baseline">
                              <span className="b-serif text-[28px] leading-none text-[var(--text-primary)]">
                                {book.rating}
                              </span>
                              <span className="ml-0.5 text-[10px] text-[var(--text-muted)]">
                                {t("books.ratingOutOfTen")}
                              </span>
                            </div>
                          ) : (
                            <span className="b-serif text-2xl leading-none text-[var(--text-muted)]">
                              —
                            </span>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
