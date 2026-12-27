import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { useQuery } from "@tanstack/react-query";
import { Compass } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  CollectionView,
  ErrorBanner,
  QueryRetryState,
  cn,
  type FilterGroup,
  type FilterValues,
} from "@/core/ui";
import type {
  FilmExploreDto,
  FilmExploreEntryDto,
  FilmExploreGroupKey,
  FilmExploreTipo,
  FilmHydratedRowDto,
  FilmPreviewCardDto,
} from "./api";
import { exploreTypeLabel, useCatalogPreviewQueue } from "./CatalogPreview";
import { FilmCatalogCard } from "./FilmCatalogCard";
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

/** Ordine canonico delle 19 categorie Esplora di YACA (`ExplorePanel.tsx`). */
export const ESPLORA_CATEGORIES = [
  "🔥 Top & Trend",
  "🎄 Natale & Halloween",
  "🎬 Cinema d'Autore & Registi",
  "🕰️ Classici Eterni",
  "📚 Tratti da Libri",
  "🌍 Cinema dal Mondo",
  "👨‍👩‍👧‍👦 Bambini & Famiglia",
  "🐉 Fantascienza & Fantasy",
  "👻 Brivido & Paura",
  "🌏 K-Drama, Dizi & Asia",
  "🕵️ Crimine, Mistero & Thriller",
  "🍿 Serata Leggera & Risate",
  "💕 Romantico",
  "🏳️‍🌈 LGBTQ+",
  "🙏 Fede & Spiritualità",
  "💥 Adrenalina & Avventura",
  "🌍 Documentari & Storie Vere",
  "🔥 Altri Cataloghi",
  "📺 Network & Piattaforme",
] as const;

const ANIME_CATEGORY_LABEL = "🏮 Solo Anime";
const TOP_TREND_LABEL = "🔥 Top & Trend";

function cleanCategory(str?: string): string {
  if (!str) return "";
  return str
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

const CLEAN_ANIME_CATEGORY = cleanCategory(ANIME_CATEGORY_LABEL);
const CLEAN_TOP_TREND = cleanCategory(TOP_TREND_LABEL);
const CLEAN_CATEGORY_TO_CANONICAL = new Map<string, string>(
  ESPLORA_CATEGORIES.map((cat) => [cleanCategory(cat), cat]),
);

function resolveAnimePillId(media?: "movie" | "series" | null): "film_anime" | "serie_anime" {
  return media === "series" ? "serie_anime" : "film_anime";
}

function resolveEntryCategoryPillId(entry: FilmExploreEntryDto): string | null {
  const cleaned = cleanCategory(entry.categoria);
  if (entry.tipo === "anime" || cleaned === CLEAN_ANIME_CATEGORY) {
    return resolveAnimePillId(entry.media);
  }
  if (!cleaned) return null;
  return CLEAN_CATEGORY_TO_CANONICAL.get(cleaned) ?? null;
}

interface ExploreCategoryPill {
  id: string;
  label: string;
  count: number;
}

function buildCategoryPills(entries: readonly FilmExploreEntryDto[]): ExploreCategoryPill[] {
  const hasAnyCategorized = entries.some((entry) => Boolean(entry.categoria?.trim()));
  if (!hasAnyCategorized) return [];

  const counts = new Map<string, number>();
  let filmAnimeCount = 0;
  let serieAnimeCount = 0;

  for (const entry of entries) {
    const pillId = resolveEntryCategoryPillId(entry);
    if (!pillId) continue;
    if (pillId === "film_anime") {
      filmAnimeCount += 1;
    } else if (pillId === "serie_anime") {
      serieAnimeCount += 1;
    } else {
      counts.set(pillId, (counts.get(pillId) ?? 0) + 1);
    }
  }

  const ordered: ExploreCategoryPill[] = [];
  let animeInserted = false;

  const pushAnimePills = () => {
    if (filmAnimeCount > 0) {
      ordered.push({
        id: "film_anime",
        label: t("film.exploreAnimeFilm"),
        count: filmAnimeCount,
      });
    }
    if (serieAnimeCount > 0) {
      ordered.push({
        id: "serie_anime",
        label: t("film.exploreAnimeSerie"),
        count: serieAnimeCount,
      });
    }
  };

  for (const cat of ESPLORA_CATEGORIES) {
    const count = counts.get(cat) ?? 0;
    if (count > 0) {
      ordered.push({ id: cat, label: cat, count });
    }
    if (cleanCategory(cat) === CLEAN_TOP_TREND) {
      pushAnimePills();
      animeInserted = true;
    }
  }

  if (!animeInserted) {
    const animePills: ExploreCategoryPill[] = [];
    if (filmAnimeCount > 0) {
      animePills.push({
        id: "film_anime",
        label: t("film.exploreAnimeFilm"),
        count: filmAnimeCount,
      });
    }
    if (serieAnimeCount > 0) {
      animePills.push({
        id: "serie_anime",
        label: t("film.exploreAnimeSerie"),
        count: serieAnimeCount,
      });
    }
    ordered.unshift(...animePills);
  }

  return [
    { id: "all", label: t("film.explorePillAll"), count: entries.length },
    ...ordered,
  ];
}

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

type FadeState = "none" | "left" | "right" | "both";

function fadeMaskStyle(fade: FadeState): CSSProperties | undefined {
  switch (fade) {
    case "right":
      return {
        WebkitMaskImage: "linear-gradient(to right, #000 84%, transparent 100%)",
        maskImage: "linear-gradient(to right, #000 84%, transparent 100%)",
      };
    case "left":
      return {
        WebkitMaskImage: "linear-gradient(to left, #000 84%, transparent 100%)",
        maskImage: "linear-gradient(to left, #000 84%, transparent 100%)",
      };
    case "both":
      return {
        WebkitMaskImage:
          "linear-gradient(to right, transparent 0%, #000 10%, #000 90%, transparent 100%)",
        maskImage:
          "linear-gradient(to right, transparent 0%, #000 10%, #000 90%, transparent 100%)",
      };
    case "none":
      return undefined;
  }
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
 * Tab Esplora del pannello YACA (v12):
 * - Mostra SOLO i cataloghi non attivi (`attivo === false`), esclusi fissi e nascoste.
 * - Tab per gruppo con conteggi dei soli non attivi (`CollectionView` + `UnderlineTabs`).
 * - In `Tutti`, se presenti `categoria`, mostra la riga di pillole categorie (ordine YACA,
 *   split `Film anime` / `Serie anime`, conteggi) sotto ricerca/filtri.
 * - Card unificata `FilmCatalogCard` con griglia poster lazy (max 12) e bottone ghost `+ Attiva`.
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
  const [activePill, setActivePill] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<FilmExploreTipo[]>([]);
  const [pillFade, setPillFade] = useState<FadeState>("none");
  const pillRowRef = useRef<HTMLDivElement | null>(null);

  const { previews, requestPreview } = useCatalogPreviewQueue(
    instanceId,
    resetKey,
  );

  useEffect(() => {
    setSelectedGroup(null);
    setActivePill("all");
  }, [resetKey]);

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

  const groupEntries = useMemo(
    () => inactiveGroups[activeGroup] ?? [],
    [inactiveGroups, activeGroup],
  );

  const categoryPills = useMemo<ExploreCategoryPill[]>(
    () => (activeGroup === "tutti" ? buildCategoryPills(groupEntries) : []),
    [activeGroup, groupEntries],
  );

  const showCategoryPills = activeGroup === "tutti" && categoryPills.length > 0;
  const effectiveActivePill = useMemo(() => {
    if (!showCategoryPills || activePill === "all") return "all";
    return categoryPills.some((p) => p.id === activePill) ? activePill : "all";
  }, [activePill, categoryPills, showCategoryPills]);

  useEffect(() => {
    if (activePill !== "all" && effectiveActivePill === "all") {
      setActivePill("all");
    }
  }, [activePill, effectiveActivePill]);

  useEffect(() => {
    const el = pillRowRef.current;
    if (!el || !showCategoryPills) {
      setPillFade("none");
      return;
    }

    const updateFade = () => {
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 2) {
        setPillFade("none");
        return;
      }
      const left = el.scrollLeft > 4;
      const right = el.scrollLeft < maxScroll - 4;
      if (left && right) setPillFade("both");
      else if (right) setPillFade("right");
      else if (left) setPillFade("left");
      else setPillFade("none");
    };

    updateFade();
    el.addEventListener("scroll", updateFade, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateFade);
      resizeObserver.observe(el);
    }

    return () => {
      el.removeEventListener("scroll", updateFade);
      resizeObserver?.disconnect();
    };
  }, [showCategoryPills, categoryPills.length]);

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
  const hasSearchOrFilters =
    search.trim().length > 0 ||
    activeFilterCount > 0 ||
    (showCategoryPills && effectiveActivePill !== "all");

  const handleApplyFilters = (next: FilterValues) => {
    setSelectedTypes(parseTypesFilter(next.type));
  };

  const handleResetFilters = () => {
    setSelectedTypes([]);
    setActivePill("all");
  };

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupEntries.filter((entry) => {
      if (
        showCategoryPills &&
        effectiveActivePill !== "all" &&
        resolveEntryCategoryPillId(entry) !== effectiveActivePill
      ) {
        return false;
      }
      if (selectedTypes.length > 0 && !selectedTypes.includes(entry.tipo)) {
        return false;
      }
      if (q.length > 0) {
        const matchesName = entry.nome.toLowerCase().includes(q);
        const matchesId = entry.id.toLowerCase().includes(q);
        const matchesDesc = entry.descrizione?.toLowerCase().includes(q) ?? false;
        if (!matchesName && !matchesId && !matchesDesc) return false;
      }
      return true;
    });
  }, [groupEntries, showCategoryPills, effectiveActivePill, selectedTypes, search]);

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
      data-testid={
        hasSearchOrFilters ? "film-explore-filtered-empty" : "film-explore-group-empty"
      }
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
        onTabChange={(next) => {
          setSelectedGroup(next as FilmExploreGroupKey);
          setActivePill("all");
        }}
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
        isEmpty={false}
      >
        {showCategoryPills ? (
          <div
            ref={pillRowRef}
            role="group"
            aria-label={t("film.explorePillsAria")}
            data-testid="film-explore-category-pills"
            data-fade={pillFade === "none" ? undefined : pillFade}
            style={fadeMaskStyle(pillFade)}
            className="no-scrollbar mb-1 flex items-center gap-1.5 overflow-x-auto pb-1 pt-0.5"
          >
            {categoryPills.map((pill) => {
              const isSelected = effectiveActivePill === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  data-pill={pill.id}
                  aria-pressed={isSelected}
                  onClick={() => setActivePill(pill.id)}
                  className={cn(
                    "tap-target inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-control border px-3 text-meta font-medium transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
                    isSelected
                      ? "border-accent-border bg-accent-soft text-accent-ink"
                      : "border-transparent bg-elevated text-secondary hover:text-primary",
                  )}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono text-data tabular-nums opacity-70">
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {filteredEntries.length === 0 ? (
          emptyGroupState
        ) : (
          <div
            data-explore-group={activeGroup}
            className="divide-y divide-subtle"
          >
            {filteredEntries.map((entry) => (
              <FilmCatalogCard
                key={entry.id}
                id={entry.id}
                title={entry.nome}
                kind="catalog"
                variant="explore"
                exploreEntry={entry}
                previewState={previews[entry.id]}
                onVisible={requestPreview}
                onActivate={() => onActivate(entry)}
                onRetryPreview={() => requestPreview(entry, { force: true })}
                onOpenDetail={
                  onOpenDetail
                    ? (card, trigger) =>
                        onOpenDetail(card, { entry, trigger })
                    : undefined
                }
              />
            ))}
          </div>
        )}
      </CollectionView>
    </div>
  );
}
