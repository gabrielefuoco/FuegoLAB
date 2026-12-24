import { useEffect, useState, type ReactNode } from "react";
import type { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Compass, Loader2 } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, ErrorBanner, IconButton, QueryRetryState } from "@/core/ui";
import {
  postFilmPreview,
  type FilmExploreDto,
  type FilmExploreEntryDto,
  type FilmExploreFonte,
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

function fonteLabel(fonte: FilmExploreFonte): string {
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

function tipoTone(tipo: FilmExploreTipo): "accent" | "neutral" {
  if (tipo === "anime" || tipo === "bambini") return "accent";
  return "neutral";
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
 * Tab Esplora del pannello YACA: mostra esattamente i gruppi restituiti da YACA
 * (nessun filtro lato client per tipo profilo, gruppi vuoti omessi), con attivazione,
 * riordino e anteprima poster (<=20 titoli + diagnosi).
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
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [previews, setPreviews] = useState<Record<string, PreviewCacheState>>({});

  // Al cambio profilo o refresh completo azzera le anteprime aperte per non mostrare poster stantii.
  useEffect(() => {
    setExpandedIds({});
    setPreviews({});
  }, [resetKey]);

  const loadPreview = async (entry: FilmExploreEntryDto) => {
    const previewType = resolvePreviewType(entry);
    setPreviews((prev) => ({
      ...prev,
      [entry.id]: { status: "loading" },
    }));
    try {
      const data = await postFilmPreview(instanceId, {
        id: entry.id,
        type: previewType,
      });
      setPreviews((prev) => ({
        ...prev,
        [entry.id]: { status: "loaded", data },
      }));
    } catch (err) {
      setPreviews((prev) => ({
        ...prev,
        [entry.id]: {
          status: "error",
          message:
            err instanceof Error ? err.message : t("film.explorePreviewError"),
        },
      }));
    }
  };

  const handleTogglePreview = (entry: FilmExploreEntryDto) => {
    const isOpen = Boolean(expandedIds[entry.id]);
    if (isOpen) {
      setExpandedIds((prev) => ({ ...prev, [entry.id]: false }));
      return;
    }
    setExpandedIds((prev) => ({ ...prev, [entry.id]: true }));
    const cached = previews[entry.id];
    if (!cached || cached.status === "error") {
      void loadPreview(entry);
    }
  };

  if (query.isLoading && !displayedData) {
    return (
      <div className="rounded-card bg-surface p-4 text-meta text-secondary shadow-soft ring-1 ring-subtle">
        {t("film.exploreLoading")}
      </div>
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

  const visibleGroups = EXPLORE_GROUP_ORDER.filter((key) => {
    const list = displayedData.gruppi[key];
    return Array.isArray(list) && list.length > 0;
  });

  const activeOrdered = getOrderedActiveEntries(displayedData.gruppi);
  const activeIndexById = new Map<string, number>();
  activeOrdered.forEach((entry, idx) => activeIndexById.set(entry.id, idx));

  return (
    <div className="space-y-4">
      {actionError ? <ErrorBanner message={actionError} /> : null}
      {compileBannerNode}

      {visibleGroups.length === 0 ? (
        <div
          data-testid="film-explore-empty"
          className="rounded-card bg-surface p-5 shadow-soft ring-1 ring-subtle"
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
      ) : (
        visibleGroups.map((groupKey) => {
          const entries = displayedData.gruppi[groupKey] ?? [];
          return (
            <section
              key={groupKey}
              data-explore-group={groupKey}
              aria-label={groupTitle(groupKey)}
              className="space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-meta font-medium text-primary">
                  {groupTitle(groupKey)}
                </h3>
                <span className="text-micro text-muted tabular-nums">
                  {entries.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {entries.map((entry) => {
                  const activeIndex = activeIndexById.get(entry.id);
                  const isFirstActive = activeIndex === 0;
                  const isLastActive =
                    activeIndex !== undefined &&
                    activeIndex === activeOrdered.length - 1;
                  const isExpanded = Boolean(expandedIds[entry.id]);
                  const previewState = previews[entry.id];

                  return (
                    <article
                      key={entry.id}
                      data-explore-id={entry.id}
                      data-explore-active={entry.attivo ? "true" : "false"}
                      data-explore-order={
                        activeIndex !== undefined ? activeIndex : undefined
                      }
                      className="space-y-2.5 rounded-card bg-surface p-3.5 shadow-soft ring-1 ring-subtle"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {activeIndex !== undefined ? (
                              <span className="text-micro font-medium tabular-nums text-muted">
                                {t("film.exploreOrderLabel", { pos: activeIndex + 1 })}
                              </span>
                            ) : null}
                            <h4 className="min-w-0 truncate text-body font-medium text-primary">
                              {entry.nome}
                            </h4>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <Chip size="sm" tone={tipoTone(entry.tipo)}>
                              {entry.tipo}
                            </Chip>
                            <Chip size="sm" tone="neutral">
                              {fonteLabel(entry.fonte)}
                            </Chip>
                            <Chip
                              size="sm"
                              tone={entry.attivo ? "accent" : "neutral"}
                            >
                              {entry.attivo
                                ? t("film.exploreActiveBadge")
                                : t("film.exploreInactiveBadge")}
                            </Chip>
                            {entry.fonte === "grafo" && entry.nomeFonte ? (
                              <span className="text-micro text-muted">
                                {t("film.exploreGraphSourceLabel", { fonte: entry.nomeFonte })}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={entry.attivo}
                            aria-label={
                              entry.attivo
                                ? t("film.exploreToggleOnLabel", { nome: entry.nome })
                                : t("film.exploreToggleOffLabel", { nome: entry.nome })
                            }
                            onClick={() => onToggle(entry, !entry.attivo)}
                            className={
                              entry.attivo
                                ? "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-badge bg-accent p-0.5 transition-colors"
                                : "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-badge bg-elevated p-0.5 ring-1 ring-subtle transition-colors"
                            }
                          >
                            <span
                              aria-hidden="true"
                              className={
                                entry.attivo
                                  ? "inline-block h-4 w-4 translate-x-4 rounded-badge bg-canvas shadow-soft transition-transform"
                                  : "inline-block h-4 w-4 translate-x-0 rounded-badge bg-secondary shadow-soft transition-transform"
                              }
                            />
                          </button>

                          {entry.attivo ? (
                            <div className="flex items-center gap-0.5">
                              <IconButton
                                variant="ghost"
                                size="sm"
                                aria-label={t("film.exploreMoveUpLabel", { nome: entry.nome })}
                                disabled={isFirstActive}
                                onClick={() => onMove(entry.id, "su")}
                              >
                                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                              </IconButton>
                              <IconButton
                                variant="ghost"
                                size="sm"
                                aria-label={t("film.exploreMoveDownLabel", { nome: entry.nome })}
                                disabled={isLastActive}
                                onClick={() => onMove(entry.id, "giu")}
                              >
                                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                              </IconButton>
                            </div>
                          ) : null}
                        </div>
                      </div>

                      <div>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-expanded={isExpanded}
                          leadingIcon={
                            isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            )
                          }
                          onClick={() => handleTogglePreview(entry)}
                        >
                          {isExpanded
                            ? t("film.explorePreviewHideButton")
                            : t("film.explorePreviewButton")}
                        </Button>
                      </div>

                      {isExpanded ? (
                        <ExplorePreviewBody
                          state={previewState}
                          onRetry={() => void loadPreview(entry)}
                        />
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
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
      <div className="flex items-center gap-2 rounded-control border border-subtle bg-elevated px-3 py-2 text-micro text-secondary">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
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
  const tagliatiEntries = Object.entries(diagnosi.tagliati).filter(
    ([, count]) => count > 0,
  );

  if (cards.length === 0) {
    return (
      <div
        data-testid="film-explore-preview-empty"
        className="space-y-1.5 rounded-control border border-subtle bg-elevated px-3 py-2.5 text-micro text-secondary"
      >
        <p className="font-medium text-primary">
          {t("film.explorePreviewEmpty")}
        </p>
        <p className="tabular-nums">
          {t("film.explorePreviewDiagnosis", {
            candidati: diagnosi.candidati,
            entrati: diagnosi.entrati,
          })}
        </p>
        {tagliatiEntries.length > 0 ? (
          <p className="tabular-nums">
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
    <div data-testid="film-explore-preview" className="space-y-2">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {cards.map((card) => (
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
              <p className="text-micro text-muted tabular-nums">{card.anno}</p>
            ) : null}
          </div>
        ))}
      </div>
      <p className="text-micro text-muted tabular-nums">
        {t("film.explorePreviewDiagnosis", {
          candidati: diagnosi.candidati,
          entrati: diagnosi.entrati,
        })}
      </p>
    </div>
  );
}
