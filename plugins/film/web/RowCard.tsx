import { useEffect, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Check, Pencil, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, ErrorBanner, IconButton } from "@/core/ui";
import type { FilmHydratedRowDto } from "./api";
import { CURA_ROW_NAME_MAX, CureEditError, validaNomeRiga } from "../shared/cureEditing";

export interface RowCardProps {
  row: FilmHydratedRowDto;
  isFirst: boolean;
  isLast: boolean;
  canEdit: boolean;
  disabledReason?: string | null;
  renameError?: string | null;
  onClearRenameError?: () => void;
  onToggle: (rowId: string, nextOn: boolean) => void;
  onRename: (rowId: string, nextName: string) => Promise<boolean>;
  onMove: (rowId: string, direction: "su" | "giu") => void;
}

/**
 * Scheda di una singola riga della Home YACA con controlli di modifica cura:
 * stato (switch acceso/spento), rinomina inline (max 32 caratteri) e riordino
 * tramite frecce su/giù accessibili.
 */
export function RowCard({
  row,
  isFirst,
  isLast,
  canEdit,
  renameError = null,
  onClearRenameError,
  onToggle,
  onRename,
  onMove,
}: RowCardProps) {
  const isOn = row.stato === "accesa";
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(row.nome);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);

  useEffect(() => {
    if (!editing) {
      setDraftName(row.nome);
    }
  }, [row.nome, editing]);

  const startRename = () => {
    if (!canEdit) return;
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
          : t("film.hitlProposalNameTooLong", { max: CURA_ROW_NAME_MAX }),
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
      data-row-order={row.ordine}
      data-row-state={row.stato}
      className="space-y-2.5 rounded-card bg-surface p-3.5 shadow-soft ring-1 ring-subtle"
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
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <h4
                className={
                  isOn
                    ? "min-w-0 truncate text-body font-medium text-primary"
                    : "min-w-0 truncate text-body font-medium text-secondary line-through"
                }
              >
                {row.nome}
              </h4>
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("film.rowRenameButtonLabel", { nome: row.nome })}
                disabled={!canEdit}
                onClick={startRename}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
            </div>
          )}

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Chip size="sm" tone={isOn ? "accent" : "neutral"}>
              {isOn ? t("film.rowOnBadge") : t("film.rowOffBadge")}
            </Chip>
            <Chip size="sm" tone="neutral">
              {row.origine === "agente"
                ? t("film.rowOriginAgent")
                : t("film.rowOriginEngine")}
            </Chip>

            <button
              type="button"
              role="switch"
              aria-checked={isOn}
              aria-label={
                isOn
                  ? t("film.rowToggleOnLabel", { nome: row.nome })
                  : t("film.rowToggleOffLabel", { nome: row.nome })
              }
              disabled={!canEdit}
              onClick={() => onToggle(row.rowId, !isOn)}
              className={
                isOn
                  ? "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-badge bg-accent p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                  : "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-badge bg-elevated p-0.5 ring-1 ring-subtle transition-colors disabled:cursor-not-allowed disabled:opacity-45"
              }
            >
              <span
                aria-hidden="true"
                className={
                  isOn
                    ? "inline-block h-4 w-4 translate-x-4 rounded-badge bg-canvas shadow-soft transition-transform"
                    : "inline-block h-4 w-4 translate-x-0 rounded-badge bg-secondary shadow-soft transition-transform"
                }
              />
            </button>

            <div className="flex items-center gap-0.5">
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("film.rowMoveUpLabel", { nome: row.nome })}
                disabled={!canEdit || isFirst}
                onClick={() => onMove(row.rowId, "su")}
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t("film.rowMoveDownLabel", { nome: row.nome })}
                disabled={!canEdit || isLast}
                onClick={() => onMove(row.rowId, "giu")}
              >
                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
            </div>
          </div>
        </div>

        {visibleError ? <ErrorBanner message={visibleError} /> : null}
      </div>

      <div className={isOn ? undefined : "opacity-55"}>
        {row.cardErrore ? (
          <div className="rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-secondary">
            <span className="font-medium text-primary">
              {t("film.rowPreviewErrorPrefix")}
            </span>{" "}
            {row.cardErrore}
          </div>
        ) : row.card.length === 0 ? (
          <p className="text-micro text-muted">{t("film.rowEmptyCards")}</p>
        ) : row.cardSorgente === "titoli" ? (
          <div className="space-y-2">
            {row.cardNota ? (
              <p className="text-micro text-muted">{row.cardNota}</p>
            ) : null}
            <ul className="flex flex-wrap gap-1.5">
              {row.card.map((card) => (
                <li
                  key={card.id}
                  className="rounded-control border border-subtle bg-elevated px-2.5 py-1 text-micro text-primary"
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
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {row.card.map((card) => (
              <div key={card.id} className="w-24 shrink-0 space-y-1">
                <div className="aspect-[2/3] w-24 overflow-hidden rounded-control border border-subtle bg-elevated">
                  {card.poster ? (
                    <img
                      src={card.poster}
                      alt={card.titolo ?? t("film.rowUntitled")}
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
                  {card.titolo ?? t("film.rowUntitled")}
                </p>
                {card.anno ? (
                  <p className="text-micro text-muted tabular-nums">
                    {card.anno}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
