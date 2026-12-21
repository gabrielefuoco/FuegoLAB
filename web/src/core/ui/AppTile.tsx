import type { ReactNode } from "react";
import { X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";

export interface AppTileProps {
  name: string;
  status?: string | null;
  icon: ReactNode;
  badge?: number | string;
  live?: boolean;
  onClick: () => void;
  editMode?: boolean;
  pinned?: boolean;
  onTogglePin?: () => void;
  className?: string;
}

/**
 * D5/D11: tile fissata in Home (Fissati).
 * Card ammessa (`rounded-card bg-surface border border-subtle shadow-soft`), icona nuda
 * (`text-secondary`, o `text-accent-ink` quando `live`), badge in `text-data`.
 */
export function AppTile({
  name,
  status,
  icon,
  badge,
  live = false,
  onClick,
  editMode = false,
  pinned = false,
  onTogglePin,
  className,
}: AppTileProps) {
  const showBadge = badge !== undefined && badge !== 0 && badge !== "";
  const showUnpin = editMode && pinned && Boolean(onTogglePin);

  return (
    <div
      className={cn(
        "motion-card-lift relative flex flex-col rounded-card border border-subtle bg-surface shadow-soft",
        className,
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className="flex h-full w-full cursor-pointer flex-col items-start justify-between gap-3 rounded-card p-4 text-left transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98]"
      >
        <div className="flex w-full items-start justify-between gap-2">
          <span
            className={cn(
              "inline-flex shrink-0 items-center justify-center",
              live ? "text-accent-ink" : "text-secondary",
            )}
            aria-hidden="true"
          >
            {icon}
          </span>
          {showBadge && !showUnpin && (
            <span className="rounded-badge bg-accent-soft px-1.5 py-0.5 text-data font-medium tabular-nums text-accent-ink">
              {badge}
            </span>
          )}
        </div>
        <div className="w-full min-w-0">
          <div className="truncate text-body font-medium text-primary">{name}</div>
          {status ? (
            <div className="truncate text-meta text-secondary">{status}</div>
          ) : null}
        </div>
      </button>

      {showUnpin && (
        <button
          type="button"
          onClick={onTogglePin}
          aria-label={t("ui.unpinApp", { name })}
          className="absolute right-1 top-1 inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-control text-secondary transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:bg-elevated hover:text-primary"
        >
          <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
