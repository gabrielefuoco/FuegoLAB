// PROTOTIPO — Proposta A2.2c («segmented in barra + foglio»). Usa e getta.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  History,
  Minus,
  Moon,
  Plus,
  Send,
  Sun,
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
import type { VariantProps } from "../variantA2";
import { BookCoverBlock } from "./BookCoverBlock";
import { LibrarySheet } from "./LibrarySheet";
import "./a22c.css";

const STORAGE_OPEN_KEY = "pos:proto:a22c:library-open";
const STORAGE_EXPANDED_KEY = "pos:proto:a22c:sheet-expanded";

function readSessionFlag(key: string): boolean {
  try {
    return window.sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeSessionFlag(key: string, value: boolean): void {
  try {
    window.sessionStorage.setItem(key, value ? "1" : "0");
  } catch {
    // ignora in contesti senza storage
  }
}

export function VariantBooks({ theme }: VariantProps): ReactElement {
  const [params, setParams] = useSearchParams();
  const rootRef = useRef<HTMLDivElement | null>(null);

  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 767px)").matches
      : false,
  );

  // Stato pannello desktop/tablet (ricordato per la sessione; chiuso di default)
  const [libraryOpen, setLibraryOpen] = useState<boolean>(() =>
    readSessionFlag(STORAGE_OPEN_KEY),
  );
  const [sheetExpanded, setSheetExpanded] = useState<boolean>(() =>
    readSessionFlag(STORAGE_EXPANDED_KEY),
  );

  // Stato tab su mobile (< 768px)
  const [mobileTab, setMobileTab] = useState<"chat" | "library">("chat");

  // Libro evidenziato dopo conferma HITL o click «Vedi in libreria»
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(
    null,
  );

  // Stato conversazione dimostrativa
  const [composer, setComposer] = useState("");
  const [extraMessages, setExtraMessages] = useState<string[]>([]);

  // Stato locale card HITL + libri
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

  // Sincronizza breakpoint mobile (< 768px)
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Persisti stato del foglio per la sessione
  useEffect(() => {
    writeSessionFlag(STORAGE_OPEN_KEY, libraryOpen);
  }, [libraryOpen]);

  useEffect(() => {
    writeSessionFlag(STORAGE_EXPANDED_KEY, sheetExpanded);
  }, [sheetExpanded]);

  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
  }, []);

  const toggleLibrary = useCallback(() => {
    setLibraryOpen((open) => !open);
  }, []);

  const toggleExpand = useCallback(() => {
    setSheetExpanded((prev) => !prev);
  }, []);

  // Scorciatoia L (apri/chiudi) ed Esc (chiudi) su >= 768px
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (window.innerWidth < 768) return;

      if (e.key === "Escape" && libraryOpen) {
        e.preventDefault();
        closeLibrary();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() !== "l") return;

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

      e.preventDefault();
      toggleLibrary();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [libraryOpen, closeLibrary, toggleLibrary]);

  // Click fuori dal foglio su desktop (>= 1024px) quando è al 65%:
  // chiude cliccando su canvas/margini, ma lascia interagire con chat, composer e header.
  useEffect(() => {
    if (!libraryOpen || sheetExpanded) return;

    const onMouseDown = (e: MouseEvent) => {
      if (window.innerWidth < 1024) return;
      const target = e.target as HTMLElement | null;
      if (!target || !rootRef.current?.contains(target)) return;
      if (
        target.closest("[data-a22c-drawer]") ||
        target.closest("[data-a22c-header]") ||
        target.closest("[data-a22c-chat-interactive]")
      ) {
        return;
      }
      closeLibrary();
    };

    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [libraryOpen, sheetExpanded, closeLibrary]);

  const goLauncher = () => {
    const next = new URLSearchParams(params);
    next.set("surface", "launcher");
    setParams(next, { replace: true });
  };

  const toggleTheme = () => {
    const next = new URLSearchParams(params);
    next.set("theme", theme === "dark" ? "light" : "dark");
    setParams(next, { replace: true });
  };

  const handleSegmentSelect = (segment: "chat" | "library") => {
    if (isMobile) {
      setMobileTab(segment);
      return;
    }
    setLibraryOpen(segment === "library");
  };

  const activeSegment: "chat" | "library" = isMobile
    ? mobileTab
    : libraryOpen
      ? "library"
      : "chat";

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

  const openLibraryOnSolaris = () => {
    setHighlightedBookId("2");
    if (isMobile) {
      setMobileTab("library");
    } else {
      setLibraryOpen(true);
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
    setHighlightedBookId("2");
    if (!isMobile) {
      setLibraryOpen(true);
    }
  };

  return (
    <div
      ref={rootRef}
      data-a2-theme={theme}
      className="a2-root a22c-root flex min-h-[100dvh] flex-col"
    >
      {/* Top bar «via di mezzo»: nessun filetto sotto, separata dal colore carta.
          Lo stesso segmented a pillola «Chat | Libreria (10)» guida sia desktop che mobile. */}
      <header data-a22c-header className="a22c-header w-full">
        <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-x-3 gap-y-2.5 px-4 py-3 sm:px-6 md:flex-nowrap lg:px-8 lg:py-3.5">
          {/* Sinistra: pillola ← Personal OS, titolo text-2xl, badge Libraio, tagline su desktop */}
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
            <button
              type="button"
              onClick={goLauncher}
              aria-label={t("launcher.backToLauncher")}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--a2-paper-soft)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("common.appName")}</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-extralight leading-none tracking-tight text-[var(--text-primary)]">
                  {t("books.appName")}
                </h1>
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  {t("books.librarianName")}
                </span>
              </div>
              <p className="mt-1 hidden truncate text-xs text-[var(--text-muted)] lg:block">
                {t("books.appTagline")}
              </p>
            </div>
          </div>

          {/* Unico segmented a pillola «Chat | Libreria (10)»:
              - mobile (<768px): cambia tab a schermo intero
              - desktop/tablet (>=768px): apre/chiude il foglio laterale */}
          <div
            role="tablist"
            aria-label={t("books.appName")}
            data-a22c-segmented
            className="order-3 grid w-full grid-cols-2 items-center gap-1 rounded-full bg-[var(--a2-paper-soft)] p-1 md:order-2 md:ml-auto md:inline-flex md:w-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSegment === "chat"}
              onClick={() => handleSegmentSelect("chat")}
              className={[
                "rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                activeSegment === "chat"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              ].join(" ")}
            >
              {t("books.tabChat")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSegment === "library"}
              onClick={() => handleSegmentSelect("library")}
              className={[
                "rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                activeSegment === "library"
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              ].join(" ")}
            >
              {t("books.tabLibrary")}{" "}
              <span className="tabular-nums opacity-85">({books.length})</span>
            </button>
          </div>

          {/* Destra: cronologia, tema, + a pillola */}
          <div className="order-2 flex shrink-0 items-center gap-1.5 md:order-3">
            <button
              type="button"
              aria-label={t("chat.historyAria")}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--a2-paper-soft)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <History className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "dark"
                  ? t("launcher.switchToLight")
                  : t("launcher.switchToDark")
              }
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--a2-paper-soft)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              aria-label={t("chat.newChatAria")}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-fg)]"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main workspace:
          - < 768px: 1 colonna (Chat oppure Libreria guidata dal segmented in barra)
          - 768–1023px: Chat centrata; foglio come overlay a destra (65% o tutto schermo)
          - >= 1024px:
              * chiuso -> Chat centrata max-w-[72ch]
              * 65%    -> Chat affiancata che si restringe + foglio laterale al 65%
              * full   -> foglio libreria espanso a tutta larghezza sotto la barra */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 items-start gap-6 px-4 pt-5 pb-10 sm:px-6 lg:px-8 lg:pb-12">
        {/* COLONNA CHAT */}
        <section
          aria-label={t("books.tabChat")}
          className={[
            "min-w-0 flex-1",
            mobileTab === "chat" ? "block" : "hidden md:block",
            libraryOpen && sheetExpanded ? "lg:hidden" : "",
          ].join(" ")}
        >
          <div className="mx-auto w-full max-w-[72ch] space-y-5">
            {/* Messaggio utente: bolla carta morbida arrotondata */}
            <div className="flex justify-end">
              <p className="a22c-bubble-user max-w-[88%] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--text-primary)]">
                {PROTO_USER_MESSAGE}
              </p>
            </div>

            {/* Risposta assistente con tabella e formula KaTeX */}
            <article className="a22c-sheet min-w-0 p-5 sm:p-6">
              <div className="mb-3 flex items-center gap-2">
                <span className="rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-[11px] font-medium tracking-wide text-[var(--accent)]">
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
                <p className="a22c-bubble-user max-w-[88%] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--text-primary)]">
                  {msg}
                </p>
              </div>
            ))}

            {/* Card HITL: forme a capsula/pillola da A3, colori e ombre morbide da A2 */}
            <div
              data-a22c-chat-interactive
              className={
                cardDecision === "pending"
                  ? "a22c-hitl-pending p-5 sm:p-6"
                  : "a22c-capsule p-4 sm:p-5"
              }
            >
              {cardDecision === "pending" ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent)]">
                      {cardStatus === "read"
                        ? t("books.headerAddRead")
                        : t("books.headerAddToRead")}
                    </span>
                    <span className="text-[11px] uppercase tracking-[0.12em] text-[var(--text-muted)]">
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
                      <h2 className="text-xl font-normal tracking-tight text-[var(--text-primary)] sm:text-2xl">
                        {PROTO_CARD.title}
                      </h2>
                      <p className="mt-1 text-sm text-[var(--text-secondary)]">
                        {PROTO_CARD.authors} · {PROTO_CARD.year}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 space-y-4">
                    {/* Switch Letto / Da leggere a pillola */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--text-muted)]">
                        {t("books.statusLabel")}
                      </span>
                      <div
                        role="tablist"
                        aria-label={t("books.readingStatusAria")}
                        className="inline-flex rounded-full bg-[var(--a2-paper-soft)] p-1"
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
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                            ].join(" ")}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {cardStatus === "read" && (
                      <>
                        {/* Stepper del voto a capsula (forma A3, palette A2) */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[var(--text-muted)]">
                            {t("books.ratingLabel")}
                          </span>
                          <div
                            role="group"
                            aria-label={t("books.ratingLabel")}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--a2-paper-soft)] p-1"
                          >
                            <button
                              type="button"
                              onClick={() => stepRating(-1)}
                              aria-label={t("common.decreaseValue", {
                                label: t("books.ratingLabel"),
                              })}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper)] text-[var(--text-secondary)] shadow-[var(--a2-shadow-soft)] transition-colors hover:text-[var(--text-primary)]"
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
                              className="min-w-[3.75rem] rounded-full px-2 py-0.5 text-center tabular-nums"
                            >
                              {cardRating === null ? (
                                <span className="text-base font-medium text-[var(--text-muted)]">
                                  --
                                </span>
                              ) : (
                                <>
                                  <span className="text-lg font-semibold text-[var(--accent)]">
                                    {cardRating}
                                  </span>
                                  <span className="ml-0.5 text-xs text-[var(--text-muted)]">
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
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper)] text-[var(--text-secondary)] shadow-[var(--a2-shadow-soft)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-35"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Data lettura a pillola */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor={dateInputId}
                            className="text-xs font-medium text-[var(--text-muted)]"
                          >
                            {t("books.readDateLabel")}
                          </label>
                          <input
                            id={dateInputId}
                            type="date"
                            value={cardReadAt}
                            onChange={(e) => setCardReadAt(e.target.value)}
                            className="rounded-full border border-[var(--border-subtle)] bg-[var(--a2-paper-soft)] px-4 py-1.5 text-sm tabular-nums text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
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
                        className="w-full resize-none rounded-[20px] border border-[var(--border-subtle)] bg-[var(--a2-paper-soft)] px-4 py-2.5 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Conferma / Scarta a pillole */}
                  <div className="mt-5 flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setCardDecision("rejected")}
                      className="rounded-full bg-[var(--a2-paper-soft)] px-5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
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
                    <span
                      className={[
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        cardDecision === "confirmed"
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "bg-[var(--a2-paper-soft)] text-[var(--text-muted)]",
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
                          ? "truncate text-[var(--text-muted)] line-through"
                          : "truncate font-medium text-[var(--text-primary)]"
                      }
                    >
                      {PROTO_CARD.title}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--a2-paper-soft)] px-3 py-0.5 text-xs tabular-nums text-[var(--text-secondary)]">
                      {cardDecision === "rejected"
                        ? t("hitl.rejected")
                        : cardStatus === "read" && cardRating !== null
                          ? `${t("books.statusRead")} · ${cardRating}${t("books.ratingOutOfTen")}`
                          : cardStatus === "read"
                            ? t("books.statusRead")
                            : t("books.statusToRead")}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {cardDecision === "confirmed" && (
                      <button
                        type="button"
                        onClick={openLibraryOnSolaris}
                        className="rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent)] transition-opacity hover:opacity-85"
                      >
                        Vedi in libreria
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCardDecision("pending");
                        setHighlightedBookId(null);
                      }}
                      className="rounded-full bg-[var(--a2-paper-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {t("books.editAction")}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Composer a capsula piena */}
            <form
              data-a22c-chat-interactive
              onSubmit={handleComposerSubmit}
              className="a22c-composer flex items-center gap-2 p-2 pl-5"
            >
              <input
                type="text"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                placeholder={t("chat.placeholder")}
                aria-label={t("chat.placeholder")}
                className="w-full bg-transparent py-1 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none sm:text-base"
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

        {/* MOBILE (< 768px): Libreria a colonna intera quando selezionata nel segmented */}
        {mobileTab === "library" && (
          <section
            aria-label={t("books.tabLibrary")}
            className="w-full md:hidden"
          >
            <LibrarySheet
              books={books}
              highlightedBookId={highlightedBookId}
              expanded={false}
              showSheetControls={false}
            />
          </section>
        )}

        {/* TABLET (768–1023px) & DESKTOP (>= 1024px):
            Foglio laterale al ~65% espandibile a tutto schermo */}
        {libraryOpen && (
          <>
            <div
              aria-hidden="true"
              onClick={closeLibrary}
              className="fixed inset-0 z-30 hidden bg-[var(--bg-backdrop)] md:block lg:hidden"
            />
            <aside
              data-a22c-drawer
              aria-label={t("books.tabLibrary")}
              className={
                sheetExpanded
                  ? "fixed inset-3 z-40 hidden w-auto md:block lg:static lg:inset-auto lg:z-auto lg:h-[calc(100dvh-7rem)] lg:w-full lg:shrink-0"
                  : "fixed inset-y-3 right-3 z-40 hidden w-[65vw] max-w-[calc(100vw-1.5rem)] md:block lg:static lg:inset-auto lg:z-auto lg:sticky lg:top-4 lg:h-[calc(100dvh-7rem)] lg:w-[65%] lg:max-w-none lg:shrink-0"
              }
            >
              <LibrarySheet
                books={books}
                highlightedBookId={highlightedBookId}
                expanded={sheetExpanded}
                onToggleExpand={toggleExpand}
                onClose={closeLibrary}
              />
            </aside>
          </>
        )}
      </main>
    </div>
  );
}
