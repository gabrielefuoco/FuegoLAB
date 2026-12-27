import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, ErrorBanner } from "@/core/ui";
import {
  postFilmPreview,
  type FilmExploreEntryDto,
  type FilmExploreFonte,
  type FilmExploreTipo,
  type FilmPreviewCardDto,
  type FilmPreviewResponseDto,
} from "./api";

/** Numero massimo di poster mostrati nella striscia di anteprima di ogni catalogo. */
export const EXPLORE_PREVIEW_LIMIT = 8;

/** Limite di richieste `postFilmPreview` contemporanee per non sovraccaricare YACA. */
const EXPLORE_PREVIEW_CONCURRENCY = 3;

export function exploreTypeLabel(tipo: FilmExploreTipo): string {
  switch (tipo) {
    case "film":
      return t("film.exploreTypeFilm");
    case "serie":
      return t("film.exploreTypeSerie");
    case "anime":
      return t("film.exploreTypeAnime");
    case "bambini":
      return t("film.exploreTypeBambini");
  }
}

export function exploreFonteLabel(fonte: FilmExploreFonte): string {
  switch (fonte) {
    case "grafo":
      return t("film.exploreFonteGrafo");
    case "watchlist":
      return t("film.exploreFonteWatchlist");
    case "creazione":
      return t("film.exploreFonteCreazione");
    case "preset":
      return t("film.exploreFontePreset");
  }
}

function tagliatiLabel(key: string): string {
  switch (key) {
    case "ita":
      return t("film.tagliatiIta");
    case "kids":
      return t("film.tagliatiKids");
    case "genere":
      return t("film.tagliatiGenere");
    case "gia_visto":
      return t("film.tagliatiGiaVisto");
    case "qualita":
      return t("film.tagliatiQualita");
    case "collezioni":
      return t("film.tagliatiCollezioni");
    default:
      return key;
  }
}

/**
 * Converte la voce catalogo nel `type` esplicito richiesto da `POST /api/configurazione/anteprima`.
 * Le watchlist anime espongono `stremioType: "anime"`, ma la rotta anteprima accetta solo
 * `movie` o `series`.
 */
export function resolvePreviewType(entry: FilmExploreEntryDto): "movie" | "series" {
  if (entry.media === "series") return "series";
  if (entry.media === "movie") return "movie";
  if (entry.stremioType === "series") return "series";
  return "movie";
}

export type PreviewCacheState =
  | { status: "loading" }
  | { status: "loaded"; data: FilmPreviewResponseDto }
  | { status: "error"; message: string };

interface QueuedPreview {
  entry: FilmExploreEntryDto;
  epoch: number;
}

/**
 * Coda condivisa per le anteprime poster lazy (concorrenza limitata e cache per id).
 * Mantiene la cache al cambio tab/ricerca e la azzera quando cambia `resetKey` (profilo).
 */
export function useCatalogPreviewQueue(instanceId: string, resetKey: string) {
  const [previews, setPreviews] = useState<Record<string, PreviewCacheState>>({});

  const mountedRef = useRef(true);
  const prevResetKeyRef = useRef(resetKey);
  const previewsRef = useRef<Record<string, PreviewCacheState>>({});
  const previewEpochRef = useRef(0);
  const previewQueueRef = useRef<QueuedPreview[]>([]);
  const previewInFlightRef = useRef(0);
  const previewPendingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Al cambio profilo azzera cache e coda così risposte tardive del profilo precedente vengono scartate.
  // Controlla `prevResetKeyRef` per non invalidare le richieste appena accodate dai figli al primo mount
  // (React esegue gli effect dei figli prima di quelli del genitore).
  useEffect(() => {
    if (prevResetKeyRef.current === resetKey) return;
    prevResetKeyRef.current = resetKey;
    previewEpochRef.current += 1;
    previewQueueRef.current = [];
    previewPendingIdsRef.current.clear();
    previewInFlightRef.current = 0;
    previewsRef.current = {};
    setPreviews({});
  }, [resetKey]);

  const setPreviewState = useCallback((id: string, next: PreviewCacheState) => {
    previewsRef.current = { ...previewsRef.current, [id]: next };
    setPreviews((prev) => ({ ...prev, [id]: next }));
  }, []);

  const pumpPreviewQueue = useCallback(() => {
    while (
      mountedRef.current &&
      previewInFlightRef.current < EXPLORE_PREVIEW_CONCURRENCY &&
      previewQueueRef.current.length > 0
    ) {
      const task = previewQueueRef.current.shift()!;
      if (task.epoch !== previewEpochRef.current) {
        previewPendingIdsRef.current.delete(task.entry.id);
        continue;
      }

      previewInFlightRef.current += 1;
      const previewType = resolvePreviewType(task.entry);
      const { id } = task.entry;
      const { epoch } = task;

      void postFilmPreview(instanceId, { id, type: previewType })
        .then((data) => {
          if (!mountedRef.current || epoch !== previewEpochRef.current) return;
          setPreviewState(id, { status: "loaded", data });
        })
        .catch((err) => {
          if (!mountedRef.current || epoch !== previewEpochRef.current) return;
          setPreviewState(id, {
            status: "error",
            message:
              err instanceof Error ? err.message : t("film.explorePreviewError"),
          });
        })
        .finally(() => {
          if (epoch !== previewEpochRef.current) return;
          previewInFlightRef.current = Math.max(0, previewInFlightRef.current - 1);
          previewPendingIdsRef.current.delete(id);
          pumpPreviewQueue();
        });
    }
  }, [instanceId, setPreviewState]);

  const requestPreview = useCallback(
    (entry: FilmExploreEntryDto, options?: { force?: boolean }) => {
      const existing = previewsRef.current[entry.id];
      if (!options?.force && (existing?.status === "loaded" || existing?.status === "loading")) {
        return;
      }
      if (previewPendingIdsRef.current.has(entry.id)) {
        return;
      }
      previewPendingIdsRef.current.add(entry.id);
      setPreviewState(entry.id, { status: "loading" });
      previewQueueRef.current.push({
        entry,
        epoch: previewEpochRef.current,
      });
      pumpPreviewQueue();
    },
    [pumpPreviewQueue, setPreviewState],
  );

  const getCachedPreview = useCallback(
    (id: string): PreviewCacheState | undefined => previewsRef.current[id],
    [],
  );

  return { previews, requestPreview, getCachedPreview };
}

/**
 * Attiva il caricamento lazy dell'anteprima la prima volta che il nodo entra nel viewport.
 * Non riprova automaticamente in caso di errore per evitare loop di richieste verso YACA.
 */
export function useLazyPreviewObserver(
  ref: React.RefObject<HTMLElement | null>,
  entry: FilmExploreEntryDto,
  isExpanded: boolean,
  previewState: PreviewCacheState | undefined,
  onVisible: (entry: FilmExploreEntryDto) => void,
) {
  const entryRef = useRef(entry);
  entryRef.current = entry;

  useEffect(() => {
    if (!isExpanded || previewState !== undefined) {
      return;
    }

    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      onVisible(entryRef.current);
      return;
    }

    let triggered = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (triggered) return;
        if (entries.some((item) => item.isIntersecting)) {
          triggered = true;
          observer.disconnect();
          onVisible(entryRef.current);
        }
      },
      { rootMargin: "120px 0px" },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [entry.id, isExpanded, onVisible, previewState, ref]);
}

export function CatalogPreviewStrip({
  state,
  onRetry,
  onOpenDetail,
  showYear = true,
  posterWidthClass = "w-20",
  showDiagnosis = true,
}: {
  state?: PreviewCacheState;
  onRetry: () => void;
  onOpenDetail?: (card: FilmPreviewCardDto, trigger: HTMLElement | null) => void;
  showYear?: boolean;
  posterWidthClass?: string;
  showDiagnosis?: boolean;
}) {
  if (!state || state.status === "loading") {
    return (
      <div className="flex items-center gap-2 py-1 text-micro text-secondary">
        <Loader2
          className="h-3.5 w-3.5 shrink-0 animate-spin text-accent"
          aria-hidden="true"
        />
        <span>{t("film.explorePreviewLoading")}</span>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="space-y-2">
        <ErrorBanner message={state.message} />
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t("film.retryButton")}
        </Button>
      </div>
    );
  }

  const { cards, diagnosi } = state.data;
  const visibleCards = cards.slice(0, EXPLORE_PREVIEW_LIMIT);
  const tagliatiEntries = Object.entries(diagnosi.tagliati).filter(
    ([, count]) => count > 0,
  );

  if (visibleCards.length === 0) {
    return (
      <div
        data-testid="film-explore-preview-empty"
        className="space-y-1 border-l-2 border-subtle py-1 pl-3 text-micro text-secondary"
      >
        <p className="font-medium text-primary">
          {t("film.explorePreviewEmpty")}
        </p>
        {showDiagnosis ? (
          <>
            <p className="text-data tabular-nums">
              {t("film.explorePreviewDiagnosis", {
                candidati: diagnosi.candidati,
                entrati: diagnosi.entrati,
              })}
            </p>
            {tagliatiEntries.length > 0 ? (
              <p className="text-data tabular-nums">
                {t("film.explorePreviewFilteredOut")}:{" "}
                {tagliatiEntries
                  .map(([key, count]) => `${tagliatiLabel(key)}: ${count}`)
                  .join(" · ")}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div data-testid="film-explore-preview" className="space-y-1.5">
      <div className="scroll-slim flex gap-2.5 overflow-x-auto pb-1">
        {visibleCards.map((card) => {
          const cardTitle = card.titolo ?? t("film.rowUntitled");
          const canOpen = Boolean(onOpenDetail && card.id?.trim());
          const inner = (
            <>
              <div
                className={`aspect-[2/3] ${posterWidthClass} overflow-hidden rounded-control border border-subtle bg-elevated`}
              >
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
              {showYear && card.anno ? (
                <p className="text-data text-muted tabular-nums">{card.anno}</p>
              ) : null}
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
                className={`${posterWidthClass} shrink-0 cursor-pointer space-y-1 text-left transition-opacity duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:opacity-85 active:opacity-75 motion-reduce:transition-none`}
              >
                {inner}
              </button>
            );
          }

          return (
            <div key={card.id} className={`${posterWidthClass} shrink-0 space-y-1`}>
              {inner}
            </div>
          );
        })}
      </div>
      {showDiagnosis ? (
        <p className="text-data text-muted tabular-nums">
          {t("film.explorePreviewDiagnosis", {
            candidati: diagnosi.candidati,
            entrati: diagnosi.entrati,
          })}
        </p>
      ) : null}
    </div>
  );
}
