import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type IconButtonVariant = "ghost" | "surface" | "accent" | "danger";
export type IconButtonSize = "sm" | "md";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  ghost:
    "text-secondary hover:bg-elevated hover:text-primary disabled:opacity-40",
  surface:
    "border border-subtle bg-surface text-secondary hover:border-strong hover:text-primary disabled:opacity-40",
  accent:
    "bg-accent text-accent-fg hover:opacity-90 disabled:opacity-40",
  danger:
    "bg-danger-soft text-danger hover:opacity-90 disabled:opacity-40",
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: "h-8 w-8 rounded-lg",
  md: "h-9 w-9 rounded-lg",
};

export function IconButton({
  variant = "ghost",
  size = "md",
  className,
  type = "button",
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex shrink-0 items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-strong disabled:cursor-not-allowed",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
