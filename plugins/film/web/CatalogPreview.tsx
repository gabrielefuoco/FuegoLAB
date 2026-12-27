import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import {
  postFilmPreview,
  type FilmExploreEntryDto,
  type FilmExploreFonte,
  type FilmExploreTipo,
  type FilmPreviewResponseDto,
} from "./api";

/** Numero massimo di poster mostrati nella griglia di anteprima di ogni catalogo. */
export const EXPLORE_PREVIEW_LIMIT = 12;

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
  entry: FilmExploreEntryDto | undefined,
  enabled: boolean,
  previewState: PreviewCacheState | undefined,
  onVisible: ((entry: FilmExploreEntryDto) => void) | undefined,
) {
  const entryRef = useRef(entry);
  entryRef.current = entry;

  useEffect(() => {
    if (!enabled || !entry || !onVisible || previewState !== undefined) {
      return;
    }

    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      onVisible(entry);
      return;
    }

    let triggered = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (triggered) return;
        if (entries.some((item) => item.isIntersecting)) {
          triggered = true;
          observer.disconnect();
          if (entryRef.current) onVisible(entryRef.current);
        }
      },
      { rootMargin: "120px 0px" },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, entry?.id, onVisible, previewState, ref]);
}
