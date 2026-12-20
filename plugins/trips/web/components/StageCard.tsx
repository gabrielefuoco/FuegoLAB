import { useEffect, useMemo, useState } from "react";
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
import { PhotoViewer, cn, type PhotoViewerItem } from "@/core/ui";
import type { TripDocument, TripStage } from "../../types";
import { stageIcon } from "../stageIcon";
import {
  descriptionPreview,
  hasValidStagePhotoCoordinates,
  mapsUrl,
  stagePhotoUrl,
  stagePhotosListUrl,
  type StagePhotoEntry,
} from "../tripUtils";

export interface StageCardProps {
  stage: TripStage;
  documents: readonly TripDocument[];
  /** L'orario si sovrappone a un'altra tappa del giorno. */
  colliding: boolean;
  onOpenDocument: (doc: TripDocument) => void;
  onAskModification?: () => void;
}

const MAX_STAGE_PHOTOS = 6;

type PhotosState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "loaded"; photos: StagePhotoEntry[] }
  | { status: "fallback"; fallbackUrl: string | null };

function parseStagePhotos(payload: unknown): StagePhotoEntry[] {
  if (!payload || typeof payload !== "object") return [];
  const rawList = (payload as { photos?: unknown }).photos;
  if (!Array.isArray(rawList)) return [];
  const entries: StagePhotoEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rawUrl = (item as { url?: unknown }).url;
    if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) continue;
    const rawLarge = (item as { largeUrl?: unknown }).largeUrl;
    const largeUrl =
      typeof rawLarge === "string" && rawLarge.trim().length > 0
        ? rawLarge
        : rawUrl;
    entries.push({ url: rawUrl, largeUrl });
    if (entries.length >= MAX_STAGE_PHOTOS) break;
  }
  return entries;
}

function appendLargeParam(url: string): string {
  return url.includes("?") ? `${url}&large=1` : `${url}?large=1`;
}

/**
 * Card ricca in sola lettura di una tappa: miniatura foto cliccabile (o tile colorata di
 * ripiego), pillola orario, titolo, indirizzo, anteprima a due righe ed espansione fluida
 * con descrizione completa, galleria fino a 6 foto apribili nel visore, documenti allegati
 * (sola lettura), Maps e bozza in chat.
 */
export function StageCard({
  stage,
  documents,
  colliding,
  onOpenDocument,
  onAskModification,
}: StageCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [failedIndices, setFailedIndices] = useState<Record<number, boolean>>({});
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const photosListUrl = stagePhotosListUrl(stage, MAX_STAGE_PHOTOS);
  const fallbackPhotoUrl = stagePhotoUrl(stage, 0);
  const hasMapCoordinates = hasValidStagePhotoCoordinates(stage);
  const link = mapsUrl(stage);
  const preview = stage.description ? descriptionPreview(stage.description) : "";
  const iconSymbol = stageIcon(stage.icon);

  const [photosState, setPhotosState] = useState<PhotosState>(() =>
    photosListUrl ? { status: "loading" } : { status: "idle" },
  );

  useEffect(() => {
    setFailedIndices({});
    setFallbackFailed(false);
    setViewerIndex(null);

    if (!photosListUrl) {
      setPhotosState({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    let alive = true;
    setPhotosState({ status: "loading" });

    (async () => {
      try {
        const res = await fetch(photosListUrl, {
          method: "GET",
          credentials: "include",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (!alive) return;
        if (!res.ok) {
          setPhotosState({ status: "fallback", fallbackUrl: fallbackPhotoUrl });
          return;
        }
        const payload = await res.json();
        if (!alive) return;
        setPhotosState({ status: "loaded", photos: parseStagePhotos(payload) });
      } catch {
        if (!alive || controller.signal.aborted) return;
        setPhotosState({ status: "fallback", fallbackUrl: fallbackPhotoUrl });
      }
    })();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [photosListUrl, fallbackPhotoUrl, stage.id]);

  const galleryEntries = useMemo(() => {
    if (photosState.status !== "loaded") return [];
    return photosState.photos
      .map((entry, originalIndex) => ({ entry, originalIndex }))
      .filter(({ originalIndex }) => !failedIndices[originalIndex]);
  }, [photosState, failedIndices]);

  const thumbEntry = useMemo(() => {
    if (photosState.status === "loaded") {
      if (galleryEntries.length === 0) return null;
      return {
        url: galleryEntries[0]!.entry.url,
        originalIndex: galleryEntries[0]!.originalIndex,
        isFallback: false,
      };
    }
    if (photosState.status === "fallback" && photosState.fallbackUrl && !fallbackFailed) {
      return {
        url: photosState.fallbackUrl,
        originalIndex: 0,
        isFallback: true,
      };
    }
    return null;
  }, [photosState, galleryEntries, fallbackFailed]);

  const viewerPhotos: PhotoViewerItem[] = useMemo(() => {
    if (photosState.status === "loaded") {
      return galleryEntries.map(({ entry }, idx) => ({
        url: entry.url,
        largeUrl: entry.largeUrl,
        alt: t("trips.stagePhotoAlt", {
          title: stage.activityTitle,
          index: idx + 1,
        }),
      }));
    }
    if (photosState.status === "fallback" && photosState.fallbackUrl && !fallbackFailed) {
      return [
        {
          url: photosState.fallbackUrl,
          largeUrl: appendLargeParam(photosState.fallbackUrl),
          alt: t("trips.stagePhotoAlt", {
            title: stage.activityTitle,
            index: 1,
          }),
        },
      ];
    }
    return [];
  }, [photosState, galleryEntries, fallbackFailed, stage.activityTitle]);

  const fallbackTileContent = iconSymbol ? (
    <span aria-hidden="true">{iconSymbol}</span>
  ) : (
    <MapPin className="h-5 w-5" aria-hidden="true" />
  );

  const headerBody = (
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
  );

  const chevron = (
    <ChevronRight
      className={cn(
        "h-4 w-4 shrink-0 text-muted transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
        expanded && "rotate-90",
      )}
      aria-hidden="true"
    />
  );

  return (
    <li className="motion-card-lift overflow-hidden rounded-card bg-surface shadow-soft">
      {thumbEntry ? (
        <div className="flex w-full items-center gap-3 p-3">
          <button
            type="button"
            onClick={() => setViewerIndex(0)}
            aria-label={t("trips.openStagePhotosAria", { title: stage.activityTitle })}
            className="tap-target flex h-[74px] w-[74px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-card bg-accent-soft text-display text-accent ring-1 ring-subtle transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-90"
          >
            <img
              src={thumbEntry.url}
              alt={t("trips.stagePhotoAlt", {
                title: stage.activityTitle,
                index: 1,
              })}
              loading="lazy"
              onError={() => {
                if (thumbEntry.isFallback) {
                  setFallbackFailed(true);
                } else {
                  setFailedIndices((prev) => ({
                    ...prev,
                    [thumbEntry.originalIndex]: true,
                  }));
                }
              }}
              className="h-full w-full object-cover"
            />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            className="tap-target flex min-w-0 flex-1 items-center gap-3 rounded-control text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/45"
          >
            {headerBody}
            {chevron}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="tap-target flex w-full items-center gap-3 p-3 text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/45"
        >
          <span
            data-stage-photo-fallback="true"
            className="flex h-[74px] w-[74px] shrink-0 items-center justify-center overflow-hidden rounded-card bg-accent-soft text-display text-accent ring-1 ring-subtle"
          >
            {fallbackTileContent}
          </span>
          {headerBody}
          {chevron}
        </button>
      )}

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

              {!hasMapCoordinates && (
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

              {galleryEntries.length > 0 && (
                <div className="scroll-slim flex gap-2 overflow-x-auto pb-0.5">
                  {galleryEntries.map(({ entry, originalIndex }, visibleIdx) => (
                    <button
                      key={`${originalIndex}:${entry.url}`}
                      type="button"
                      onClick={() => setViewerIndex(visibleIdx)}
                      aria-label={t("trips.openStagePhotoIndexAria", {
                        title: stage.activityTitle,
                        index: visibleIdx + 1,
                      })}
                      className="tap-target h-[78px] w-[112px] shrink-0 cursor-pointer overflow-hidden rounded-card bg-elevated shadow-soft ring-1 ring-subtle transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-90"
                    >
                      <img
                        src={entry.url}
                        alt={t("trips.stagePhotoAlt", {
                          title: stage.activityTitle,
                          index: visibleIdx + 1,
                        })}
                        loading="lazy"
                        onError={() =>
                          setFailedIndices((prev) => ({
                            ...prev,
                            [originalIndex]: true,
                          }))
                        }
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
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

      <PhotoViewer
        open={viewerIndex !== null && viewerPhotos.length > 0}
        onClose={() => setViewerIndex(null)}
        photos={viewerPhotos}
        initialIndex={viewerIndex ?? 0}
        title={stage.activityTitle}
      />
    </li>
  );
}
