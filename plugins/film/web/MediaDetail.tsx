import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Play } from "lucide-react";
import { useCurrentUserId } from "@/core/data";
import { t } from "@/core/i18n/strings.it";
import { parseYouTubeId, youtubeEmbedUrl } from "@/core/markdown/youtube";
import { ErrorBanner, QueryRetryState } from "@/core/ui";
import {
  FilmApiError,
  fetchFilmDetail,
  filmKeys,
  type FilmDetailDto,
  type FilmExploreEntryDto,
  type FilmPreviewCardDto,
} from "./api";

const DETAIL_STALE_TIME_MS = 5 * 60_000;

export interface MediaDetailSelection {
  id: string;
  medium: "movie" | "series";
  card?: FilmPreviewCardDto;
  entry?: FilmExploreEntryDto;
}

export interface MediaDetailProps {
  instanceId: string;
  selection: MediaDetailSelection;
  onBack: () => void;
}

function formatRating(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(1).replace(".", ",");
}

function formatRuntime(
  durata: string | number | null | undefined,
): string | null {
  if (typeof durata === "number") {
    return Number.isFinite(durata) && durata > 0
      ? `${Math.round(durata)} min`
      : null;
  }
  if (typeof durata === "string") {
    const trimmed = durata.trim();
    if (!trimmed) return null;
    const compactMatch = /^(\d+)\s*m$/i.exec(trimmed);
    if (compactMatch) return `${compactMatch[1]} min`;
    return trimmed;
  }
  return null;
}

function TrailerPlayer({ ytId, title }: { ytId: string; title: string }) {
  const safeId = parseYouTubeId(ytId);
  const [playing, setPlaying] = useState(false);
  const [thumbFallback, setThumbFallback] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setThumbFallback(false);
  }, [safeId]);

  if (!safeId) return null;

  const trailerTitle = t("film.detailTrailerTitle", { titolo: title });
  const encodedId = encodeURIComponent(safeId);
  const thumbUrl = thumbFallback
    ? `https://i.ytimg.com/vi/${encodedId}/mqdefault.jpg`
    : `https://i.ytimg.com/vi/${encodedId}/maxresdefault.jpg`;

  return (
    <div
      data-testid="film-detail-trailer"
      data-youtube-id={safeId}
      className="relative aspect-video w-full overflow-hidden rounded-card border border-subtle bg-elevated shadow-soft"
    >
      {playing ? (
        <iframe
          src={`${youtubeEmbedUrl(safeId, true)}&rel=0`}
          title={trailerTitle}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="absolute inset-0 h-full w-full border-0"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          aria-label={t("film.detailTrailerPlayAria", { titolo: title })}
          className="group absolute inset-0 flex h-full w-full cursor-pointer items-center justify-center bg-elevated"
        >
          <img
            src={thumbUrl}
            alt=""
            onError={() => {
              if (!thumbFallback) setThumbFallback(true);
            }}
            className="absolute inset-0 block h-full w-full object-cover opacity-90"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent to-black/45"
          />
          <span
            aria-hidden="true"
            className="relative z-[1] inline-flex h-11 w-11 items-center justify-center rounded-control bg-accent text-accent-on shadow-soft transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)] group-hover:scale-[1.04] motion-reduce:transition-none"
          >
            <Play className="ml-0.5 h-[18px] w-[18px] fill-current" strokeWidth={1.5} />
          </span>
        </button>
      )}
    </div>
  );
}

/**
 * Scheda editoriale in-panel di un film o serie (pattern R4 Libri / prototipo Opzione D).
 * Mostra subito i metadati della card cliccata durante il caricamento, poi completa con
 * `GET /api/film/scheda` (durata, voto, generi, trailer lazy, trama).
 */
export function MediaDetail({
  instanceId,
  selection,
  onBack,
}: MediaDetailProps) {
  const userId = useCurrentUserId();
  const keys = useMemo(() => filmKeys(userId, instanceId), [userId, instanceId]);
  const backButtonRef = useRef<HTMLButtonElement | null>(null);
  const [posterFailed, setPosterFailed] = useState(false);

  const detailQuery = useQuery<FilmDetailDto>({
    queryKey: [...keys.all, "detail", selection.id, selection.medium] as const,
    queryFn: () =>
      fetchFilmDetail(instanceId, {
        id: selection.id,
        medium: selection.medium,
      }),
    staleTime: DETAIL_STALE_TIME_MS,
    enabled: Boolean(selection.id),
  });

  const detail = detailQuery.data;
  const card = selection.card;
  const posterUrl = detail?.poster ?? card?.poster ?? null;

  useEffect(() => {
    backButtonRef.current?.focus({ preventScroll: true });
  }, [selection.id, selection.medium]);

  useEffect(() => {
    setPosterFailed(false);
  }, [posterUrl]);

  const title = detail?.titolo ?? card?.titolo ?? t("film.rowUntitled");
  const kindLabel =
    selection.medium === "series"
      ? t("film.detailKindSeries")
      : t("film.detailKindFilm");
  const year = detail?.anno?.trim() || card?.anno?.trim() || null;
  const runtime = formatRuntime(detail?.durata ?? card?.durata ?? null);
  const ratingText = formatRating(detail?.voto ?? card?.voto ?? null);
  const genres = detail?.generi?.filter((g) => g.trim().length > 0) ?? [];
  const plot = detail?.trama?.trim() || null;
  const trailerYtId = detail?.trailer?.ytId ?? null;
  const showItaBadge = Boolean(card?.badgeIta);
  const hasMeta = Boolean(year || runtime || ratingText);
  const glyph = title.trim().charAt(0).toUpperCase() || "?";

  const errorMessage = detailQuery.isError
    ? detailQuery.error instanceof FilmApiError && detailQuery.error.status === 404
      ? t("film.detailNotFound")
      : detailQuery.error instanceof Error
        ? detailQuery.error.message
        : t("film.detailError")
    : null;

  const hasFallbackHero = Boolean(card);
  const handleRetry = () => {
    void detailQuery.refetch({ cancelRefetch: false });
  };

  return (
    <section
      data-testid="film-media-detail"
      aria-label={t("film.detailTitleAria")}
      className="space-y-4"
    >
      <div className="flex min-h-9 items-center justify-between gap-3">
        <button
          ref={backButtonRef}
          type="button"
          data-testid="film-detail-back"
          onClick={onBack}
          className="tap-target -ml-1 inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-control px-2 py-1 text-meta font-medium text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated hover:text-primary motion-reduce:transition-none"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span>{t("film.detailBack")}</span>
        </button>
        <span className="text-data uppercase tracking-[0.04em] text-muted">
          {kindLabel}
        </span>
      </div>

      {detailQuery.isError && !detail && !hasFallbackHero ? (
        <QueryRetryState message={errorMessage ?? t("film.detailError")} onRetry={handleRetry} />
      ) : (
        <>
          <div className="flex items-start gap-4">
            <div className="relative aspect-[2/3] w-[118px] shrink-0 overflow-hidden rounded-card border border-subtle bg-elevated shadow-lift">
              {posterUrl && !posterFailed ? (
                <img
                  src={posterUrl}
                  alt={title}
                  onError={() => setPosterFailed(true)}
                  className="absolute inset-0 block h-full w-full object-cover"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="flex h-full w-full items-end bg-gradient-to-br from-accent-soft to-elevated p-2.5"
                >
                  <span className="font-serif text-[34px] font-semibold leading-none text-muted">
                    {glyph}
                  </span>
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <h2 className="text-balance text-subtitle text-primary">
                {title}
              </h2>

              {hasMeta ? (
                <p
                  data-testid="film-detail-meta"
                  className="break-words text-data text-muted tabular-nums"
                >
                  {year ? <span>{year}</span> : null}
                  {year && (runtime || ratingText) ? <span aria-hidden="true"> · </span> : null}
                  {runtime ? <span>{runtime}</span> : null}
                  {runtime && ratingText ? <span aria-hidden="true"> · </span> : null}
                  {ratingText ? (
                    <span className="font-medium text-primary">
                      ★ {ratingText}
                    </span>
                  ) : null}
                </p>
              ) : null}

              {genres.length > 0 ? (
                <p
                  data-testid="film-detail-genres"
                  className="text-meta text-secondary"
                >
                  {genres.join(" · ")}
                </p>
              ) : null}

              {showItaBadge ? (
                <span
                  data-testid="film-detail-ita"
                  className="inline-flex items-center rounded-control bg-elevated px-2 py-0.5 text-data text-secondary"
                >
                  {t("film.detailBadgeIta")}
                </span>
              ) : null}

              {detailQuery.isLoading && !detail ? (
                <p
                  role="status"
                  data-testid="film-detail-loading"
                  className="inline-flex items-center gap-1.5 pt-1 text-micro text-muted"
                >
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin"
                    aria-hidden="true"
                  />
                  <span>{t("film.detailLoading")}</span>
                </p>
              ) : null}
            </div>
          </div>

          {errorMessage && !detail ? (
            <div className="space-y-2 border-t border-subtle pt-3">
              <ErrorBanner message={errorMessage} />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRetry}
                  className="tap-target inline-flex min-h-[44px] cursor-pointer items-center rounded-control bg-accent-soft px-3 text-meta font-medium text-accent-ink transition-colors hover:opacity-90"
                >
                  {t("common.retry")}
                </button>
                <button
                  type="button"
                  onClick={onBack}
                  className="tap-target inline-flex min-h-[44px] cursor-pointer items-center rounded-control bg-elevated px-3 text-meta font-medium text-secondary transition-colors hover:text-primary"
                >
                  {t("film.detailBack")}
                </button>
              </div>
            </div>
          ) : null}

          {trailerYtId && parseYouTubeId(trailerYtId) ? (
            <div
              data-testid="film-detail-trailer-section"
              aria-label={t("film.detailTrailerLabel")}
              className="space-y-1.5 border-t border-subtle pt-3"
            >
              <p className="text-micro font-medium uppercase tracking-wider text-muted">
                {t("film.detailTrailerLabel")}
              </p>
              <TrailerPlayer ytId={trailerYtId} title={title} />
            </div>
          ) : null}

          {plot ? (
            <div
              data-testid="film-detail-plot-section"
              aria-label={t("film.detailPlotLabel")}
              className="space-y-1.5 border-t border-subtle pt-3"
            >
              <p className="text-micro font-medium uppercase tracking-wider text-muted">
                {t("film.detailPlotLabel")}
              </p>
              <p
                data-testid="film-detail-plot"
                className="max-w-[68ch] text-reading text-secondary"
              >
                {plot}
              </p>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
