import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export type IconButtonVariant =
  "ghost" | "surface" | "soft" | "accent" | "danger";
export type IconButtonSize = "sm" | "md" | "lg";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  children: ReactNode;
}

/**
 * A2.2: pillola-icona (cerchio). `surface` = tinta neutra della barra, `soft` = tinta
 * d'accento (es. «+ nuova chat»), `accent` = pieno.
 */
const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  ghost:
    "text-secondary hover:bg-elevated hover:text-primary disabled:opacity-40",
  surface: "bg-elevated text-secondary hover:text-primary disabled:opacity-40",
  soft: "bg-accent-soft text-accent hover:bg-accent hover:text-accent-fg disabled:opacity-40",
  accent:
    "bg-accent text-accent-fg shadow-soft hover:opacity-90 disabled:opacity-40",
  danger: "bg-danger-soft text-danger hover:opacity-90 disabled:opacity-40",
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: "h-8 w-8",
  md: "h-9 w-9",
  lg: "h-11 w-11",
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
        "tap-target tap-target-square inline-flex shrink-0 items-center justify-center rounded-pill transition-[color,background-color,box-shadow,opacity,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100",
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
