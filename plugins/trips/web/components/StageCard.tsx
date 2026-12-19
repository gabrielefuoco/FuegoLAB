import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronRight,
  ExternalLink,
  MapPin,
  Paperclip,
  Pencil,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Markdown } from "@/core/markdown/Markdown";
import { cn } from "@/core/ui";
import type { TripDocument, TripStage } from "../../types";
import { hasCoordinates } from "../mapUtils";
import { stageIcon } from "../stageIcon";
import { descriptionPreview, mapsUrl, stagePhotoUrl } from "../tripUtils";

export interface StageCardProps {
  stage: TripStage;
  documents: readonly TripDocument[];
  /** L'orario si sovrappone a un'altra tappa del giorno. */
  colliding: boolean;
  onOpenDocument: (doc: TripDocument) => void;
  onAskModification?: () => void;
}

const GALLERY_INDICES = [0, 1, 2] as const;

/**
 * Card ricca in sola lettura di una tappa: miniatura foto (o tile colorata di ripiego),
 * pillola orario, titolo, indirizzo, anteprima a due righe ed espansione fluida con
 * descrizione completa, galleria, documenti allegati (sola lettura), Maps e bozza in chat.
 */
export function StageCard({
  stage,
  documents,
  colliding,
  onOpenDocument,
  onAskModification,
}: StageCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [failedGallery, setFailedGallery] = useState<Record<number, boolean>>({});

  const thumbUrl = stagePhotoUrl(stage, 0);
  const canShowGallery = hasCoordinates(stage);
  const link = mapsUrl(stage);
  const preview = stage.description ? descriptionPreview(stage.description) : "";
  const iconSymbol = stageIcon(stage.icon);

  useEffect(() => {
    setThumbFailed(false);
    setFailedGallery({});
  }, [thumbUrl, stage.id]);

  const visibleGallery = canShowGallery
    ? GALLERY_INDICES.filter((index) => !failedGallery[index])
    : [];

  return (
    <li className="motion-card-lift overflow-hidden rounded-card bg-surface shadow-soft">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="tap-target flex w-full items-center gap-3 p-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/45"
      >
        <span className="flex h-[74px] w-[74px] shrink-0 items-center justify-center overflow-hidden rounded-card bg-accent-soft text-display text-accent ring-1 ring-subtle">
          {thumbUrl && !thumbFailed ? (
            <img
              src={thumbUrl}
              alt=""
              loading="lazy"
              onError={() => setThumbFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : iconSymbol ? (
            <span aria-hidden="true">{iconSymbol}</span>
          ) : (
            <MapPin className="h-5 w-5" aria-hidden="true" />
          )}
        </span>

        <span className="min-w-0 flex-1">
          {stage.timeSlot && (
            <span className="mb-1 inline-block rounded-pill bg-accent-soft px-2 py-0.5 text-micro font-medium text-accent">
              {stage.timeSlot}
            </span>
          )}
          <span className="block break-words text-title font-medium leading-snug text-primary">
            {stage.activityTitle}
          </span>
          {stage.locationAddress && (
            <span className="mt-0.5 flex items-start gap-1 text-meta text-secondary">
              <MapPin
                className="mt-0.5 h-3 w-3 shrink-0 text-accent"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">{stage.locationAddress}</span>
            </span>
          )}
          {preview.length > 0 && (
            <span className="mt-1 line-clamp-2 text-meta text-muted">
              {preview}
            </span>
          )}
        </span>

        <ChevronRight
          className={cn(
            "h-4 w-4 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
            expanded && "rotate-90",
          )}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="motion-disclosure-in">
          <div className="motion-disclosure-inner">
            <div className="flex flex-col gap-3 border-t border-subtle px-3 pb-3 pt-3">
              {colliding && (
                <p className="flex items-start gap-1.5 rounded-control bg-danger-soft px-2 py-1.5 text-micro text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t("trips.stageCollision")}</span>
                </p>
              )}

              {!canShowGallery && (
                <p className="flex items-start gap-1.5 rounded-control bg-warning-soft px-2 py-1.5 text-micro text-warning">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t("trips.stageNoCoordinates")}</span>
                </p>
              )}

              {stage.description && (
                <Markdown source={stage.description} className="text-meta text-secondary" />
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

              {visibleGallery.length > 0 && (
                <div className="scroll-slim flex gap-2 overflow-x-auto pb-0.5">
                  {visibleGallery.map((photoIndex) => {
                    const photoUrl = stagePhotoUrl(stage, photoIndex);
                    if (!photoUrl) return null;
                    return (
                      <img
                        key={photoIndex}
                        src={photoUrl}
                        alt=""
                        loading="lazy"
                        onError={() =>
                          setFailedGallery((prev) => ({
                            ...prev,
                            [photoIndex]: true,
                          }))
                        }
                        className="h-[78px] w-[112px] shrink-0 rounded-card object-cover shadow-soft"
                      />
                    );
                  })}
                </div>
              )}

              {documents.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-micro font-medium uppercase tracking-wider text-muted">
                    {t("trips.stageDocsTitle")}
                  </p>
                  <ul className="flex flex-col gap-1">
                    {documents.map((doc) => (
                      <li key={doc.id}>
                        <button
                          type="button"
                          onClick={() => onOpenDocument(doc)}
                          className="tap-target flex w-full items-center gap-2 rounded-control bg-elevated/70 px-3 py-2 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated"
                        >
                          <Paperclip
                            className="h-3.5 w-3.5 shrink-0 text-muted"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate text-meta text-primary">
                            {doc.fileName}
                          </span>
                          <span className="shrink-0 text-micro font-medium text-accent">
                            {t("trips.stageDocOpen")}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(link || onAskModification) && (
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tap-target inline-flex items-center gap-1.5 text-meta font-medium text-accent hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("trips.openInMaps")}
                    </a>
                  )}
                  {onAskModification && (
                    <button
                      type="button"
                      onClick={onAskModification}
                      className="tap-target inline-flex items-center gap-1.5 text-meta text-muted transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-primary"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("trips.askModification")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
