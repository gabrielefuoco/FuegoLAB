import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Clock,
  ExternalLink,
  MapPin,
  Paperclip,
} from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Markdown } from "@/core/markdown/Markdown";
import { PhotoViewer, type PhotoViewerItem } from "@/core/ui";
import type { TripDocument, TripStage } from "../../types";
import { stageIcon } from "../stageIcon";
import {
  descriptionPreview,
  formatRatingIt,
  formatReviewsIt,
  hasValidStagePhotoCoordinates,
  mapsUrl,
  stageAddresses,
  stageHours,
  stagePhotoUrl,
  stagePhotosListUrl,
  type StagePhotoEntry,
} from "../tripUtils";
import "./stage-motion.css";

export interface StageCardProps {
  stage: TripStage;
  documents: readonly TripDocument[];
  /** L'orario si sovrappone a un'altra tappa del giorno. */
  colliding: boolean;
  /** Ultima tappa della giornata: niente linea verticale né nota di trasferimento. */
  isLast?: boolean;
  /** Nota di trasferimento opzionale verso la tappa successiva (es. «12 min a piedi»). */
  transit?: string | null;
  onOpenDocument: (doc: TripDocument) => void;
}

const MAX_STAGE_PHOTOS = 10;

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

function readStageTransit(
  stage: TripStage,
  propTransit: string | null | undefined,
): string | null {
  const fromProp = propTransit?.trim();
  if (fromProp) return fromProp;
  const raw = (stage as TripStage & { transit?: unknown }).transit;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}

function splitTimeSlot(timeSlot: string | null | undefined): {
  start: string | null;
  end: string | null;
} {
  const trimmed = timeSlot?.trim() ?? "";
  if (!trimmed) return { start: null, end: null };
  const parts = trimmed.split(/\s*[-–—]\s*/).filter(Boolean);
  if (parts.length >= 2) {
    return { start: parts[0]!, end: parts[1]! };
  }
  return { start: trimmed, end: null };
}

/**
 * Riga tappa in timeline verticale piatta (D5, D16):
 * - rail a sinistra con orario `text-data` allineato, punto accent con alone `accent-soft`
 *   e linea verticale hairline verso la tappa successiva;
 * - nota di trasferimento `text-data text-muted` fra le tappe quando il dato esiste;
 * - titolo `text-title`, indirizzo `text-meta`, descrizione 2 righe chiuse (`1fr → 0fr`),
 *   chevron `▾` rotante ed espansione fluida (`0fr → 1fr`, `inert` da chiuso);
 * - galleria espansa fino a 10 foto escludendo la URL usata come miniatura (dedup),
 *   documenti allegati in sola lettura e link Maps neutro.
 */
export function StageCard({
  stage,
  documents,
  colliding,
  isLast = false,
  transit: propTransit,
  onOpenDocument,
}: StageCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [failedIndices, setFailedIndices] = useState<Record<number, boolean>>({});
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const photosListUrl = stagePhotosListUrl(stage, MAX_STAGE_PHOTOS);
  const fallbackPhotoUrl = stagePhotoUrl(stage, 0);
  const hasMapCoordinates = hasValidStagePhotoCoordinates(stage);
  const link = mapsUrl(stage);
  const addresses = stageAddresses(stage);
  const hours = stageHours(stage);
  const rawRating = stage.place?.rating;
  const ratingText =
    typeof rawRating === "number" && Number.isFinite(rawRating)
      ? formatRatingIt(rawRating)
      : null;
  const rawReviews = stage.place?.reviews;
  const reviewsLabel =
    typeof rawReviews === "number" && Number.isFinite(rawReviews) && rawReviews > 0
      ? Math.round(rawReviews) === 1
        ? t("trips.stageReviewsOne")
        : t("trips.stageReviewsCount", { count: formatReviewsIt(rawReviews) })
      : null;
  const ratingLine =
    ratingText === null
      ? null
      : reviewsLabel !== null
        ? t("trips.stageRatingWithReviews", { rating: ratingText, reviews: reviewsLabel })
        : t("trips.stageRatingOnly", { rating: ratingText });
  const preview = stage.description ? descriptionPreview(stage.description) : "";
  const iconSymbol = stageIcon(stage.icon);
  const timeParts = splitTimeSlot(stage.timeSlot);
  const transitNote = !isLast ? readStageTransit(stage, propTransit) : null;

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

  // Galleria espansa: fino a 10 foto escludendo quella usata come miniatura (dedup per URL).
  const expandedGalleryEntries = useMemo(() => {
    if (photosState.status !== "loaded") return [];
    const thumbUrl = thumbEntry?.url ?? null;
    return galleryEntries
      .map((item, viewerIdx) => ({ ...item, viewerIdx }))
      .filter(({ entry }) => thumbUrl === null || entry.url !== thumbUrl)
      .slice(0, MAX_STAGE_PHOTOS);
  }, [photosState, galleryEntries, thumbEntry]);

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
    <MapPin className="h-4 w-4" aria-hidden="true" />
  );

  const headerBody = (
    <span className="min-w-0 flex-1">
      <span className="block break-words text-title font-medium text-primary">
        {stage.activityTitle}
      </span>
      {addresses.primary && (
        <span className="mt-0.5 flex items-start gap-1 text-meta text-secondary">
          <MapPin
            className="mt-0.5 h-3 w-3 shrink-0 text-muted"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1">
            <span className="block break-words">{addresses.primary}</span>
            {addresses.secondary && (
              <span
                data-stage-address-secondary="true"
                className="block break-words text-micro text-muted"
              >
                {addresses.secondary}
              </span>
            )}
          </span>
        </span>
      )}
      {ratingLine && ratingText && (
        <span
          data-stage-rating="true"
          aria-label={t("trips.stageRatingAria", { rating: ratingText })}
          className="mt-0.5 block text-micro tabular-nums text-secondary"
        >
          {ratingLine}
        </span>
      )}
      {preview.length > 0 && (
        <span className="stage-desc-wrap mt-1">
          <span className="line-clamp-2 min-h-0 overflow-hidden text-meta text-muted">
            {preview}
          </span>
        </span>
      )}
    </span>
  );

  const chevron = (
    <ChevronDown
      className="stage-chevron h-4 w-4 shrink-0 text-muted"
      aria-hidden="true"
    />
  );

  return (
    <li
      data-open={expanded ? "true" : "false"}
      className="stage-card flex gap-3"
    >
      {/* Rail sinistro: orario mono allineato + punto accent con alone + linea verticale */}
      <div className="flex shrink-0 gap-2" aria-hidden={false}>
        <div
          data-stage-time="true"
          className="w-12 shrink-0 pt-0.5 text-right tabular-nums"
        >
          {timeParts.start && (
            <span className="block text-data text-primary">{timeParts.start}</span>
          )}
          {timeParts.end && (
            <span className="block text-data text-muted">{timeParts.end}</span>
          )}
        </div>
        <div className="flex w-4 shrink-0 flex-col items-center">
          <span
            aria-hidden="true"
            className="mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-accent-soft"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          </span>
          {!isLast && (
            <span
              aria-hidden="true"
              data-stage-rail-line="true"
              className="my-1 w-0 flex-1 border-l border-subtle"
            />
          )}
        </div>
      </div>

      {/* Contenuto piatto a destra */}
      <div className="min-w-0 flex-1 pb-4">
        <div className={!isLast ? "border-b border-subtle pb-3" : undefined}>
          {thumbEntry ? (
            <div className="flex w-full items-start gap-3">
              <button
                type="button"
                onClick={() => setViewerIndex(0)}
                aria-label={t("trips.openStagePhotosAria", { title: stage.activityTitle })}
                className="tap-target flex h-16 w-20 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-card bg-elevated text-title text-secondary ring-1 ring-subtle transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-90"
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
                className="tap-target flex min-w-0 flex-1 items-start gap-2 rounded-control text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/45"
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
              className="tap-target flex w-full items-start gap-3 rounded-control text-left transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated/45"
            >
              <span
                data-stage-photo-fallback="true"
                className="flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-card bg-elevated text-title text-secondary ring-1 ring-subtle"
              >
                {fallbackTileContent}
              </span>
              {headerBody}
              {chevron}
            </button>
          )}

          <div
            className="stage-body-wrap"
            data-stage-body="true"
            inert={!expanded}
            aria-hidden={!expanded ? true : undefined}
          >
            <div className="stage-body-clip">
              <div className="stage-body mt-2">
                <div className="stage-body-inner flex flex-col gap-3 pt-3">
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

                  {hours.length > 0 && (
                    <div
                      data-stage-hours="true"
                      className="flex flex-col gap-1"
                    >
                      <p className="flex items-center gap-1.5 text-micro font-medium uppercase tracking-wider text-muted">
                        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t("trips.stageHoursTitle")}</span>
                      </p>
                      <ul className="flex flex-col gap-0.5">
                        {hours.map((line, index) => (
                          <li
                            key={`${index}-${line}`}
                            className="text-micro text-secondary"
                          >
                            {line}
                          </li>
                        ))}
                      </ul>
                    </div>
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
                            className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted/60"
                          />
                          <span className="min-w-0 break-words">{step}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {expandedGalleryEntries.length > 0 && (
                    <div
                      data-stage-gallery="true"
                      className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5"
                    >
                      {expandedGalleryEntries.map(({ entry, originalIndex, viewerIdx }) => (
                        <button
                          key={`${originalIndex}:${entry.url}`}
                          type="button"
                          onClick={() => setViewerIndex(viewerIdx)}
                          aria-label={t("trips.openStagePhotoIndexAria", {
                            title: stage.activityTitle,
                            index: viewerIdx + 1,
                          })}
                          className="tap-target h-[72px] w-[104px] shrink-0 cursor-pointer overflow-hidden rounded-card bg-elevated ring-1 ring-subtle transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-90"
                        >
                          <img
                            src={entry.url}
                            alt={t("trips.stagePhotoAlt", {
                              title: stage.activityTitle,
                              index: viewerIdx + 1,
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
                              <span className="shrink-0 text-micro font-medium text-accent-ink">
                                {t("trips.stageDocOpen")}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {link && (
                    <div className="flex items-center pt-1">
                      <a
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tap-target group/maps inline-flex items-center gap-1.5 text-meta font-medium text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-accent-ink"
                      >
                        <ExternalLink
                          className="h-3.5 w-3.5 text-muted transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover/maps:text-accent-ink"
                          aria-hidden="true"
                        />
                        {t("trips.openInMaps")}
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {transitNote && (
          <p data-stage-transit="true" className="pt-2 text-data text-muted">
            {transitNote}
          </p>
        )}
      </div>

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
