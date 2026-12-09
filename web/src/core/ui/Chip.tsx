import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type ChipTone = "neutral" | "accent" | "danger";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: ChipTone;
  size?: "sm" | "md";
  children: ReactNode;
}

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
      ? "border-danger/50 bg-danger-soft text-danger"
      : "border-accent/50 bg-accent-soft text-accent"
    : tone === "danger"
      ? "border-subtle bg-surface text-danger hover:border-danger/40"
      : tone === "accent"
        ? "border-subtle bg-surface text-accent hover:border-strong"
        : "border-subtle bg-surface text-secondary hover:border-strong hover:text-primary";

  const sharedClass = cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-full border font-medium transition-colors whitespace-nowrap",
    size === "sm" ? "px-2.5 py-0.5 text-[11px]" : "px-3 py-1 text-xs",
    toneClass,
    className,
  );

  if (!onClick) {
    return <span className={sharedClass}>{children}</span>;
  }

  return (
    <button type={type} onClick={onClick} className={sharedClass} {...rest}>
      {children}
    </button>
  );
}
