import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type IconButtonVariant =
  | "bare"
  | "ghost"
  | "surface"
  | "soft"
  | "accent"
  | "danger";
export type IconButtonSize = "sm" | "md" | "lg";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  children: ReactNode;
}

/**
 * D6/D8: bottone icona. `bare` = icona nuda senza superficie né ombra (area 44×44 di default),
 * `surface` = tinta neutra della barra, `soft` = tinta d'accento, `accent` = pieno.
 */
const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  bare: "text-secondary hover:bg-elevated hover:text-primary disabled:opacity-40",
  ghost:
    "text-secondary hover:bg-elevated hover:text-primary disabled:opacity-40",
  surface: "bg-elevated text-secondary hover:text-primary disabled:opacity-40",
  soft: "bg-accent-soft text-accent-ink hover:bg-accent hover:text-accent-on disabled:opacity-40",
  accent:
    "bg-accent text-accent-on shadow-soft hover:opacity-90 disabled:opacity-40",
  danger: "bg-danger-soft text-danger hover:opacity-90 disabled:opacity-40",
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: "h-8 w-8",
  md: "h-9 w-9",
  lg: "h-11 w-11",
};

export function IconButton({
  variant = "ghost",
  size,
  className,
  type = "button",
  children,
  ...rest
}: IconButtonProps) {
  const resolvedSize: IconButtonSize = size ?? (variant === "bare" ? "lg" : "md");
  return (
    <button
      type={type}
      className={cn(
        "tap-target tap-target-square inline-flex shrink-0 items-center justify-center rounded-control transition-[color,background-color,box-shadow,opacity,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[resolvedSize],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
