import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Compass } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  CollectionView,
  ErrorBanner,
  ListRow,
  QueryRetryState,
  type FilterGroup,
  type FilterValues,
} from "@/core/ui";
import { Switch } from "@/core/ui/shadcn/switch";
import type {
  FilmExploreDto,
  FilmExploreEntryDto,
  FilmExploreGroupKey,
  FilmExploreTipo,
  FilmHydratedRowDto,
  FilmPreviewCardDto,
} from "./api";
import {
  CatalogPreviewStrip,
  exploreTypeLabel,
  useCatalogPreviewQueue,
  useLazyPreviewObserver,
  type PreviewCacheState,
} from "./CatalogPreview";
import {
  EXPLORE_GROUP_ORDER,
  buildInactiveExploreGroups,
} from "./homeCatalogs";

export { EXPLORE_GROUP_ORDER } from "./homeCatalogs";
export { EXPLORE_PREVIEW_LIMIT, resolvePreviewType } from "./CatalogPreview";

const EXPLORE_TYPES: readonly FilmExploreTipo[] = [
  "film",
  "serie",
  "anime",
  "bambini",
];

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
  rows?: readonly FilmHydratedRowDto[];
  resetKey: string;
  actionError: string | null;
  compileBannerNode?: ReactNode;
  onActivate: (entry: FilmExploreEntryDto) => void;
  onRetry: () => void;
  onOpenDetail?: (
    card: FilmPreviewCardDto,
    context: { entry?: FilmExploreEntryDto; trigger?: HTMLElement | null },
  ) => void;
}

/**
 * Tab Esplora del pannello YACA (v9):
 * - Mostra SOLO i cataloghi non attivi (`attivo === false`), esclusi fissi e nascoste.
 * - Tab per gruppo con conteggi dei soli non attivi (`CollectionView` + `UnderlineTabs`).
 * - Ricerca (nome / id / descrizione) e filtro per `Tipo` (niente «Solo attivi»).
 * - Solo switch di attivazione (niente switch-off né riordino né posizioni `#N`:
 *   attivando una voce questa scompare da Esplora ed entra in coda in Home).
 */
export function ExploreSection({
  instanceId,
  query,
  displayedData,
  rows = [],
  resetKey,
  actionError,
  compileBannerNode,
  onActivate,
  onRetry,
  onOpenDetail,
}: ExploreSectionProps) {
  const [selectedGroup, setSelectedGroup] = useState<FilmExploreGroupKey | null>(null);
  const [search, setSearch] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<FilmExploreTipo[]>([]);
  // Aperto di default: memorizziamo solo le voci chiuse manualmente dall'utente.
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

  const { previews, requestPreview, getCachedPreview } = useCatalogPreviewQueue(
    instanceId,
    resetKey,
  );

  useEffect(() => {
    setCollapsedIds({});
    setSelectedGroup(null);
  }, [resetKey]);

  const handleTogglePreview = useCallback(
    (entry: FilmExploreEntryDto) => {
      setCollapsedIds((prev) => {
        const currentlyCollapsed = Boolean(prev[entry.id]);
        if (currentlyCollapsed) {
          const cached = getCachedPreview(entry.id);
          if (!cached || cached.status === "error") {
            requestPreview(entry, { force: cached?.status === "error" });
          }
          return { ...prev, [entry.id]: false };
        }
        return { ...prev, [entry.id]: true };
      });
    },
    [getCachedPreview, requestPreview],
  );

  const inactiveGroups = useMemo(
    () => (displayedData ? buildInactiveExploreGroups(displayedData, rows) : {}),
    [displayedData, rows],
  );

  const firstNonEmptyGroup = useMemo<FilmExploreGroupKey>(() => {
    for (const key of EXPLORE_GROUP_ORDER) {
      if ((inactiveGroups[key]?.length ?? 0) > 0) {
        return key;
      }
    }
    return "suggerimenti";
  }, [inactiveGroups]);

  const activeGroup = selectedGroup ?? firstNonEmptyGroup;

  const tabs = useMemo(
    () =>
      EXPLORE_GROUP_ORDER.map((key) => ({
        id: key,
        label: groupTitle(key),
        count: inactiveGroups[key]?.length ?? 0,
      })),
    [inactiveGroups],
  );

  const filterGroups = useMemo<FilterGroup[]>(
    () => [
      {
        id: "type",
        label: t("film.exploreFilterTypeLabel"),
        kind: "chips",
        multiple: true,
        options: EXPLORE_TYPES.map((tipo) => ({
          value: tipo,
          label: exploreTypeLabel(tipo),
        })),
      },
    ],
    [],
  );

  const filterValues = useMemo<FilterValues>(
    () => ({
      type: selectedTypes,
    }),
    [selectedTypes],
  );

  const activeFilterCount = selectedTypes.length;
  const hasSearchOrFilters = search.trim().length > 0 || activeFilterCount > 0;

  const handleApplyFilters = (next: FilterValues) => {
    setSelectedTypes(parseTypesFilter(next.type));
  };

  const handleResetFilters = () => {
    setSelectedTypes([]);
  };

  const groupEntries = useMemo(
    () => inactiveGroups[activeGroup] ?? [],
    [inactiveGroups, activeGroup],
  );

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupEntries.filter((entry) => {
      if (selectedTypes.length > 0 && !selectedTypes.includes(entry.tipo)) return false;
      if (q.length > 0) {
        const matchesName = entry.nome.toLowerCase().includes(q);
        const matchesId = entry.id.toLowerCase().includes(q);
        const matchesDesc = entry.descrizione?.toLowerCase().includes(q) ?? false;
        if (!matchesName && !matchesId && !matchesDesc) return false;
      }
      return true;
    });
  }, [groupEntries, selectedTypes, search]);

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
  const totalInactive = EXPLORE_GROUP_ORDER.reduce(
    (sum, key) => sum + (inactiveGroups[key]?.length ?? 0),
    0,
  );

  if (totalInactive === 0) {
    const allActive = totalCatalogs > 0;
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
                {allActive
                  ? t("film.exploreAllActiveEmptyTitle")
                  : t("film.exploreEmptyTitle")}
              </p>
              <p className="text-meta text-secondary">
                {allActive
                  ? t("film.exploreAllActiveEmptyBody")
                  : t("film.exploreEmptyBody")}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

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
            const isExpanded = !collapsedIds[entry.id];
            const previewState = previews[entry.id];

            return (
              <ExploreEntryItem
                key={entry.id}
                entry={entry}
                isExpanded={isExpanded}
                previewState={previewState}
                onVisible={requestPreview}
                onActivate={onActivate}
                onTogglePreview={handleTogglePreview}
                onRetryPreview={(item) => requestPreview(item, { force: true })}
                onOpenDetail={onOpenDetail}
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
  isExpanded: boolean;
  previewState?: PreviewCacheState;
  onVisible: (entry: FilmExploreEntryDto) => void;
  onActivate: (entry: FilmExploreEntryDto) => void;
  onTogglePreview: (entry: FilmExploreEntryDto) => void;
  onRetryPreview: (entry: FilmExploreEntryDto) => void;
  onOpenDetail?: (
    card: FilmPreviewCardDto,
    context: { entry?: FilmExploreEntryDto; trigger?: HTMLElement | null },
  ) => void;
}

function ExploreEntryItem({
  entry,
  isExpanded,
  previewState,
  onVisible,
  onActivate,
  onTogglePreview,
  onRetryPreview,
  onOpenDetail,
}: ExploreEntryItemProps) {
  const articleRef = useRef<HTMLElement | null>(null);
  useLazyPreviewObserver(articleRef, entry, isExpanded, previewState, onVisible);

  return (
    <article
      ref={articleRef}
      data-explore-id={entry.id}
      data-explore-active="false"
      className="space-y-2 py-3 first:pt-1 last:pb-0"
    >
      <ListRow
        className="border-b-0 px-0 py-0"
        title={
          <span className="min-w-0 truncate">{entry.nome}</span>
        }
        subtitle={
          <span className="block space-y-0.5">
            <span className="block text-micro text-muted">
              {exploreTypeLabel(entry.tipo)}
            </span>
            {entry.descrizione ? (
              <span className="line-clamp-2 block text-micro text-secondary">
                {entry.descrizione}
              </span>
            ) : null}
          </span>
        }
        trailing={
          <Switch
            checked={false}
            aria-label={t("film.exploreToggleOffLabel", { nome: entry.nome })}
            onCheckedChange={(checked) => {
              if (checked) onActivate(entry);
            }}
          />
        }
      />

      {isExpanded ? (
        <CatalogPreviewStrip
          state={previewState}
          onRetry={() => onRetryPreview(entry)}
          onOpenDetail={
            onOpenDetail
              ? (card, trigger) => onOpenDetail(card, { entry, trigger })
              : undefined
          }
        />
      ) : null}

      <div className="flex items-center">
        <Button
          variant="ghost"
          size="sm"
          className="tap-target -ml-2 h-auto min-h-[44px] px-2 py-1 text-micro text-muted hover:text-primary"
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
