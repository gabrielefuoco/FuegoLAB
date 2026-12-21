import type { ReactNode } from "react";
import { cn } from "./cn";

export interface BottomTabProps {
  label: string;
  active: boolean;
  onClick: () => void;
  icon?: ReactNode;
  badge?: number;
}

export function BottomTab({
  label,
  active,
  onClick,
  icon,
  badge,
}: BottomTabProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-micro font-medium transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
        active ? "text-accent-ink" : "text-muted hover:text-secondary",
      )}
    >
      <div
        className={cn(
          "relative flex h-7 w-11 items-center justify-center rounded-control transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] group-active:scale-[0.96]",
          active
            ? "bg-accent-soft text-accent-ink shadow-soft"
            : "group-hover:bg-elevated",
        )}
      >
        {icon}
        {badge !== undefined && badge > 0 && (
          <span className="absolute -right-1.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-control bg-accent px-1 text-micro font-semibold text-accent-on tabular-nums">
            {badge}
          </span>
        )}
      </div>
      <span>{label}</span>
    </button>
  );
}
