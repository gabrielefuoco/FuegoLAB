import type {
  InputHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { cn } from "./cn";

export type FieldDensity = "compact" | "default";
export type FieldSurface = "canvas" | "surface";

const BASE_CONTROL_CLASS =
  "rounded-control border border-subtle text-meta text-primary placeholder:text-muted transition-[border-color,box-shadow] duration-[var(--motion-fast)] ease-[var(--ease-out)] focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus:outline-none disabled:opacity-50";

const DENSITY_CLASSES: Record<FieldDensity, string> = {
  compact: "px-2 py-1",
  default: "px-3 py-2",
};

const SURFACE_CLASSES: Record<FieldSurface, string> = {
  canvas: "bg-canvas",
  surface: "bg-surface",
};

export function fieldControlClass({
  density = "default",
  surface = "canvas",
  className,
}: {
  density?: FieldDensity;
  surface?: FieldSurface;
  className?: string;
} = {}): string {
  return cn(
    BASE_CONTROL_CLASS,
    DENSITY_CLASSES[density],
    SURFACE_CLASSES[surface],
    className,
  );
}

interface FieldWrapperProps {
  label?: string;
  density?: FieldDensity;
  error?: string;
  labelClassName?: string;
  wrapperClassName?: string;
}

function wrapWithLabel(
  control: React.ReactNode,
  {
    label,
    density = "default",
    error,
    labelClassName,
    wrapperClassName,
  }: FieldWrapperProps,
) {
  if (!label && !error) return control;
  return (
    <label
      className={cn(
        "block",
        density === "compact" ? "space-y-0.5 text-micro" : "space-y-1 text-meta",
        wrapperClassName,
      )}
    >
      {label && (
        <span
          className={cn(
            "block",
            density === "compact" ? "text-muted" : "text-secondary",
            labelClassName,
          )}
        >
          {label}
        </span>
      )}
      {control}
      {error && <span className="block text-micro text-danger">{error}</span>}
    </label>
  );
}

export interface FieldInputProps
  extends InputHTMLAttributes<HTMLInputElement>,
    FieldWrapperProps {
  surface?: FieldSurface;
}

/** Campo `<input>` con bordo, focus ring e superfici coerenti ai token A2.2. */
export function FieldInput({
  label,
  density = "default",
  surface = "canvas",
  error,
  labelClassName,
  wrapperClassName,
  className,
  ...rest
}: FieldInputProps) {
  const input = (
    <input
      // `w-full min-w-0`: un campo senza larghezza propria si prende quella che ha
      // (altrimenti vale la larghezza intrinseca del carattere — su mobile 16px sono
      // ~262px, e il campo esce dal foglio). Chi vuole una misura fissa la impone con
      // `!` (es. `w-20!`): questo è un default, non un vincolo.
      className={fieldControlClass({
        density,
        surface,
        className: cn("w-full min-w-0", className),
      })}
      {...rest}
    />
  );
  return wrapWithLabel(input, {
    label,
    density,
    error,
    labelClassName,
    wrapperClassName,
  });
}

export interface FieldTextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement>,
    FieldWrapperProps {
  surface?: FieldSurface;
}

/** Campo `<textarea>` con gli stessi token e focus ring di `FieldInput`. */
export function FieldTextarea({
  label,
  density = "default",
  surface = "canvas",
  error,
  labelClassName,
  wrapperClassName,
  className,
  ...rest
}: FieldTextareaProps) {
  const textarea = (
    <textarea
      className={fieldControlClass({
        density,
        surface,
        className: cn("w-full min-w-0 resize-none", className),
      })}
      {...rest}
    />
  );
  return wrapWithLabel(textarea, {
    label,
    density,
    error,
    labelClassName,
    wrapperClassName,
  });
}
