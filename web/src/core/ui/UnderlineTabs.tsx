import { isValidElement, useRef } from "react";
import type { ComponentType, KeyboardEvent, ReactNode } from "react";
import { cn } from "./cn";

export interface UnderlineTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: ComponentType<{ className?: string; strokeWidth?: number | string }> | ReactNode;
}

export interface UnderlineTabsProps<T extends string = string> {
  items: readonly UnderlineTabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  semantics?: "tabs" | "toggle";
  className?: string;
  /** `id` HTML del tab controllato (opzionale, utile per `aria-labelledby`). */
  tabId?: (id: T) => string;
  /** `id` HTML del `tabpanel` controllato (opzionale, utile per `aria-controls`). */
  panelId?: (id: T) => string;
}

function renderTabIcon(
  icon: ComponentType<{ className?: string; strokeWidth?: number | string }> | ReactNode,
): ReactNode {
  if (!icon) return null;
  if (isValidElement(icon)) return icon;
  if (typeof icon === "function" || (typeof icon === "object" && "$$typeof" in icon)) {
    const TabIcon = icon as ComponentType<{ className?: string; strokeWidth?: number | string }>;
    return <TabIcon className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />;
  }
  return icon;
}

/**
 * D7: tab testuali sottolineati per **filtrare o navigare un elenco**.
 * (Per cambiare un valore dentro un modulo/scheda si usa `SegmentedControl`.)
 *
 * Sottolineatura `--accent` 2px sull'attivo, conteggio opzionale in `text-data` (mono),
 * scroll orizzontale senza scrollbar visibile e bersaglio ≥ 44px in altezza.
 */
export function UnderlineTabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  semantics = "tabs",
  className,
  tabId,
  panelId,
}: UnderlineTabsProps<T>) {
  const isTabs = semantics === "tabs";
  const tabRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const hasActive = items.some((item) => item.id === value);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!isTabs || items.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % items.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextItem = items[nextIndex];
    if (!nextItem) return;
    tabRefs.current.get(nextItem.id)?.focus();
    if (nextItem.id !== value) onChange(nextItem.id);
  };

  return (
    <div
      role={isTabs ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={cn(
        "no-scrollbar flex items-stretch gap-5 overflow-x-auto border-b border-subtle",
        className,
      )}
    >
      {items.map((item, index) => {
        const active = item.id === value;
        const tabStop = active || (!hasActive && index === 0);
        return (
          <button
            key={item.id}
            ref={(el) => {
              if (el) tabRefs.current.set(item.id, el);
              else tabRefs.current.delete(item.id);
            }}
            id={tabId ? tabId(item.id) : undefined}
            type="button"
            role={isTabs ? "tab" : undefined}
            aria-selected={isTabs ? active : undefined}
            aria-pressed={isTabs ? undefined : active}
            aria-controls={isTabs && panelId ? panelId(item.id) : undefined}
            tabIndex={isTabs ? (tabStop ? 0 : -1) : undefined}
            onKeyDown={(event) => handleKeyDown(event, index)}
            onClick={() => {
              if (item.id !== value) onChange(item.id);
            }}
            className={cn(
              "relative inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-t-control px-1 text-body transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
              active
                ? "font-medium text-primary after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-accent"
                : "text-muted hover:text-secondary",
            )}
          >
            {renderTabIcon(item.icon)}
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span
                className={cn(
                  "text-data tabular-nums",
                  active ? "text-secondary" : "text-muted",
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
