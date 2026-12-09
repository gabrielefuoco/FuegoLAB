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
        "relative flex flex-1 flex-col items-center justify-center gap-1 py-2.5 text-xs font-medium transition-colors",
        active ? "text-accent" : "text-muted hover:text-secondary",
      )}
    >
      <div className="relative flex items-center justify-center">
        {icon}
        {badge !== undefined && badge > 0 && (
          <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-fg tabular-nums">
            {badge}
          </span>
        )}
      </div>
      <span>{label}</span>
    </button>
  );
}
