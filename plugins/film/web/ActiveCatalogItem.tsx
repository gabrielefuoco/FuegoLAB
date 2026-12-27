import { useRef } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, MoreHorizontal } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, IconButton } from "@/core/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/core/ui/shadcn/dropdown-menu";
import { Switch } from "@/core/ui/shadcn/switch";
import type { FilmExploreEntryDto, FilmPreviewCardDto } from "./api";
import {
  CatalogPreviewStrip,
  exploreFonteLabel,
  exploreTypeLabel,
  useLazyPreviewObserver,
  type PreviewCacheState,
} from "./CatalogPreview";

export interface ActiveCatalogItemProps {
  entry: FilmExploreEntryDto;
  orderIndex: number;
  isFirst: boolean;
  isLast: boolean;
  isExpanded: boolean;
  previewState?: PreviewCacheState;
  onVisible: (entry: FilmExploreEntryDto) => void;
  onToggleOff: (entry: FilmExploreEntryDto) => void;
  onMove: (catalogId: string, direction: "su" | "giu") => void;
  onTogglePreview: (entry: FilmExploreEntryDto) => void;
  onRetryPreview: (entry: FilmExploreEntryDto) => void;
  onOpenDetail?: (
    card: FilmPreviewCardDto,
    entry: FilmExploreEntryDto,
    trigger: HTMLElement | null,
  ) => void;
}

/**
 * Voce della Home per i cataloghi attivi non-riga (watchlist, preset, creazioni).
 * Mantiene la stessa grammatica piatta di `RowCard` (niente card annidate D5, tap target ≥44px,
 * switch per disattivare verso Esplora, menu `⋯` per spostare su/giù e anteprima poster lazy).
 */
export function ActiveCatalogItem({
  entry,
  orderIndex,
  isFirst,
  isLast,
  isExpanded,
  previewState,
  onVisible,
  onToggleOff,
  onMove,
  onTogglePreview,
  onRetryPreview,
  onOpenDetail,
}: ActiveCatalogItemProps) {
  const articleRef = useRef<HTMLElement | null>(null);
  useLazyPreviewObserver(articleRef, entry, isExpanded, previewState, onVisible);

  const metaLine = `${exploreTypeLabel(entry.tipo)} · ${exploreFonteLabel(entry.fonte)}`;

  return (
    <article
      ref={articleRef}
      data-catalog-id={entry.id}
      data-catalog-kind={entry.fonte}
      data-catalog-order={orderIndex}
      className="space-y-2.5 py-4 first:pt-0 last:pb-0"
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 self-center space-y-0.5">
            <h4 className="truncate text-body font-medium text-primary">
              {entry.nome}
            </h4>
            <p className="text-micro text-muted">{metaLine}</p>
            {entry.descrizione ? (
              <p className="line-clamp-2 text-micro text-secondary">
                {entry.descrizione}
              </p>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Switch
              checked
              aria-label={t("film.exploreToggleOnLabel", { nome: entry.nome })}
              onCheckedChange={(checked) => {
                if (!checked) onToggleOff(entry);
              }}
            />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  variant="ghost"
                  size="sm"
                  aria-label={t("film.catalogActionsAria", { nome: entry.nome })}
                  className="tap-target min-h-[44px] min-w-[44px]"
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  disabled={isFirst}
                  onSelect={() => onMove(entry.id, "su")}
                >
                  <ArrowUp className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                  <span>{t("film.rowActionMoveUp")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={isLast}
                  onSelect={() => onMove(entry.id, "giu")}
                >
                  <ArrowDown className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                  <span>{t("film.rowActionMoveDown")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      {isExpanded ? (
        <CatalogPreviewStrip
          state={previewState}
          onRetry={() => onRetryPreview(entry)}
          onOpenDetail={
            onOpenDetail
              ? (card, trigger) => onOpenDetail(card, entry, trigger)
              : undefined
          }
          showYear={false}
          posterWidthClass="w-24"
          showDiagnosis={false}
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
