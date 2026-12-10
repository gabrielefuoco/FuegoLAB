// PROTOTIPO — A2.2b («Due fasce leggere + pannello trascinabile»). Usa e getta.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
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
import type { VariantProps } from "../variantA2";
import "../variantA2/soft-paper.css";
import "./a22b.css";
import { BookCoverBlock } from "./BookCoverBlock";
import { LibraryPanel } from "./LibraryPanel";

const STORAGE_OPEN_KEY = "pos:proto:a22b:library-open";
const STORAGE_WIDTH_KEY = "pos:proto:a22b:panel-width";
const STORAGE_FULL_KEY = "pos:proto:a22b:panel-full";

const DEFAULT_PANEL_WIDTH = 600;
const MIN_PANEL_WIDTH = 360;
const MAX_PANEL_WIDTH = 820;

function clampPanelWidth(width: number): number {
  return Math.round(Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, width)));
}

function readSessionBool(key: string, fallback = false): boolean {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === "1") return true;
    if (raw === "0") return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function readSessionWidth(): number {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_WIDTH_KEY);
    if (!raw) return DEFAULT_PANEL_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampPanelWidth(parsed) : DEFAULT_PANEL_WIDTH;
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

export function VariantBooks({ theme }: VariantProps): JSX.Element {
  const [params, setParams] = useSearchParams();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);

  // Stato pannello libreria (ricordato per la sessione; chiuso di default, default 600 px)
  const [libraryOpen, setLibraryOpen] = useState<boolean>(() =>
    readSessionBool(STORAGE_OPEN_KEY, false),
  );
  const [panelWidth, setPanelWidth] = useState<number>(readSessionWidth);
  const [isFullScreen, setIsFullScreen] = useState<boolean>(() =>
    readSessionBool(STORAGE_FULL_KEY, false),
  );
  const [isDragging, setIsDragging] = useState(false);

  // Mobile (<768px): switch chat / libreria tramite tab in basso
  const [mobileTab, setMobileTab] = useState<"chat" | "library">("chat");
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(
    null,
  );

  // Stato conversazione dimostrativa
  const [composer, setComposer] = useState("");
  const [extraMessages, setExtraMessages] = useState<string[]>([]);

  // Stato card HITL + libri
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

  // Drag state refs
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);
  const justDraggedRef = useRef(false);

  // Persisti stato sessione
  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_OPEN_KEY, libraryOpen ? "1" : "0");
    } catch {
      // ignora
    }
  }, [libraryOpen]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_WIDTH_KEY, String(panelWidth));
    } catch {
      // ignora
    }
  }, [panelWidth]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_FULL_KEY, isFullScreen ? "1" : "0");
    } catch {
      // ignora
    }
  }, [isFullScreen]);

  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
  }, []);

  const toggleLibrary = useCallback(() => {
    setLibraryOpen((open) => !open);
  }, []);

  const toggleFullScreen = useCallback(() => {
    setIsFullScreen((full) => !full);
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

  // Click fuori dal pannello su desktop (>= 1024px) quando non è tutto schermo
  useEffect(() => {
    if (!libraryOpen || isFullScreen) return;

    const onMouseDown = (e: MouseEvent) => {
      if (window.innerWidth < 1024 || justDraggedRef.current) return;
      const target = e.target as HTMLElement | null;
      if (!target || !rootRef.current?.contains(target)) return;
      if (
        target.closest("[data-focus-drawer]") ||
        target.closest("[data-focus-library-toggle]") ||
        target.closest("[data-focus-chat-interactive]") ||
        target.closest("header")
      ) {
        return;
      }
      closeLibrary();
    };

    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [libraryOpen, isFullScreen, closeLibrary]);

  // Gestione drag maniglia sinistra (>= 1024px)
  useEffect(() => {
    if (!isDragging) return;

    const onPointerMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const delta = start.x - e.clientX;
      setPanelWidth(clampPanelWidth(start.width + delta));
    };

    const onPointerUp = () => {
      dragStartRef.current = null;
      setIsDragging(false);
      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 60);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [isDragging]);

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || window.innerWidth < 1024) return;
    if (isFullScreen) return;
    e.preventDefault();
    const currentWidth =
      asideRef.current?.getBoundingClientRect().width ?? panelWidth;
    dragStartRef.current = { x: e.clientX, width: currentWidth };
    setIsDragging(true);
  };

  const handleResizeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (isFullScreen) setIsFullScreen(false);
      setPanelWidth((w) => clampPanelWidth(w + 24));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (isFullScreen) setIsFullScreen(false);
      setPanelWidth((w) => clampPanelWidth(w - 24));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleFullScreen();
    }
  };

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

  const desktopPanelSizeLabel = isFullScreen
    ? "Tutto schermo"
    : `${panelWidth} px`;

  return (
    <div
      ref={rootRef}
      data-a2-theme={theme}
      className={[
        "a2-root a22b-root flex min-h-[100dvh] flex-col",
        isDragging ? "select-none cursor-col-resize" : "",
      ].join(" ")}
    >
      {/* TOP BAR «via di mezzo»: due fasce leggere (~72 px totali), niente filetto sotto, separa il colore */}
      <header className="a22b-header sticky top-0 z-20 w-full">
        <div className="mx-auto w-full max-w-[1440px] px-4 pt-1.5 pb-1.5 sm:px-6 lg:px-8">
          {/* Fascia 1 (~28-32 px): pillola Personal OS a sx; cronologia, tema e + a pillola a dx */}
          <div className="flex h-7 items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={goLauncher}
              aria-label={t("launcher.backToLauncher")}
              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--a2-paper-soft)] px-3 text-xs font-medium text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("common.appName")}</span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={t("chat.historyAria")}
                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--a2-paper-soft)] px-2.5 text-xs font-medium text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)]"
              >
                <History className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Cronologia</span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label={
                  theme === "dark"
                    ? t("launcher.switchToLight")
                    : t("launcher.switchToDark")
                }
                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--a2-paper-soft)] px-2.5 text-xs font-medium text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)]"
              >
                {theme === "dark" ? (
                  <Sun className="h-3.5 w-3.5" />
                ) : (
                  <Moon className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {theme === "dark"
                    ? t("launcher.themeLight")
                    : t("launcher.themeDark")}
                </span>
              </button>

              <button
                type="button"
                aria-label={t("chat.newChatAria")}
                className="inline-flex h-7 items-center justify-center rounded-full bg-[var(--accent)] px-2.5 text-xs font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Fascia 2: titolo text-3xl + badge agente a pillola + tagline su desktop; pillola Libreria 10 a dx */}
          <div className="mt-0.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="text-2xl font-extralight leading-[0.98] tracking-tight text-[var(--a2-text-primary)] md:text-3xl">
                  {t("books.appName")}
                </h1>
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  {t("books.librarianName")}
                </span>
              </div>
              <p className="hidden truncate text-[11px] leading-tight text-[var(--a2-text-muted)] md:block">
                {t("books.appTagline")}
              </p>
            </div>

            <button
              type="button"
              data-focus-library-toggle
              onClick={toggleLibrary}
              aria-expanded={libraryOpen}
              title="Apri o chiudi Libreria (tasto L)"
              className={[
                "hidden h-8 shrink-0 items-center gap-2 rounded-full px-3.5 text-xs font-medium transition-colors md:inline-flex",
                libraryOpen
                  ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                  : "bg-[var(--a2-paper-soft)] text-[var(--a2-text-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]",
              ].join(" ")}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{t("books.tabLibrary")}</span>
              <span
                className={[
                  "rounded-full px-2 py-0.5 text-[11px] tabular-nums",
                  libraryOpen
                    ? "bg-black/15 text-[var(--accent-fg)]"
                    : "bg-[var(--a2-paper)] text-[var(--accent)]",
                ].join(" ")}
              >
                {books.length}
              </span>
              <kbd
                className={[
                  "hidden rounded-full px-1.5 py-0.5 font-mono text-[10px] lg:inline-block",
                  libraryOpen
                    ? "bg-black/15 text-[var(--accent-fg)]"
                    : "bg-[var(--a2-paper)] text-[var(--a2-text-muted)]",
                ].join(" ")}
              >
                L
              </kbd>
            </button>
          </div>
        </div>
      </header>

      {/* Main layout:
          - < 768px: 1 colonna (Chat o Libreria) con tab bar a pillola in basso
          - 768-1023px: Chat centrata (max-w-[72ch]), Libreria come drawer overlay a destra
          - >= 1024px: Chat centrata (max-w-[72ch]) quando chiusa; quando aperta il pannello
            parte da 600px (trascinabile 360-820px) e restringe la chat; doppio click maniglia -> tutto schermo */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 items-start gap-5 px-4 pt-5 pb-8 sm:px-6 lg:px-8 lg:pb-12">
        {/* COLONNA CHAT CENTRATA (nascosta solo su desktop >= 1024px quando libreria è in tutto schermo) */}
        <section
          aria-label={t("books.tabChat")}
          className={[
            "min-w-0 flex-1",
            mobileTab === "chat" ? "block" : "hidden md:block",
            libraryOpen && isFullScreen ? "lg:hidden" : "",
          ].join(" ")}
        >
            <div className="mx-auto w-full max-w-[72ch] space-y-5">
              {/* Messaggio utente in capsula */}
              <div className="flex justify-end">
                <p className="a22b-bubble-user max-w-[88%] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--a2-text-primary)]">
                  {PROTO_USER_MESSAGE}
                </p>
              </div>

              {/* Risposta assistente */}
              <article className="a22b-tile min-w-0 p-5 sm:p-6">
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
                  <p className="a22b-bubble-user max-w-[88%] px-5 py-3.5 text-[15px] leading-relaxed text-[var(--a2-text-primary)]">
                    {msg}
                  </p>
                </div>
              ))}

              {/* Card HITL: forme morbide a pillola/capsula + carta A2 */}
              <div
                data-focus-chat-interactive
                className={
                  cardDecision === "pending"
                    ? "a22b-hitl-pending p-5 sm:p-6"
                    : "a22b-capsule bg-[var(--a2-paper)] p-4 sm:p-5"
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
                      <span className="text-[11px] uppercase tracking-[0.12em] text-[var(--a2-text-muted)]">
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
                        <h2 className="text-xl font-normal tracking-tight text-[var(--a2-text-primary)] sm:text-2xl">
                          {PROTO_CARD.title}
                        </h2>
                        <p className="mt-1 text-sm text-[var(--a2-text-secondary)]">
                          {PROTO_CARD.authors} · {PROTO_CARD.year}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 space-y-4">
                      {/* Switch Letto / Da leggere a pillola */}
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-xs font-medium text-[var(--a2-text-muted)]">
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
                                  : "text-[var(--a2-text-secondary)] hover:text-[var(--a2-text-primary)]",
                              ].join(" ")}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {cardStatus === "read" && (
                        <>
                          {/* Stepper del voto a capsula (forma A3) */}
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-xs font-medium text-[var(--a2-text-muted)]">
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
                                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper)] text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)]"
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
                                  <span className="text-base font-medium text-[var(--a2-text-muted)]">
                                    --
                                  </span>
                                ) : (
                                  <>
                                    <span className="text-lg font-medium text-[var(--accent)]">
                                      {cardRating}
                                    </span>
                                    <span className="ml-0.5 text-xs text-[var(--a2-text-muted)]">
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
                                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--a2-paper)] text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)] disabled:opacity-35"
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
                              className="text-xs font-medium text-[var(--a2-text-muted)]"
                            >
                              {t("books.readDateLabel")}
                            </label>
                            <input
                              id={dateInputId}
                              type="date"
                              value={cardReadAt}
                              onChange={(e) => setCardReadAt(e.target.value)}
                              className="rounded-full border border-[var(--a2-hairline)] bg-[var(--a2-paper-soft)] px-4 py-1.5 text-sm tabular-nums text-[var(--a2-text-primary)] focus:border-[var(--a2-hairline-strong)] focus:outline-none"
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
                          className="w-full resize-none rounded-[20px] border border-[var(--a2-hairline)] bg-[var(--a2-paper-soft)] px-4 py-2.5 text-sm leading-relaxed text-[var(--a2-text-primary)] placeholder:text-[var(--a2-text-muted)] focus:border-[var(--a2-hairline-strong)] focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Conferma / Scarta a pillola */}
                    <div className="mt-5 flex items-center justify-end gap-2.5">
                      <button
                        type="button"
                        onClick={() => setCardDecision("rejected")}
                        className="rounded-full bg-[var(--a2-paper-soft)] px-5 py-2 text-sm font-medium text-[var(--a2-text-secondary)] transition-colors hover:text-[var(--a2-text-primary)]"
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
                            : "bg-[var(--a2-paper-soft)] text-[var(--a2-text-muted)]",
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
                            ? "truncate text-[var(--a2-text-muted)] line-through"
                            : "truncate font-medium text-[var(--a2-text-primary)]"
                        }
                      >
                        {PROTO_CARD.title}
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--a2-paper-soft)] px-3 py-0.5 text-xs tabular-nums text-[var(--a2-text-secondary)]">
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
                        className="rounded-full bg-[var(--a2-paper-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--a2-text-secondary)] hover:text-[var(--a2-text-primary)]"
                      >
                        {t("books.editAction")}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Composer a capsula piena */}
              <form
                data-focus-chat-interactive
                onSubmit={handleComposerSubmit}
                className="a22b-composer flex items-center gap-2 p-2 pl-5"
              >
                <input
                  type="text"
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  placeholder={t("chat.placeholder")}
                  aria-label={t("chat.placeholder")}
                  className="w-full bg-transparent py-1 text-sm text-[var(--a2-text-primary)] placeholder:text-[var(--a2-text-muted)] focus:outline-none sm:text-base"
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

        {/* MOBILE (< 768px): Libreria a colonna intera quando selezionata */}
        {mobileTab === "library" && (
          <section
            aria-label={t("books.tabLibrary")}
            className="w-full md:hidden"
          >
            <LibraryPanel
              books={books}
              highlightedBookId={highlightedBookId}
              showCloseButton={false}
            />
          </section>
        )}

        {/* TABLET (768–1023px) & DESKTOP (>= 1024px):
            - 768-1023px: overlay drawer a destra
            - >= 1024px: pannello laterale sticky con maniglia trascinabile (360-820px, default 600px)
              e doppio click sulla maniglia -> tutto schermo / ripristina */}
        {libraryOpen && (
          <>
            <div
              aria-hidden="true"
              onClick={closeLibrary}
              className="fixed inset-0 z-30 hidden bg-[var(--bg-backdrop)] md:block lg:hidden"
            />
            <aside
              ref={asideRef}
              data-focus-drawer
              aria-label={t("books.tabLibrary")}
              style={
                !isFullScreen
                  ? ({
                      "--a2b-panel-width": `${panelWidth}px`,
                    } as React.CSSProperties)
                  : undefined
              }
              className={[
                "fixed inset-y-3 right-3 z-40 hidden w-[420px] max-w-[calc(100vw-1.5rem)] md:block lg:static lg:inset-auto lg:z-auto lg:sticky lg:top-[84px] lg:h-[calc(100dvh-6.25rem)]",
                isFullScreen
                  ? "lg:w-full lg:max-w-none lg:flex-1"
                  : "lg:w-[var(--a2b-panel-width)] lg:max-w-[calc(100vw-420px)] lg:shrink-0",
              ].join(" ")}
            >
              {/* Maniglia di ridimensionamento sul bordo sinistro (solo desktop >= 1024px) */}
              <div
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label="Ridimensiona pannello libreria (doppio click per tutto schermo)"
                aria-valuemin={MIN_PANEL_WIDTH}
                aria-valuemax={MAX_PANEL_WIDTH}
                aria-valuenow={isFullScreen ? MAX_PANEL_WIDTH : panelWidth}
                title="Trascina per ridimensionare (360–820 px) · Doppio click per tutto schermo"
                data-testid="a22b-resize-handle"
                onPointerDown={handleResizePointerDown}
                onDoubleClick={toggleFullScreen}
                onKeyDown={handleResizeKeyDown}
                className="group absolute inset-y-4 -left-2.5 z-20 hidden w-4 cursor-col-resize items-center justify-center focus:outline-none lg:flex"
              >
                <span
                  className={[
                    "h-14 w-1.5 rounded-full transition-colors",
                    isDragging || isFullScreen
                      ? "bg-[var(--accent)]"
                      : "bg-[var(--a2-hairline-strong)] group-hover:bg-[var(--accent)] group-focus-visible:bg-[var(--accent)]",
                  ].join(" ")}
                />
              </div>

              <LibraryPanel
                books={books}
                highlightedBookId={highlightedBookId}
                onClose={closeLibrary}
                isFullScreen={isFullScreen}
                onToggleFullScreen={toggleFullScreen}
                panelWidthLabel={desktopPanelSizeLabel}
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
                : "bg-[var(--a2-paper-soft)] text-[var(--a2-text-secondary)]",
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
                : "bg-[var(--a2-paper-soft)] text-[var(--a2-text-secondary)]",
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
