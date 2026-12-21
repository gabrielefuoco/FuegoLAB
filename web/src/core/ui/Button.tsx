import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "soft" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  leadingIcon?: ReactNode;
}

/** A2.2: pillole. Separazione per colore, niente bordi; il primario porta l'accento. */
const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-on font-semibold shadow-soft hover:opacity-90 disabled:opacity-45",
  /* Tonale: il gradino sotto il primario. Dentro una colonna che deve respirare, un bottone
     pieno d'accento a tutta larghezza urla; questo resta il primo comando che vedi. */
  soft: "bg-accent-soft text-accent-ink font-medium hover:bg-accent hover:text-accent-on disabled:opacity-45",
  secondary:
    "bg-elevated text-primary font-medium hover:bg-accent-soft hover:text-accent-ink disabled:opacity-45",
  ghost:
    "bg-transparent text-secondary font-medium hover:bg-elevated hover:text-primary disabled:opacity-45",
  danger:
    "bg-danger-soft text-danger font-medium hover:opacity-85 disabled:opacity-45",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3.5 text-meta gap-1.5",
  md: "h-9 px-4 text-body gap-2",
  lg: "h-11 px-6 text-body gap-2",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  fullWidth = false,
  leadingIcon,
  disabled,
  className,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        "tap-target relative inline-flex items-center justify-center rounded-control whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth && "w-full",
        className,
      )}
      {...rest}
    >
      {leadingIcon ? (
        <>
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            leadingIcon
          )}
          {children}
        </>
      ) : loading ? (
        <>
          <span className="inline-flex items-center gap-[inherit] opacity-0">{children}</span>
          <Loader2
            className="pointer-events-none absolute h-3.5 w-3.5 animate-spin"
            aria-hidden="true"
          />
        </>
      ) : (
        children
      )}
    </button>
  );
}
