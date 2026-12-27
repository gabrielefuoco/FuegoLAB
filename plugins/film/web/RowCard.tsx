import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Check, EyeOff, MoreHorizontal, Pencil, Trash2, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, ErrorBanner, IconButton } from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import { Switch } from "@/core/ui/shadcn/switch";
import type {
  FilmExploreEntryDto,
  FilmHydratedRowDto,
  FilmPreviewCardDto,
} from "./api";
import { exploreTypeLabel } from "./CatalogPreview";
import { CURA_ROW_NAME_MAX, CureEditError, validaNomeRiga } from "../shared/cureEditing";

export interface RowCardProps {
  row: FilmHydratedRowDto;
  isFirst: boolean;
  isLast: boolean;
  canEdit: boolean;
  /** Permette lo switch di disattivazione via `/esplora/attiva` anche senza cura caricata. */
  canToggle?: boolean;
  /** Permette il riordino via `/esplora/ordine` anche senza cura caricata. */
  canMove?: boolean;
  /** Posizione globale nella Home (0-based), usata dai test e dall'accessibilità. */
  orderIndex?: number;
  /** Metadati Esplora corrispondenti (es. tipo anime/bambini e descrizione). */
  exploreEntry?: FilmExploreEntryDto;
  disabledReason?: string | null;
  renameError?: string | null;
  onClearRenameError?: () => void;
  onToggle: (rowId: string, nextOn: boolean) => void;
  onRename: (rowId: string, nextName: string) => Promise<boolean>;
  onMove: (rowId: string, direction: "su" | "giu") => void;
  onHide?: (row: FilmHydratedRowDto) => void;
  onOpenDetail?: (card: FilmPreviewCardDto, trigger: HTMLElement | null) => void;
}

/**
 * Scheda minimale di una riga attiva nella Home YACA (v9):
 * titolo + tipo/descrizione + switch (disattiva verso Esplora) + menu `⋯`
 * (rinomina inline, sposta su/giù, nascondi/rimuovi). I poster mostrano sotto solo il titolo.
 */
export function RowCard({
  row,
  isFirst,
  isLast,
  canEdit,
  canToggle = canEdit,
  canMove = canEdit,
  orderIndex,
  exploreEntry,
  renameError = null,
  onClearRenameError,
  onToggle,
  onRename,
  onMove,
  onHide,
  onOpenDetail,
}: RowCardProps) {
  const isOn = row.stato === "accesa";
  const typeText = exploreEntry
    ? exploreTypeLabel(exploreEntry.tipo)
    : row.medium === "series"
      ? t("film.exploreTypeSerie")
      : t("film.exploreTypeFilm");
  const isEngineRow = row.origine === "motore";
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(row.nome);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  // Evita che Radix ripristini il focus sul trigger `⋯` quando si entra in rinomina dal menu.
  const enteringRenameRef = useRef(false);

  useEffect(() => {
    if (!editing) {
      setDraftName(row.nome);
    }
  }, [row.nome, editing]);

  const startRename = () => {
    if (!canEdit) return;
    enteringRenameRef.current = true;
    setDraftName(row.nome);
    setLocalError(null);
    onClearRenameError?.();
    setEditing(true);
  };

  const cancelRename = () => {
    setDraftName(row.nome);
    setLocalError(null);
    onClearRenameError?.();
    setEditing(false);
  };

  const submitRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingName) return;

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

    if (cleanName === row.nome) {
      cancelRename();
      return;
    }

    setLocalError(null);
    onClearRenameError?.();
    setSavingName(true);
    try {
      const ok = await onRename(row.rowId, cleanName);
      if (ok) {
        setEditing(false);
      }
    } finally {
      setSavingName(false);
    }
  };

  const visibleError = localError ?? renameError;

  return (
    <article
      data-row-id={row.rowId}
      data-catalog-id={row.catalog_id ?? undefined}
      data-catalog-kind="row"
      data-catalog-order={orderIndex}
      data-row-order={row.ordine}
      data-row-state={row.stato}
      className="space-y-2.5 py-4 first:pt-0 last:pb-0"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          {editing ? (
            <form
              onSubmit={(e) => void submitRename(e)}
              className="flex min-w-0 flex-1 flex-col gap-2"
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
                  className="min-w-0 flex-1 rounded-control border border-strong bg-elevated px-2.5 py-1 text-meta text-primary outline-none focus:border-accent"
                />
                <span
                  className={
                    draftName.trim().length > CURA_ROW_NAME_MAX
                      ? "shrink-0 text-micro font-medium tabular-nums text-danger"
                      : "shrink-0 text-micro tabular-nums text-muted"
                  }
                >
                  {draftName.trim().length}/{CURA_ROW_NAME_MAX}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={savingName}
                  leadingIcon={<Check className="h-3.5 w-3.5" />}
                >
                  {t("film.rowRenameSave")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={savingName}
                  leadingIcon={<X className="h-3.5 w-3.5" />}
                  onClick={cancelRename}
                >
                  {t("film.rowRenameCancel")}
                </Button>
              </div>
            </form>
          ) : (
            <div className="min-w-0 flex-1 self-center space-y-0.5">
              <h4
                className={
                  isOn
                    ? "truncate text-body font-medium text-primary"
                    : "truncate text-body font-medium text-secondary line-through"
                }
              >
                {row.nome}
              </h4>
              <p className="text-micro text-muted">{typeText}</p>
              {exploreEntry?.descrizione ? (
                <p className="line-clamp-2 text-micro text-secondary">
                  {exploreEntry.descrizione}
                </p>
              ) : null}
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1">
            <Switch
              checked={isOn}
              aria-label={
                isOn
                  ? t("film.rowToggleOnLabel", { nome: row.nome })
                  : t("film.rowToggleOffLabel", { nome: row.nome })
              }
              disabled={!canToggle}
              onCheckedChange={(checked) => onToggle(row.rowId, checked)}
            />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  variant="ghost"
                  size="sm"
                  aria-label={t("film.rowActionsAria", { nome: row.nome })}
                  disabled={!canEdit && !canMove && !onHide}
                  className="tap-target min-h-[44px] min-w-[44px]"
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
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
                <DropdownMenuItem disabled={!canEdit} onSelect={startRename}>
                  <Pencil className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                  <span>{t("film.rowActionRename")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canMove || isFirst}
                  onSelect={() => onMove(row.rowId, "su")}
                >
                  <ArrowUp className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                  <span>{t("film.rowActionMoveUp")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canMove || isLast}
                  onSelect={() => onMove(row.rowId, "giu")}
                >
                  <ArrowDown className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                  <span>{t("film.rowActionMoveDown")}</span>
                </DropdownMenuItem>
                {onHide ? (
                  <DropdownMenuItem
                    disabled={!canEdit}
                    onSelect={() => onHide(row)}
                  >
                    {isEngineRow ? (
                      <EyeOff className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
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
        </div>

        {visibleError ? <ErrorBanner message={visibleError} /> : null}
      </div>

      <div className={isOn ? undefined : "opacity-55"}>
        {!isOn && row.card.length === 0 ? (
          <p className="text-micro text-muted">
            {row.cardNota ?? t("film.rowOffEmptyNote")}
          </p>
        ) : !isOn && row.cardSorgente === "titoli" ? (
          <div className="space-y-2">
            <p className="text-micro text-muted">
              {row.cardNota ?? t("film.rowOffTitlesNote")}
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {row.card.map((card) => (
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
          </div>
        ) : row.cardErrore ? (
          <p className="border-l-2 border-subtle pl-3 py-0.5 text-micro text-secondary">
            <span className="font-medium text-primary">
              {t("film.rowPreviewErrorPrefix")}
            </span>{" "}
            {row.cardErrore}
          </p>
        ) : row.card.length === 0 ? (
          <p className="text-micro text-muted">
            {row.cardNota ?? t("film.rowEmptyCards")}
          </p>
        ) : row.cardSorgente === "titoli" ? (
          <div className="space-y-2">
            {row.cardNota ? (
              <p className="text-micro text-muted">{row.cardNota}</p>
            ) : null}
            <ul className="flex flex-wrap gap-1.5">
              {row.card.map((card) => (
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
          </div>
        ) : (
          <div className="space-y-1.5">
            {!isOn ? (
              <p className="text-micro text-muted">
                {row.cardNota ?? t("film.rowOffLabel")}
              </p>
            ) : null}
            <div className="scroll-slim flex gap-2.5 overflow-x-auto pb-1">
              {row.card.map((card) => {
                const cardTitle = card.titolo ?? t("film.rowUntitled");
                const canOpen = Boolean(onOpenDetail && card.id?.trim());
                const inner = (
                  <>
                    <div className="aspect-[2/3] w-24 overflow-hidden rounded-control border border-subtle bg-elevated">
                      {card.poster ? (
                        <img
                          src={card.poster}
                          alt={cardTitle}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center px-1 text-center text-micro text-muted">
                          {t("film.rowNoPosterFallback")}
                        </div>
                      )}
                    </div>
                    <p
                      className="line-clamp-2 text-micro font-medium leading-tight text-primary"
                      title={card.titolo ?? undefined}
                    >
                      {cardTitle}
                    </p>
                  </>
                );

                if (canOpen) {
                  return (
                    <button
                      key={card.id}
                      type="button"
                      data-detail-card-id={card.id}
                      aria-label={t("film.detailOpenAria", { titolo: cardTitle })}
                      onClick={(event) => onOpenDetail?.(card, event.currentTarget)}
                      className="w-24 shrink-0 cursor-pointer space-y-1 text-left transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-85 active:opacity-75 motion-reduce:transition-none"
                    >
                      {inner}
                    </button>
                  );
                }

                return (
                  <div key={card.id} className="w-24 shrink-0 space-y-1">
                    {inner}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
