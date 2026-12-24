import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type ChipTone = "neutral" | "accent" | "danger" | "warning";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: ChipTone;
  size?: "sm" | "md";
  children: ReactNode;
}

/**
 * D6: chip senza bordo (`rounded-control`). Inattivo = tinta (`elevated` / `accent-soft` / `danger-soft` / `warning-soft`),
 * attivo = pieno (`accent` + `accent-on`, `danger` + `canvas`, `warning` + `canvas`), così l'accento si legge sempre.
 * Senza `onClick` diventa un badge (`<span>`).
 */
export function Chip({
  active = false,
  tone = "neutral",
  size = "md",
  className,
  onClick,
  type = "button",
  children,
  ...rest
}: ChipProps) {
  const toneClass = active
    ? tone === "danger"
      ? "bg-danger text-canvas"
      : tone === "warning"
        ? "bg-warning text-canvas"
        : "bg-accent text-accent-on shadow-soft"
    : tone === "danger"
      ? "bg-danger-soft text-danger"
      : tone === "warning"
        ? "bg-warning-soft text-warning"
        : tone === "accent"
          ? "bg-accent-soft text-accent-ink"
          : "bg-elevated text-secondary hover:text-primary";

  const sharedClass = cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-control font-medium transition-[color,background-color,box-shadow,opacity,transform] duration-[var(--motion-base)] ease-[var(--ease-out)] whitespace-nowrap",
    size === "sm" ? "px-3 py-0.5 text-micro" : "px-3.5 py-1 text-meta",
    toneClass,
    className,
  );

  if (!onClick) {
    return (
      <span
        className={sharedClass}
        {...(rest as HTMLAttributes<HTMLSpanElement>)}
      >
        {children}
      </span>
    );
  }

  return (
    <button
      type={type}
      onClick={onClick}
      className={cn(
        "tap-target cursor-pointer active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100",
        sharedClass,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
