// PROTOTIPO — A2.2a («barra unica compatta + pannello a scatti»). Usa e getta.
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
  BookOpen,
  Check,
  History,
  MessageSquare,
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
import "../variantA2/soft-paper.css";
import { BookCoverBlock } from "./BookCoverBlock";
import { LibraryPanel, type PanelSize } from "./LibraryPanel";

const STORAGE_OPEN_KEY = "pos:proto:a22a:library-open";
const STORAGE_SIZE_KEY = "pos:proto:a22a:panel-size";

function readSessionLibraryOpen(): boolean {
  try {
    return window.sessionStorage.getItem(STORAGE_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function readSessionPanelSize(): PanelSize {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_SIZE_KEY);
    if (raw === "compact" || raw === "wide" || raw === "full") {
      return raw;
    }
    return "wide";
  } catch {
    return "wide";
  }
}

export function VariantBooks({
  theme,
}: {
  theme: "light" | "dark";
}): ReactElement {
  const [params, setParams] = useSearchParams();
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Stato pannello libreria (chiuso di default; default scatto: Largo ~560 px)
  const [libraryOpen, setLibraryOpen] = useState<boolean>(
    readSessionLibraryOpen,
  );
  const [panelSize, setPanelSize] = useState<PanelSize>(readSessionPanelSize);

  // Mobile (< 768px): switch chat / libreria tramite tab bar in basso
  const [mobileTab, setMobileTab] = useState<"chat" | "library">("chat");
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

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_OPEN_KEY, libraryOpen ? "1" : "0");
    } catch {
      // ignora in contesti senza storage
    }
  }, [libraryOpen]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_SIZE_KEY, panelSize);
    } catch {
      // ignora in contesti senza storage
    }
  }, [panelSize]);

  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
  }, []);

  const toggleLibrary = useCallback(() => {
    setLibraryOpen((open) => !open);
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

  // Click fuori dal pannello su desktop (>= 1024px) quando affiancato
  useEffect(() => {
    if (!libraryOpen || panelSize === "full") return;

    const onMouseDown = (e: MouseEvent) => {
      if (window.innerWidth < 1024) return;
      const target = e.target as HTMLElement | null;
      if (!target || !rootRef.current?.contains(target)) return;
      if (
        target.closest("[data-a22a-drawer]") ||
        target.closest("[data-a22a-library-toggle]") ||
        target.closest("[data-a22a-chat-interactive]")
      ) {
        return;
      }
      closeLibrary();
    };

    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [libraryOpen, panelSize, closeLibrary]);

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

  const resetChat = () => {
    setExtraMessages([]);
    setComposer("");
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

  const openLibraryOnSolaris = () => {
    setHighlightedBookId("2");
    if (window.innerWidth < 768) {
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
    if (window.innerWidth >= 768) {
      setLibraryOpen(true);
    }
  };

  const isFull = panelSize === "full";
  const drawerPositionClass = isFull
    ? "fixed inset-3 z-40 hidden md:block lg:inset-auto lg:absolute lg:inset-x-8 lg:top-4 lg:bottom-4 lg:z-30 lg:w-auto"
    : panelSize === "compact"
      ? "fixed inset-y-3 right-3 z-40 hidden w-[380px] max-w-[calc(100vw-1.5rem)] md:block lg:static lg:inset-auto lg:z-auto lg:sticky lg:top-4 lg:h-[calc(100dvh-6rem)] lg:w-[420px] lg:max-w-none lg:shrink-0"
      : "fixed inset-y-3 right-3 z-40 hidden w-[min(560px,calc(100vw-1.5rem))] md:block lg:static lg:inset-auto lg:z-auto lg:sticky lg:top-4 lg:h-[calc(100dvh-6rem)] lg:w-[560px] lg:max-w-none lg:shrink-0";

  return (
    <div
      ref={rootRef}
      data-a2-theme={theme}
      className="a2-root flex min-h-[100dvh] flex-col"
    >
      {/* Top bar «via di mezzo»: una riga sola, nessun filetto sotto, separazione tramite colore A2 */}
      <header
        className="sticky top-0 z-20 w-full bg-[var(--a2-paper)]"
        style={{ boxShadow: "var(--a2-shadow-soft)" }}
      >
        <div className="mx-auto flex w-full max-w-[1400px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          {/* Sinistra: pillola ← Personal OS + titolo text-2xl + badge agente + tagline desktop */}
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={goLauncher}
              aria-label={t("launcher.backToLauncher")}
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-[var(--a2-paper-soft)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] sm:px-3.5"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("common.appName")}</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-extralight leading-none tracking-tight text-[var(--text-primary)]">
                  {t("books.appName")}
                </h1>
                <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  {t("books.librarianName")}
                </span>
              </div>
              <p className="mt-1 hidden truncate text-xs text-[var(--text-muted)] sm:block">
                {t("books.appTagline")}
              </p>
            </div>
          </div>

          {/* Destra: tutte pillole h-9 (36px) */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-a22a-library-toggle
              onClick={toggleLibrary}
              aria-expanded={libraryOpen}
              title="Apri o chiudi Libreria (tasto L)"
              className={[
                "hidden h-9 items-center gap-2 rounded-full px-3.5 text-xs font-medium transition-colors md:inline-flex",
                libraryOpen
                  ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]"
                  : "bg-[var(--a2-paper-soft)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              ].join(" ")}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{t("books.tabLibrary")}</span>
              <span
                className={[
                  "rounded-full px-2 py-0.5 text-[11px] tabular-nums",
                  libraryOpen
                    ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "bg-[var(--a2-paper)] text-[var(--text-muted)]",
                ].join(" ")}
              >
                {books.length}
              </span>
              <kbd className="hidden rounded-full bg-[var(--a2-paper)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] lg:inline-block">
                L
              </kbd>
            </button>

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
              title={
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
              onClick={resetChat}
              aria-label={t("chat.newChatAria")}
              title={t("chat.newChatTitle")}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] transition-opacity hover:opacity-85"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main layout:
          - < 768px: 1 colonna (Chat o Libreria) con tab bar a pillola in basso
          - 768–1023px: Chat centrata (max-w-[72ch]), Libreria come drawer overlay a destra
          - >= 1024px: Chat centrata (max-w-[72ch]); Compatto (420px) e Largo (560px) affiancano e
            restringono la chat; Tutto schermo (100%) copre l'area di lavoro lasciando la chat dietro. */}
      <main
        className={[
          "relative mx-auto flex w-full max-w-[1400px] flex-1 items-start gap-6 px-4 pt-5 pb-8 sm:px-6 lg:px-8 lg:pb-12",
          libraryOpen && isFull
            ? "lg:h-[calc(100dvh-4.25rem)] lg:flex-none lg:overflow-hidden"
            : "",
        ].join(" ")}
      >
        {/* COLONNA CHAT CENTRATA */}
        <section
          aria-label={t("books.tabChat")}
          aria-hidden={libraryOpen && isFull ? true : undefined}
          className={[
            "min-w-0 flex-1",
            mobileTab === "chat" ? "block" : "hidden md:block",
          ].join(" ")}
        >
          <div className="mx-auto w-full max-w-[72ch] space-y-5">
            {/* Messaggio utente */}
            <div className="flex justify-end">
              <p className="a2-bubble-user max-w-[88%] rounded-[24px] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--text-primary)]">
                {PROTO_USER_MESSAGE}
              </p>
            </div>

            {/* Risposta assistente con tabella e formula KaTeX */}
            <article className="a2-sheet min-w-0 rounded-[24px] p-5 sm:p-6">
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
                <p className="a2-bubble-user max-w-[88%] rounded-[24px] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--text-primary)]">
                  {msg}
                </p>
              </div>
            ))}

            {/* Card HITL (forme a pillola/capsula A3 + colori carta morbida A2) */}
            <div
              data-a22a-chat-interactive
              className={
                cardDecision === "pending"
                  ? "a2-hitl-pending rounded-[24px] p-5 sm:p-6"
                  : "a2-card rounded-[24px] p-4 sm:p-5"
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
                    <div className="flex items-center justify-between gap-4">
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
                        {/* Stepper del voto a capsula (forma A3, colori A2) */}
                        <div className="flex items-center justify-between gap-4">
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
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                              style={{ boxShadow: "var(--a2-shadow-soft)" }}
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
                                  <span className="text-lg font-medium text-[var(--accent)]">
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
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-35"
                              style={{ boxShadow: "var(--a2-shadow-soft)" }}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Data lettura in pillola */}
                        <div className="flex items-center justify-between gap-4">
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
                        className="w-full resize-none rounded-[18px] border border-[var(--border-subtle)] bg-[var(--a2-paper-soft)] px-4 py-2.5 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Conferma / Scarta a pillola */}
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

            {/* Composer a capsula piena: sempre libero, mai coperto dal pannello */}
            <form
              data-a22a-chat-interactive
              onSubmit={handleComposerSubmit}
              className="a2-sheet flex items-center gap-2 rounded-full p-2 pl-5"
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

        {/* MOBILE (< 768px): Libreria a schermo intero quando selezionata nella tab bar */}
        {mobileTab === "library" && (
          <section
            aria-label={t("books.tabLibrary")}
            className="w-full md:hidden"
          >
            <LibraryPanel
              books={books}
              highlightedBookId={highlightedBookId}
              panelSize="full"
              onPanelSizeChange={setPanelSize}
              showCloseButton={false}
              showSizeSegmented={false}
            />
          </section>
        )}

        {/* TABLET (768–1023px) & DESKTOP (>= 1024px):
            Unico pannello libreria con larghezze a scatti (420px / 560px / 100%) */}
        {libraryOpen && (
          <>
            <div
              aria-hidden="true"
              onClick={closeLibrary}
              className="fixed inset-0 z-30 hidden bg-[var(--bg-backdrop)] md:block lg:hidden"
            />
            <aside
              data-a22a-drawer
              aria-label={t("books.tabLibrary")}
              className={drawerPositionClass}
            >
              <LibraryPanel
                books={books}
                highlightedBookId={highlightedBookId}
                panelSize={panelSize}
                onPanelSizeChange={setPanelSize}
                onClose={closeLibrary}
              />
            </aside>
          </>
        )}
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
            aria-selected={mobileTab === "chat"}
            onClick={() => setMobileTab("chat")}
            className={[
              "inline-flex items-center justify-center gap-2 rounded-full py-2.5 text-xs font-medium transition-colors",
              mobileTab === "chat"
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "bg-[var(--a2-paper-soft)] text-[var(--text-secondary)]",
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
              "inline-flex items-center justify-center gap-2 rounded-full py-2.5 text-xs font-medium transition-colors",
              mobileTab === "library"
                ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                : "bg-[var(--a2-paper-soft)] text-[var(--text-secondary)]",
            ].join(" ")}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>
              {t("books.tabLibrary")}{" "}
              <span className="tabular-nums opacity-80">{books.length}</span>
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
