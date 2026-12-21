import { useId, useState } from "react";
import type { ReactNode } from "react";
import { LayoutGrid, List, SlidersHorizontal } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";
import {
  FilterSheet,
  type FilterGroup,
  type FilterValues,
} from "./FilterSheet";
import { IconButton } from "./IconButton";
import { SearchField } from "./SearchField";
import { UnderlineTabs, type UnderlineTabItem } from "./UnderlineTabs";

export type CollectionViewMode = "grid" | "list";

export interface CollectionViewProps {
  tabs: readonly UnderlineTabItem<string>[];
  activeTab: string;
  onTabChange: (id: string) => void;
  tabsAriaLabel?: string;
  search: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    ariaLabel?: string;
  };
  filters?: {
    activeCount: number;
    groups: readonly FilterGroup[];
    values?: FilterValues;
    onApply: (next: FilterValues) => void;
    onReset: () => void;
    title?: string;
  };
  viewMode?: {
    value: CollectionViewMode;
    onChange: (mode: CollectionViewMode) => void;
    options?: readonly CollectionViewMode[];
    inline?: boolean;
  };
  /** Stato vuoto (con o senza ricerca attiva). */
  empty?: ReactNode;
  /** Se `true`, mostra `empty` nel `tabpanel` al posto di `children`. */
  isEmpty?: boolean;
  /** Azioni aggiuntive accanto alle tab (es. toggle vista nell'header). */
  headerActions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

/**
 * T08 / D15: blocco riutilizzabile per elenchi filtrabili:
 * `UnderlineTabs` (con conteggi) → barra con `SearchField` + `Filtri` (+ toggle vista opzionale) →
 * `tabpanel` con il contenuto o lo stato vuoto.
 *
 * Non importa né conosce alcun plugin.
 */
export function CollectionView({
  tabs,
  activeTab,
  onTabChange,
  tabsAriaLabel,
  search,
  filters,
  viewMode,
  empty,
  isEmpty,
  headerActions,
  className,
  children,
}: CollectionViewProps) {
  const baseId = useId();
  const [filterOpen, setFilterOpen] = useState(false);

  const tabId = (id: string) => `${baseId}-tab-${id}`;
  const panelId = (id: string) => `${baseId}-panel-${id}`;

  const showEmpty = isEmpty ?? (!children && Boolean(empty));
  const allowedModes = viewMode?.options ?? ["grid", "list"];
  const showInlineToggle =
    Boolean(viewMode?.inline) && allowedModes.length > 1;
  const nextMode: CollectionViewMode =
    viewMode?.value === "grid" ? "list" : "grid";

  const activeFilterCount = filters?.activeCount ?? 0;
  const filtersAriaLabel =
    activeFilterCount > 0
      ? t("ui.filtersActive", { count: activeFilterCount })
      : t("ui.filters");

  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className="flex items-end justify-between gap-3 border-b border-subtle">
        <UnderlineTabs
          items={tabs}
          value={activeTab}
          onChange={onTabChange}
          ariaLabel={tabsAriaLabel ?? t("ui.collectionTabsAria")}
          tabId={tabId}
          panelId={panelId}
          className="min-w-0 flex-1 border-b-0"
        />
        {headerActions && (
          <div className="flex shrink-0 items-center gap-1 pb-1">
            {headerActions}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <SearchField
          value={search.value}
          onChange={search.onChange}
          placeholder={search.placeholder}
          ariaLabel={search.ariaLabel ?? search.placeholder}
          variant="inset"
          className="min-w-0 flex-1"
        />

        {showInlineToggle && viewMode && (
          <IconButton
            variant="bare"
            size="lg"
            aria-label={
              nextMode === "grid"
                ? t("ui.switchToGrid")
                : t("ui.switchToList")
            }
            onClick={() => viewMode.onChange(nextMode)}
          >
            {nextMode === "grid" ? (
              <LayoutGrid className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <List className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            )}
          </IconButton>
        )}

        {filters && (
          <button
            type="button"
            aria-label={filtersAriaLabel}
            aria-expanded={filterOpen}
            aria-haspopup="dialog"
            data-has-active={activeFilterCount > 0 ? "true" : undefined}
            onClick={() => setFilterOpen(true)}
            className={cn(
              "tap-target inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-control border px-3 text-meta font-medium transition-[color,background-color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98]",
              activeFilterCount > 0
                ? "border-accent-border bg-accent-soft text-accent-ink"
                : "border-subtle bg-elevated text-secondary hover:text-primary",
            )}
          >
            <SlidersHorizontal
              className="h-4 w-4 shrink-0"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>{t("ui.filters")}</span>
            {activeFilterCount > 0 && (
              <span className="rounded-badge bg-surface px-1.5 py-0.5 text-data font-medium tabular-nums text-accent-ink">
                {activeFilterCount}
              </span>
            )}
          </button>
        )}
      </div>

      <div
        role="tabpanel"
        id={panelId(activeTab)}
        aria-labelledby={tabId(activeTab)}
        className="min-w-0"
      >
        {showEmpty && empty ? empty : children}
      </div>

      {filters && (
        <FilterSheet
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          title={filters.title}
          groups={filters.groups}
          values={filters.values ?? {}}
          onApply={filters.onApply}
          onReset={filters.onReset}
        />
      )}
    </div>
  );
}
