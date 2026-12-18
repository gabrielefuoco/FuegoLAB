import { useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ExternalLink,
  MapPin,
  Paperclip,
  Pencil,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { stageIcon } from "../stageIcon";
import { Markdown } from "@/core/markdown/Markdown";
import { Button, IconButton, cn } from "@/core/ui";
import type { TripStage } from "../../types";
import { hasCoordinates } from "../mapUtils";
import { descriptionPreview, mapsUrl } from "../tripUtils";

export interface StageCardProps {
  stage: TripStage;
  /** Posizione (1-based) nel giorno e quante tappe ha il giorno: per i limiti di su/giù. */
  position: number;
  total: number;
  documentCount: number;
  /** L'orario si sovrappone a un'altra tappa del giorno. */
  colliding: boolean;
  busy: boolean;
  onEdit: () => void;
  onMove: (direction: "up" | "down") => void;
  onOpenDocs: () => void;
}

/**
 * Una tappa della timeline (ticket 179): chiusa mostra icona, titolo, orario e una riga di
 * descrizione; aperta il markdown, i sotto-passi, il luogo e i comandi (modifica, sposta,
 * documenti, Maps). Il tap sull'intestazione apre/chiude: su telefono è tutto il bottone
 * (≥44 px), non un'icona da centrare col dito.
 */
export function StageCard({
  stage,
  position,
  total,
  documentCount,
  colliding,
  busy,
  onEdit,
  onMove,
  onOpenDocs,
}: StageCardProps) {
  const [expanded, setExpanded] = useState(false);
  const link = mapsUrl(stage);
  const preview = stage.description ? descriptionPreview(stage.description) : "";

  return (
    <li className="rounded-panel border border-subtle bg-surface shadow-soft transition-shadow duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:shadow-lift">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="tap-target flex w-full items-start gap-3 rounded-panel px-3 py-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
      >
        <span
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-elevated text-lg"
        >
          {stageIcon(stage.icon) ? <span>{stageIcon(stage.icon)}</span> : <MapPin className="h-4 w-4 text-muted" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="min-w-0 break-words text-body font-medium text-primary">
              {stage.activityTitle}
            </span>
            {stage.timeSlot && (
              <span className="shrink-0 text-meta font-medium text-accent">
                {stage.timeSlot}
              </span>
            )}
          </span>
          {!expanded && preview.length > 0 && (
            <span className="mt-0.5 block truncate text-meta text-secondary">{preview}</span>
          )}
        </span>
        <span className="mt-0.5 shrink-0 text-muted">
          <ChevronDown
            className={cn(
              "h-4 w-4 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
              expanded && "rotate-180",
            )}
            aria-hidden="true"
          />
        </span>
      </button>

      {expanded && (
        <div className="motion-disclosure-in">
          <div className="motion-disclosure-inner">
            <div className="flex flex-col gap-3 border-t border-subtle px-3 py-3">
              {colliding && (
                <p className="flex items-start gap-1.5 rounded-control bg-danger-soft px-2 py-1.5 text-micro text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t("trips.stageCollision")}</span>
                </p>
              )}

              {!hasCoordinates(stage) && (
                <p className="flex items-start gap-1.5 rounded-control bg-warning-soft px-2 py-1.5 text-micro text-warning">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t("trips.stageNoCoordinates")}</span>
                </p>
              )}

              {stage.description && (
                <Markdown source={stage.description} className="text-meta" />
              )}

              {stage.subSteps.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {stage.subSteps.map((step, index) => (
                    <li
                      key={`${index}-${step}`}
                      className="flex items-start gap-2 text-meta text-secondary"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-pill bg-accent"
                      />
                      <span className="min-w-0 break-words">{step}</span>
                    </li>
                  ))}
                </ul>
              )}

              {stage.imageUrl && (
                <img
                  src={stage.imageUrl}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="max-h-40 w-full rounded-control object-cover"
                />
              )}

              {stage.locationAddress && (
                <p className="flex items-start gap-1.5 text-meta text-secondary">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                  <span className="min-w-0 break-words">{stage.locationAddress}</span>
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={<Pencil className="h-3.5 w-3.5" />}
                  onClick={onEdit}
                  disabled={busy}
                >
                  {t("trips.editStage")}
                </Button>
                <Button
                  variant="soft"
                  size="sm"
                  leadingIcon={<Paperclip className="h-3.5 w-3.5" />}
                  onClick={onOpenDocs}
                  disabled={busy}
                >
                  {t("trips.docsButton", { count: documentCount })}
                </Button>
                <div className="ml-auto flex items-center gap-1">
                  <IconButton
                    size="md"
                    variant="ghost"
                    className="tap-target-square"
                    aria-label={t("trips.stageMoveUp")}
                    disabled={busy || position <= 1}
                    onClick={() => onMove("up")}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    size="md"
                    variant="ghost"
                    className="tap-target-square"
                    aria-label={t("trips.stageMoveDown")}
                    disabled={busy || position >= total}
                    onClick={() => onMove("down")}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>
              </div>

              {link && (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="tap-target inline-flex items-center gap-1.5 self-start text-meta text-accent hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("trips.openInMaps")}
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
