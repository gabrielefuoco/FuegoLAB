import type { ReactNode } from "react";
import { cn } from "./cn";

export interface SectionHeaderProps {
  title: ReactNode;
  icon?: ReactNode;
  variant?: "bar" | "label";
  className?: string;
}

/**
 * Intestazione di sezione per elenchi e pannelli.
 * `bar` disegna la fascia separatrice; `label` la sola etichetta compatta.
 */
export function SectionHeader({
  title,
  icon,
  variant = "bar",
  className,
}: SectionHeaderProps) {
  if (variant === "label") {
    return (
      <h3
        className={cn(
          "flex items-center gap-1.5 text-micro font-medium uppercase tracking-wider text-muted",
          className,
        )}
      >
        {icon}
        <span>{title}</span>
      </h3>
    );
  }

  return (
    <div
      className={cn(
        "border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted",
        Boolean(icon) && "flex items-center gap-1.5",
        className,
      )}
    >
      {icon}
      <span>{title}</span>
    </div>
  );
}
