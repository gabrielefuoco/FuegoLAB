import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  EyeOff,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  Trash2,
  X,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, ErrorBanner, IconButton, cn } from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import type {
  FilmExploreEntryDto,
  FilmExploreFonte,
  FilmPreviewCardDto,
} from "./api";
import {
  EXPLORE_PREVIEW_LIMIT,
  useLazyPreviewObserver,
  type PreviewCacheState,
} from "./CatalogPreview";
import {
  CURA_ROW_NAME_MAX,
  CureEditError,
  validaNomeRiga,
} from "../shared/cureEditing";

export interface FilmCatalogCardProps {
  id: string;
  title: string;
  kind: "row" | "catalog";
  variant: "home" | "explore";
  /** Card idratate (usate per righe Home o override diretto). */
  cards?: readonly FilmPreviewCardDto[];
  /** Voce Esplora usata per il caricamento lazy dell'anteprima. */
  exploreEntry?: FilmExploreEntryDto;
  /** Stato coda anteprima (Esplora e cataloghi non-riga in Home). */
  previewState?: PreviewCacheState;
  /** Attributi/metadati di compatibilità per righe idratate. */
  rowId?: string;
  rowOrder?: number;
  rowState?: "accesa" | "spenta";
  rowKind?: "engine" | "agent";
  catalogKind?: FilmExploreFonte | "row";
  cardSorgente?: "anteprima" | "titoli" | "vuota";
  cardNota?: string;
  cardErrore?: string;
  // Home:
  orderIndex?: number;
  isFirst?: boolean;
  isLast?: boolean;
  canEdit?: boolean;
  canMove?: boolean;
  canToggleOff?: boolean;
  renameError?: string | null;
  onClearRenameError?: () => void;
  onRename?: (nextName: string) => Promise<boolean>;
  onMove?: (direction: "su" | "giu") => void;
  onToggleOff?: () => void;
  onHide?: () => void;
  // Explore:
  onActivate?: () => void;
  activating?: boolean;
  activated?: boolean;
  // Preview lazy:
  onVisible?: (entry: FilmExploreEntryDto) => void;
  onRetryPreview?: () => void;
  // Comune:
  onOpenDetail?: (card: FilmPreviewCardDto, trigger: HTMLElement | null) => void;
}

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function fallbackPosterBackground(seed: string): string {
  const h = hashSeed(seed);
  const angle = 135 + (h % 55);
  const xPos = h % 2 === 0 ? "18%" : "82%";
  const yPos = h % 3 === 0 ? "8%" : "16%";
  const accentPct = 18 + (h % 14);
  return `radial-gradient(120% 85% at ${xPos} ${yPos}, color-mix(in srgb, var(--accent) ${accentPct}%, transparent) 0%, transparent 58%), linear-gradient(${angle}deg, var(--bg-elevated), color-mix(in srgb, var(--text-primary) 8%, var(--bg-surface)))`;
}

function PosterCardButton({
  card,
  onOpenDetail,
}: {
  card: FilmPreviewCardDto;
  onOpenDetail?: (card: FilmPreviewCardDto, trigger: HTMLElement | null) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const title = card.titolo?.trim() || t("film.rowUntitled");
  const glyph = title.charAt(0).toUpperCase() || "•";
  const showImage = Boolean(card.poster) && !imgFailed;

  useEffect(() => {
    setImgFailed(false);
  }, [card.poster]);

  return (
    <button
      type="button"
      data-card-id={card.id}
      aria-label={t("film.catalogPosterOpenAria", { titolo: title })}
      onClick={(event) => onOpenDetail?.(card, event.currentTarget)}
      className="group flex min-w-0 cursor-pointer flex-col gap-1.5 text-left transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-85 active:opacity-75"
    >
      <span
        className="relative isolate aspect-[2/3] w-full overflow-hidden rounded-card border border-subtle bg-elevated"
        style={!showImage ? { background: fallbackPosterBackground(card.id || title) } : undefined}
      >
        {showImage ? (
          <img
            src={card.poster!}
            alt=""
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="relative z-[1] block h-full w-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1 left-2 text-display font-semibold leading-none text-muted/45"
          >
            {glyph}
          </span>
        )}
      </span>
      <span
        className="line-clamp-2 text-meta font-medium leading-tight text-primary"
        title={card.titolo ?? undefined}
      >
        {title}
      </span>
    </button>
  );
}

function PosterGrid({
  cards,
  testId,
  onOpenDetail,
}: {
  cards: readonly FilmPreviewCardDto[];
  testId?: string;
  onOpenDetail?: (card: FilmPreviewCardDto, trigger: HTMLElement | null) => void;
}) {
  const visibleCards = cards.slice(0, EXPLORE_PREVIEW_LIMIT);
  return (
    <div
      data-testid={testId}
      className="scroll-slim -mx-1 grid auto-cols-[7rem] grid-flow-col gap-3 overflow-x-auto overscroll-x-contain px-1 pb-2"
    >
      {visibleCards.map((card) => (
        <PosterCardButton
          key={card.id}
          card={card}
          onOpenDetail={onOpenDetail}
        />
      ))}
    </div>
  );
}

function PosterGridSkeleton() {
  return (
    <div
      role="status"
      aria-label={t("film.explorePreviewLoading")}
      className="grid auto-cols-[7rem] grid-flow-col gap-3 overflow-hidden"
    >
      <span className="sr-only">{t("film.explorePreviewLoading")}</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-1.5" aria-hidden="true">
          <div className="aspect-[2/3] w-full animate-pulse rounded-card bg-elevated" />
          <div className="h-3 w-4/5 animate-pulse rounded-badge bg-elevated" />
        </div>
      ))}
    </div>
  );
}

/**
 * Scheda catalogo unificata per Home ed Esplora (Opzione D):
 * - Header pulito: titolo `text-body` + menu `⋯` (Home) oppure `+ Attiva` ghost (Esplora).
 * - Niente switch, descrizione, tipo/fonte, anno sotto il poster, diagnosi o toggle anteprima.
 * - Anteprima poster sempre visibile (lazy per Esplora e cataloghi non-riga in Home), max 12.
 */
export function FilmCatalogCard({
  id,
  title,
  kind,
  variant,
  cards,
  exploreEntry,
  previewState,
  rowId,
  rowOrder,
  rowState,
  rowKind = "engine",
  catalogKind,
  cardSorgente,
  cardNota,
  cardErrore,
  orderIndex,
  isFirst = false,
  isLast = false,
  canEdit = false,
  canMove = false,
  canToggleOff = false,
  renameError = null,
  onClearRenameError,
  onRename,
  onMove,
  onToggleOff,
  onHide,
  onActivate,
  activating = false,
  activated = false,
  onVisible,
  onRetryPreview,
  onOpenDetail,
}: FilmCatalogCardProps) {
  const articleRef = useRef<HTMLElement | null>(null);
  const needsLazyPreview =
    variant === "explore" || kind === "catalog";

  useLazyPreviewObserver(
    articleRef,
    exploreEntry,
    needsLazyPreview,
    previewState,
    onVisible,
  );

  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(title);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  // Evita che Radix ripristini il focus sul trigger `⋯` quando si entra in rinomina dal menu.
  const enteringRenameRef = useRef(false);

  useEffect(() => {
    if (!editing) {
      setDraftName(title);
    }
  }, [title, editing]);

  const startRename = () => {
    if (!canEdit || !onRename) return;
    enteringRenameRef.current = true;
    setDraftName(title);
    setLocalError(null);
    onClearRenameError?.();
    setEditing(true);
  };

  const cancelRename = () => {
    setDraftName(title);
    setLocalError(null);
    onClearRenameError?.();
    setEditing(false);
  };

  const submitRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingName || !onRename) return;

    let cleanName: string;
    try {
      cleanName = validaNomeRiga(draftName);
    } catch (err) {
      setLocalError(
        err instanceof CureEditError
          ? err.message
          : t("film.rowRenameTooLong", { max: CURA_ROW_NAME_MAX }),
      );
      return;
    }

    if (cleanName === title) {
      cancelRename();
      return;
    }

    setLocalError(null);
    onClearRenameError?.();
    setSavingName(true);
    try {
      const ok = await onRename(cleanName);
      if (ok) {
        setEditing(false);
      }
    } finally {
      setSavingName(false);
    }
  };

  const visibleRenameError = localError ?? renameError;
  const isRow = kind === "row";
  const isEngineRow = rowKind === "engine";
  const menuAriaLabel = isRow
    ? t("film.rowActionsAria", { nome: title })
    : t("film.catalogActionsAria", { nome: title });

  const articleProps =
    variant === "explore"
      ? {
          "data-explore-id": id,
          "data-explore-active": "false",
        }
      : {
          "data-row-id": rowId,
          "data-catalog-id": id,
          "data-catalog-kind": catalogKind ?? (isRow ? "row" : "preset"),
          "data-catalog-order": orderIndex,
          "data-row-order": rowOrder,
          "data-row-state": rowState,
        };

  const renderContent = () => {
    if (needsLazyPreview) {
      if (!previewState || previewState.status === "loading") {
        return <PosterGridSkeleton />;
      }
      if (previewState.status === "error") {
        return (
          <div className="space-y-2">
            <ErrorBanner message={previewState.message} />
            {onRetryPreview ? (
              <Button variant="ghost" size="sm" onClick={onRetryPreview}>
                {t("film.retryButton")}
              </Button>
            ) : null}
          </div>
        );
      }
      const loadedCards = previewState.data.cards;
      if (loadedCards.length === 0) {
        return (
          <p
            data-testid="film-explore-preview-empty"
            className="text-micro text-muted"
          >
            {t("film.explorePreviewEmpty")}
          </p>
        );
      }
      return (
        <PosterGrid
          cards={loadedCards}
          testId="film-explore-preview"
          onOpenDetail={onOpenDetail}
        />
      );
    }

    const rowCards = cards ?? [];
    if (rowState === "spenta" && rowCards.length === 0) {
      return (
        <p className="text-micro text-muted">
          {cardNota ?? t("film.rowOffEmptyNote")}
        </p>
      );
    }
    if (cardErrore) {
      return (
        <p className="border-l-2 border-subtle py-0.5 pl-3 text-micro text-secondary">
          <span className="font-medium text-primary">
            {t("film.rowPreviewErrorPrefix")}
          </span>{" "}
          {cardErrore}
        </p>
      );
    }
    if (cardSorgente === "titoli") {
      return (
        <div className="space-y-2">
          <p className="text-micro text-muted">
            {cardNota ??
              (rowState === "spenta" ? t("film.rowOffTitlesNote") : "")}
          </p>
          {rowCards.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {rowCards.map((card) => (
                <li
                  key={card.id}
                  className="rounded-badge bg-elevated px-2 py-0.5 text-micro text-primary"
                >
                  {card.titolo ??
                    (card.tmdbId !== undefined
                      ? `TMDB ${card.tmdbId}`
                      : card.id)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      );
    }
    if (rowCards.length === 0) {
      return (
        <p className="text-micro text-muted">
          {cardNota ?? t("film.rowEmptyCards")}
        </p>
      );
    }
    return <PosterGrid cards={rowCards} onOpenDetail={onOpenDetail} />;
  };

  return (
    <article
      ref={articleRef}
      {...articleProps}
      className="py-4 first:pt-2 last:pb-0.5"
    >
      <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
        {variant === "home" && editing ? (
          <form
            onSubmit={(e) => void submitRename(e)}
            className="flex min-w-0 flex-1 flex-col gap-1.5"
            noValidate
          >
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label={t("film.rowRenameInputLabel")}
                value={draftName}
                disabled={savingName}
                autoFocus
                onChange={(e) => {
                  setDraftName(e.target.value);
                  if (localError) setLocalError(null);
                  if (renameError) onClearRenameError?.();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelRename();
                  }
                }}
                className="min-w-0 flex-1 rounded-control border border-strong bg-elevated px-2 py-1 text-meta text-primary outline-none focus:border-accent"
              />
              <span
                className={cn(
                  "shrink-0 text-data tabular-nums",
                  draftName.trim().length > CURA_ROW_NAME_MAX
                    ? "font-medium text-danger"
                    : "text-muted",
                )}
              >
                {draftName.trim().length}/{CURA_ROW_NAME_MAX}
              </span>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={savingName}
                leadingIcon={<Check className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                {t("film.rowRenameSave")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={savingName}
                leadingIcon={<X className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={cancelRename}
              >
                {t("film.rowRenameCancel")}
              </Button>
            </div>
            {visibleRenameError ? <ErrorBanner message={visibleRenameError} /> : null}
          </form>
        ) : (
          <>
            <h4 className="min-w-0 truncate text-body font-medium text-primary">
              {title}
            </h4>

            {variant === "home" ? (
              <div className="flex shrink-0 items-center">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton
                      variant="ghost"
                      size="sm"
                      aria-label={menuAriaLabel}
                      className="tap-target min-h-[44px] min-w-[44px]"
                    >
                      <MoreHorizontal
                        className="h-4 w-4"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    onCloseAutoFocus={(e) => {
                      if (enteringRenameRef.current) {
                        e.preventDefault();
                        enteringRenameRef.current = false;
                      }
                    }}
                  >
                    {isRow ? (
                      <DropdownMenuItem
                        disabled={!canEdit || !onRename}
                        onSelect={startRename}
                      >
                        <Pencil
                          className="h-3.5 w-3.5 shrink-0 text-secondary"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span>{t("film.rowActionRename")}</span>
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      disabled={!canMove || isFirst || !onMove}
                      onSelect={() => onMove?.("su")}
                    >
                      <ArrowUp
                        className="h-3.5 w-3.5 shrink-0 text-secondary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span>{t("film.rowActionMoveUp")}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!canMove || isLast || !onMove}
                      onSelect={() => onMove?.("giu")}
                    >
                      <ArrowDown
                        className="h-3.5 w-3.5 shrink-0 text-secondary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span>{t("film.rowActionMoveDown")}</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={!canToggleOff || !onToggleOff}
                      onSelect={() => onToggleOff?.()}
                    >
                      <Power
                        className="h-3.5 w-3.5 shrink-0 text-secondary"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span>{t("film.rowActionDeactivate")}</span>
                    </DropdownMenuItem>
                    {isRow && onHide ? (
                      <DropdownMenuItem
                        variant="danger"
                        disabled={!canEdit}
                        onSelect={onHide}
                      >
                        {isEngineRow ? (
                          <EyeOff
                            className="h-3.5 w-3.5 shrink-0"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        ) : (
                          <Trash2
                            className="h-3.5 w-3.5 shrink-0"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {isEngineRow
                            ? t("film.rowActionHide")
                            : t("film.rowActionRemove")}
                        </span>
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : (
              <button
                type="button"
                data-activated={activated ? "true" : "false"}
                aria-label={t("film.exploreActivateAria", { nome: title })}
                disabled={activating || activated || !onActivate}
                onClick={() => onActivate?.()}
                className={cn(
                  "tap-target -mr-2 inline-flex h-8 shrink-0 items-center gap-1 rounded-control px-2.5 text-meta font-medium transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                  activated
                    ? "cursor-default bg-accent-soft text-accent-ink"
                    : "cursor-pointer text-secondary hover:bg-elevated hover:text-primary disabled:cursor-wait disabled:opacity-60",
                )}
              >
                {activated ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t("film.exploreActivatedButton")}</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    <span>{t("film.exploreActivateButton")}</span>
                  </>
                )}
              </button>
            )}
          </>
        )}
      </div>

      {!editing && visibleRenameError ? (
        <div className="mb-2">
          <ErrorBanner message={visibleRenameError} />
        </div>
      ) : null}

      {renderContent()}
    </article>
  );
}
