import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Compass, Loader2 } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  CollectionView,
  ErrorBanner,
  IconButton,
  ListRow,
  QueryRetryState,
  type FilterGroup,
  type FilterValues,
} from "@/core/ui";
import { Switch } from "@/core/ui/shadcn/switch";
import {
  postFilmPreview,
  type FilmExploreDto,
  type FilmExploreEntryDto,
  type FilmExploreGroupKey,
  type FilmExploreTipo,
  type FilmPreviewResponseDto,
} from "./api";

export const EXPLORE_GROUP_ORDER: readonly FilmExploreGroupKey[] = [
  "suggerimenti",
  "watchlist",
  "creazioni",
  "tutti",
];

const EXPLORE_TYPES: readonly FilmExploreTipo[] = [
  "film",
  "serie",
  "anime",
  "bambini",
];

/** Numero massimo di poster mostrati nella striscia di anteprima di ogni voce. */
export const EXPLORE_PREVIEW_LIMIT = 8;

/** Limite di richieste `postFilmPreview` contemporanee per non sovraccaricare YACA. */
const EXPLORE_PREVIEW_CONCURRENCY = 3;

function groupTitle(key: FilmExploreGroupKey): string {
  switch (key) {
    case "suggerimenti":
      return t("film.exploreGroupSuggerimenti");
    case "watchlist":
      return t("film.exploreGroupWatchlist");
    case "creazioni":
      return t("film.exploreGroupCreazioni");
    case "tutti":
      return t("film.exploreGroupTutti");
  }
}

function typeLabel(tipo: FilmExploreTipo): string {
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
 * Converte la voce Esplora nel `type` esplicito richiesto da `POST /api/configurazione/anteprima`.
 * Le watchlist anime espongono `stremioType: "anime"`, ma la rotta anteprima accetta solo
 * `movie` o `series`.
 */
export function resolvePreviewType(entry: FilmExploreEntryDto): "movie" | "series" {
  if (entry.media === "series") return "series";
  if (entry.media === "movie") return "movie";
  if (entry.stremioType === "series") return "series";
  return "movie";
}

/**
 * Restituisce i cataloghi attivi unici nell'ordine effettivo (`ordine` crescente),
 * usato sia per disegnare la posizione `#N` sia per inviare a YACA la permutazione esatta.
 */
export function getOrderedActiveEntries(
  gruppi: FilmExploreDto["gruppi"],
): FilmExploreEntryDto[] {
  const byId = new Map<string, { entry: FilmExploreEntryDto; seq: number }>();
  let seq = 0;
  for (const key of EXPLORE_GROUP_ORDER) {
    for (const entry of gruppi[key] ?? []) {
      if (!entry.attivo) continue;
      if (!byId.has(entry.id)) {
        byId.set(entry.id, { entry, seq: seq++ });
      }
    }
  }
  return [...byId.values()]
    .sort((a, b) => {
      const ordA = a.entry.ordine ?? Number.MAX_SAFE_INTEGER;
      const ordB = b.entry.ordine ?? Number.MAX_SAFE_INTEGER;
      if (ordA !== ordB) return ordA - ordB;
      return a.seq - b.seq;
    })
    .map((item) => item.entry);
}

/**
 * Applica in modo immutabile l'ordine esplicito `attivi` a tutte le voci dei gruppi.
 * Gli ID non presenti in `attivi` tornano spenti con `ordine: null`.
 */
export function applyActiveOrderToGroups(
  gruppi: FilmExploreDto["gruppi"],
  attivi: readonly string[],
): FilmExploreDto["gruppi"] {
  const orderMap = new Map<string, number>();
  attivi.forEach((id, idx) => orderMap.set(id, idx));

  const next: FilmExploreDto["gruppi"] = {};
  for (const key of EXPLORE_GROUP_ORDER) {
    const entries = gruppi[key];
    if (!entries || entries.length === 0) continue;
    next[key] = entries.map((entry) => {
      const ord = orderMap.get(entry.id);
      const attivo = ord !== undefined;
      return {
        ...entry,
        attivo,
        ordine: attivo ? ord : null,
      };
    });
  }
  return next;
}

type PreviewCacheState =
  | { status: "loading" }
  | { status: "loaded"; data: FilmPreviewResponseDto }
  | { status: "error"; message: string };

interface QueuedPreview {
  entry: FilmExploreEntryDto;
  epoch: number;
}

function parseTypesFilter(raw: FilterValues[string]): FilmExploreTipo[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is FilmExploreTipo =>
    typeof v === "string" && (EXPLORE_TYPES as readonly string[]).includes(v),
  );
}

export interface ExploreSectionProps {
  instanceId: string;
  query: ReturnType<typeof useQuery<FilmExploreDto>>;
  displayedData: FilmExploreDto | null;
  resetKey: string;
  actionError: string | null;
  compileBannerNode?: ReactNode;
  onToggle: (entry: FilmExploreEntryDto, nextActive: boolean) => void;
  onMove: (catalogId: string, direction: "su" | "giu") => void;
  onRetry: () => void;
}

/**
 * Tab Esplora del pannello YACA (ticket 09):
 * - Tab per gruppo con conteggi (`CollectionView` + `UnderlineTabs`).
 * - Ricerca (nome / id) e bottone Filtri (`Solo attivi` / `Tipo`).
 * - Righe `ListRow` essenziali: nome + etichetta tipo + switch (+ riordino se attivo),
 *   senza chip `Origine:` né badge ridondanti.
 * - Anteprima poster aperta di default (lazy con `IntersectionObserver` + coda concorrente,
 *   fino a 8 poster, chiudibile e riapribile, cache per id).
 */
export function ExploreSection({
  instanceId,
  query,
  displayedData,
  resetKey,
  actionError,
  compileBannerNode,
  onToggle,
  onMove,
  onRetry,
}: ExploreSectionProps) {
  const [selectedGroup, setSelectedGroup] = useState<FilmExploreGroupKey | null>(null);
  const [search, setSearch] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const [selectedTypes, setSelectedTypes] = useState<FilmExploreTipo[]>([]);
  // Aperto di default: memorizziamo solo le voci chiuse manualmente dall'utente.
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [previews, setPreviews] = useState<Record<string, PreviewCacheState>>({});

  const mountedRef = useRef(true);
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

  // Al cambio profilo o refresh completo azzera cache, tab e coda di anteprima
  // così eventuali risposte in volo del profilo precedente vengono scartate.
  useEffect(() => {
    previewEpochRef.current += 1;
    previewQueueRef.current = [];
    previewPendingIdsRef.current.clear();
    previewInFlightRef.current = 0;
    previewsRef.current = {};
    setCollapsedIds({});
    setPreviews({});
    setSelectedGroup(null);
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

  const handleTogglePreview = useCallback(
    (entry: FilmExploreEntryDto) => {
      setCollapsedIds((prev) => {
        const currentlyCollapsed = Boolean(prev[entry.id]);
        if (currentlyCollapsed) {
          const cached = previewsRef.current[entry.id];
          if (!cached || cached.status === "error") {
            requestPreview(entry, { force: cached?.status === "error" });
          }
          return { ...prev, [entry.id]: false };
        }
        return { ...prev, [entry.id]: true };
      });
    },
    [requestPreview],
  );

  const firstNonEmptyGroup = useMemo<FilmExploreGroupKey>(() => {
    if (!displayedData) return "suggerimenti";
    for (const key of EXPLORE_GROUP_ORDER) {
      if ((displayedData.gruppi[key]?.length ?? 0) > 0) {
        return key;
      }
    }
    return "suggerimenti";
  }, [displayedData]);

  const activeGroup = selectedGroup ?? firstNonEmptyGroup;

  const tabs = useMemo(
    () =>
      EXPLORE_GROUP_ORDER.map((key) => ({
        id: key,
        label: groupTitle(key),
        count: displayedData?.gruppi[key]?.length ?? 0,
      })),
    [displayedData],
  );

  const filterGroups = useMemo<FilterGroup[]>(
    () => [
      {
        id: "status",
        label: t("film.exploreFilterStatusLabel"),
        kind: "chips",
        multiple: false,
        options: [{ value: "active", label: t("film.exploreFilterOnlyActive") }],
      },
      {
        id: "type",
        label: t("film.exploreFilterTypeLabel"),
        kind: "chips",
        multiple: true,
        options: EXPLORE_TYPES.map((tipo) => ({
          value: tipo,
          label: typeLabel(tipo),
        })),
      },
    ],
    [],
  );

  const filterValues = useMemo<FilterValues>(
    () => ({
      status: onlyActive ? "active" : undefined,
      type: selectedTypes,
    }),
    [onlyActive, selectedTypes],
  );

  const activeFilterCount = (onlyActive ? 1 : 0) + selectedTypes.length;
  const hasSearchOrFilters = search.trim().length > 0 || activeFilterCount > 0;

  const handleApplyFilters = (next: FilterValues) => {
    setOnlyActive(next.status === "active");
    setSelectedTypes(parseTypesFilter(next.type));
  };

  const handleResetFilters = () => {
    setOnlyActive(false);
    setSelectedTypes([]);
  };

  const groupEntries = useMemo(
    () => displayedData?.gruppi[activeGroup] ?? [],
    [displayedData, activeGroup],
  );

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupEntries.filter((entry) => {
      if (onlyActive && !entry.attivo) return false;
      if (selectedTypes.length > 0 && !selectedTypes.includes(entry.tipo)) return false;
      if (q.length > 0) {
        const matchesName = entry.nome.toLowerCase().includes(q);
        const matchesId = entry.id.toLowerCase().includes(q);
        if (!matchesName && !matchesId) return false;
      }
      return true;
    });
  }, [groupEntries, onlyActive, selectedTypes, search]);

  if (query.isLoading && !displayedData) {
    return (
      <p className="py-2 text-meta text-secondary">
        {t("film.exploreLoading")}
      </p>
    );
  }

  if (query.isError && !displayedData) {
    return (
      <QueryRetryState
        message={
          query.error instanceof Error
            ? query.error.message
            : t("film.exploreError")
        }
        onRetry={onRetry}
      />
    );
  }

  if (!displayedData) return null;

  const totalCatalogs = EXPLORE_GROUP_ORDER.reduce(
    (sum, key) => sum + (displayedData.gruppi[key]?.length ?? 0),
    0,
  );

  if (totalCatalogs === 0) {
    return (
      <div className="space-y-4">
        {actionError ? <ErrorBanner message={actionError} /> : null}
        {compileBannerNode}
        <div
          data-testid="film-explore-empty"
          className="border-t border-subtle py-4"
        >
          <div className="flex items-start gap-3">
            <Compass
              className="mt-0.5 h-5 w-5 shrink-0 text-muted"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-body font-medium text-primary">
                {t("film.exploreEmptyTitle")}
              </p>
              <p className="text-meta text-secondary">
                {t("film.exploreEmptyBody")}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeOrdered = getOrderedActiveEntries(displayedData.gruppi);
  const activeIndexById = new Map<string, number>();
  activeOrdered.forEach((entry, idx) => activeIndexById.set(entry.id, idx));

  const emptyGroupState = (
    <div
      data-testid={hasSearchOrFilters ? "film-explore-filtered-empty" : "film-explore-group-empty"}
      className="px-4 py-8 text-center"
    >
      <p className="text-body font-medium text-primary">
        {hasSearchOrFilters
          ? t("film.exploreFilteredEmptyTitle")
          : t("film.exploreGroupEmptyTitle", { gruppo: groupTitle(activeGroup) })}
      </p>
      <p className="mt-1 text-meta text-secondary">
        {hasSearchOrFilters
          ? t("film.exploreFilteredEmptyBody")
          : t("film.exploreGroupEmptyBody")}
      </p>
      {hasSearchOrFilters ? (
        <button
          type="button"
          onClick={() => {
            setSearch("");
            handleResetFilters();
          }}
          className="tap-target mt-2 font-medium text-accent-ink hover:underline"
        >
          {t("film.exploreResetFilters")}
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="space-y-3">
      {actionError ? <ErrorBanner message={actionError} /> : null}
      {compileBannerNode}

      <CollectionView
        tabs={tabs}
        activeTab={activeGroup}
        onTabChange={(next) => setSelectedGroup(next as FilmExploreGroupKey)}
        tabsAriaLabel={t("film.exploreTabsAria")}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t("film.exploreSearchPlaceholder"),
          ariaLabel: t("film.exploreSearchAria"),
        }}
        filters={{
          activeCount: activeFilterCount,
          groups: filterGroups,
          values: filterValues,
          onApply: handleApplyFilters,
          onReset: handleResetFilters,
        }}
        isEmpty={filteredEntries.length === 0}
        empty={emptyGroupState}
      >
        <div
          data-explore-group={activeGroup}
          className="divide-y divide-subtle"
        >
          {filteredEntries.map((entry) => {
            const activeIndex = activeIndexById.get(entry.id);
            const isFirstActive = activeIndex === 0;
            const isLastActive =
              activeIndex !== undefined &&
              activeIndex === activeOrdered.length - 1;
            const isExpanded = !collapsedIds[entry.id];
            const previewState = previews[entry.id];

            return (
              <ExploreEntryItem
                key={entry.id}
                entry={entry}
                activeIndex={activeIndex}
                isFirstActive={isFirstActive}
                isLastActive={isLastActive}
                isExpanded={isExpanded}
                previewState={previewState}
                onVisible={requestPreview}
                onToggle={onToggle}
                onMove={onMove}
                onTogglePreview={handleTogglePreview}
                onRetryPreview={(item) => requestPreview(item, { force: true })}
              />
            );
          })}
        </div>
      </CollectionView>
    </div>
  );
}

interface ExploreEntryItemProps {
  entry: FilmExploreEntryDto;
  activeIndex: number | undefined;
  isFirstActive: boolean;
  isLastActive: boolean;
  isExpanded: boolean;
  previewState?: PreviewCacheState;
  onVisible: (entry: FilmExploreEntryDto) => void;
  onToggle: (entry: FilmExploreEntryDto, nextActive: boolean) => void;
  onMove: (catalogId: string, direction: "su" | "giu") => void;
  onTogglePreview: (entry: FilmExploreEntryDto) => void;
  onRetryPreview: (entry: FilmExploreEntryDto) => void;
}

function ExploreEntryItem({
  entry,
  activeIndex,
  isFirstActive,
  isLastActive,
  isExpanded,
  previewState,
  onVisible,
  onToggle,
  onMove,
  onTogglePreview,
  onRetryPreview,
}: ExploreEntryItemProps) {
  const articleRef = useRef<HTMLElement | null>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;

  // Lazy load dell'anteprima la prima volta che la voce entra nel viewport
  // (non riprova in automatico su "error": evita loop di richieste verso YACA).
  useEffect(() => {
    if (!isExpanded || previewState !== undefined) {
      return;
    }

    const node = articleRef.current;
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
  }, [entry.id, isExpanded, onVisible, previewState]);

  return (
    <article
      ref={articleRef}
      data-explore-id={entry.id}
      data-explore-active={entry.attivo ? "true" : "false"}
      data-explore-order={activeIndex !== undefined ? activeIndex : undefined}
      className="space-y-2 py-3 first:pt-1 last:pb-0"
    >
      <ListRow
        className="border-b-0 px-0 py-0"
        title={
          <span className="flex items-center gap-1.5">
            {activeIndex !== undefined ? (
              <span className="shrink-0 text-data tabular-nums text-muted">
                {t("film.exploreOrderLabel", { pos: activeIndex + 1 })}
              </span>
            ) : null}
            <span className="min-w-0 truncate">{entry.nome}</span>
          </span>
        }
        subtitle={
          <span className="text-micro text-muted">
            {typeLabel(entry.tipo)}
          </span>
        }
        trailing={
          <div className="flex shrink-0 items-center gap-1">
            {entry.attivo ? (
              <div className="flex items-center">
                <IconButton
                  variant="bare"
                  size="sm"
                  className="tap-target"
                  aria-label={t("film.exploreMoveUpLabel", { nome: entry.nome })}
                  disabled={isFirstActive}
                  onClick={() => onMove(entry.id, "su")}
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
                <IconButton
                  variant="bare"
                  size="sm"
                  className="tap-target"
                  aria-label={t("film.exploreMoveDownLabel", { nome: entry.nome })}
                  disabled={isLastActive}
                  onClick={() => onMove(entry.id, "giu")}
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </div>
            ) : null}

            <Switch
              checked={entry.attivo}
              aria-label={
                entry.attivo
                  ? t("film.exploreToggleOnLabel", { nome: entry.nome })
                  : t("film.exploreToggleOffLabel", { nome: entry.nome })
              }
              onCheckedChange={(checked) => onToggle(entry, checked)}
            />
          </div>
        }
      />

      {isExpanded ? (
        <ExplorePreviewBody
          state={previewState}
          onRetry={() => onRetryPreview(entry)}
        />
      ) : null}

      <div className="flex items-center">
        <Button
          variant="ghost"
          size="sm"
          className="tap-target -ml-2 h-auto min-h-8 px-2 py-1 text-micro text-muted hover:text-primary"
          aria-expanded={isExpanded}
          leadingIcon={
            isExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )
          }
          onClick={() => onTogglePreview(entry)}
        >
          {isExpanded
            ? t("film.explorePreviewHideButton")
            : t("film.explorePreviewShowButton")}
        </Button>
      </div>
    </article>
  );
}

function ExplorePreviewBody({
  state,
  onRetry,
}: {
  state?: PreviewCacheState;
  onRetry: () => void;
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
      </div>
    );
  }

  return (
    <div data-testid="film-explore-preview" className="space-y-1.5">
      <div className="scroll-slim flex gap-2 overflow-x-auto pb-1">
        {visibleCards.map((card) => (
          <div key={card.id} className="w-20 shrink-0 space-y-1">
            <div className="aspect-[2/3] w-20 overflow-hidden rounded-control border border-subtle bg-elevated">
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
              <p className="text-data text-muted tabular-nums">{card.anno}</p>
            ) : null}
          </div>
        ))}
      </div>
      <p className="text-data text-muted tabular-nums">
        {t("film.explorePreviewDiagnosis", {
          candidati: diagnosi.candidati,
          entrati: diagnosi.entrati,
        })}
      </p>
    </div>
  );
}
