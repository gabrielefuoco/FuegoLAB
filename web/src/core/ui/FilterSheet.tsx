import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button } from "./Button";
import { cn } from "./cn";
import { ResponsiveSheet } from "./ResponsiveSheet";

export type FilterValue = string | number | boolean;
export type FilterValues = Record<string, FilterValue[] | FilterValue | null | undefined>;

export interface FilterOption {
  value: FilterValue;
  label: string;
  count?: number;
}

export interface FilterGroup {
  id: string;
  label: string;
  kind: "chips" | "rating";
  /** Per `kind="chips"`: selezione multipla (default `true`) o singola (`false`). */
  multiple?: boolean;
  options: readonly FilterOption[];
}

export interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  groups: readonly FilterGroup[];
  values: FilterValues;
  onApply: (next: FilterValues) => void;
  onReset: () => void;
}

function cloneValues(values: FilterValues): FilterValues {
  const copy: FilterValues = {};
  for (const [key, val] of Object.entries(values)) {
    copy[key] = Array.isArray(val) ? [...val] : val;
  }
  return copy;
}

function isOptionSelected(
  current: FilterValue[] | FilterValue | null | undefined,
  optionValue: FilterValue,
): boolean {
  if (Array.isArray(current)) return current.includes(optionValue);
  return current === optionValue;
}

/**
 * Conta quanti filtri hanno almeno un valore attivo.
 */
export function countActiveFilters(values: FilterValues): number {
  let count = 0;
  for (const val of Object.values(values)) {
    if (Array.isArray(val)) {
      count += val.length;
    } else if (val !== undefined && val !== null && val !== "") {
      count += 1;
    }
  }
  return count;
}

/**
 * T08: foglio filtri costruito su `ResponsiveSheet`.
 * Mantiene una bozza locale e chiama `onApply` solo al click su «Applica».
 */
export function FilterSheet({
  open,
  onClose,
  title,
  groups,
  values,
  onApply,
  onReset,
}: FilterSheetProps) {
  const [draft, setDraft] = useState<FilterValues>(() => cloneValues(values));

  useEffect(() => {
    if (open) {
      setDraft(cloneValues(values));
    }
  }, [open, values]);

  const toggleOption = (group: FilterGroup, optionValue: FilterValue) => {
    setDraft((prev) => {
      const next = cloneValues(prev);
      const current = next[group.id];
      const isMultiple = group.kind === "chips" && group.multiple !== false;

      if (isMultiple) {
        const list = Array.isArray(current) ? [...current] : [];
        const idx = list.indexOf(optionValue);
        if (idx >= 0) list.splice(idx, 1);
        else list.push(optionValue);
        next[group.id] = list;
      } else {
        next[group.id] = current === optionValue ? undefined : optionValue;
      }
      return next;
    });
  };

  const handleReset = () => {
    setDraft({});
    onReset();
  };

  const handleApply = () => {
    onApply(cloneValues(draft));
    onClose();
  };

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={title ?? t("ui.filtersTitle")}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={handleReset}>
            {t("ui.filtersReset")}
          </Button>
          <Button variant="primary" onClick={handleApply}>
            {t("ui.filtersApply")}
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {groups.map((group) => {
          const current = draft[group.id];
          return (
            <fieldset key={group.id} className="space-y-2.5">
              <legend className="text-micro font-medium uppercase tracking-wider text-muted">
                {group.label}
              </legend>
              <div className="flex flex-wrap gap-2">
                {group.options.map((opt) => {
                  const selected = isOptionSelected(current, opt.value);
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleOption(group, opt.value)}
                      className={cn(
                        "tap-target inline-flex cursor-pointer items-center gap-1.5 rounded-control border px-3 py-1.5 text-meta font-medium transition-[color,background-color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98]",
                        selected
                          ? "border-accent-border bg-accent-soft text-accent-ink"
                          : "border-subtle bg-elevated text-secondary hover:text-primary",
                      )}
                    >
                      {group.kind === "rating" && (
                        <Star
                          className="h-3.5 w-3.5 shrink-0"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      )}
                      <span>{opt.label}</span>
                      {opt.count !== undefined && (
                        <span className="text-data tabular-nums opacity-80">
                          {opt.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </div>
    </ResponsiveSheet>
  );
}
