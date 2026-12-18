import * as React from "react";
import { cn } from "../cn";

export type InputSurface = "canvas" | "elevated";

const SURFACE_CLASSES: Record<InputSurface, string> = {
  canvas: "bg-canvas",
  elevated: "bg-elevated",
};

const BASE_CLASSES =
  "w-full rounded-control border border-subtle px-3 py-2 text-body text-primary placeholder:text-muted outline-none transition-[border-color,box-shadow] duration-[var(--motion-fast)] ease-[var(--ease-out)] focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50";

export interface InputProps extends React.ComponentPropsWithoutRef<"input"> {
  surface?: InputSurface;
}

/** Campo di testo sui token A2.2 (raggio `rounded-control`, anello di focus del composer). */
export function Input({
  className,
  surface = "canvas",
  ...props
}: InputProps) {
  return (
    <input
      className={cn(BASE_CLASSES, SURFACE_CLASSES[surface], className)}
      {...props}
    />
  );
}

export interface TextareaProps
  extends React.ComponentPropsWithoutRef<"textarea"> {
  surface?: InputSurface;
}

/** Area di testo allineata a `Input` su token e focus ring. */
export function Textarea({
  className,
  surface = "canvas",
  ...props
}: TextareaProps) {
  return (
    <textarea
      className={cn(
        BASE_CLASSES,
        "resize-none",
        SURFACE_CLASSES[surface],
        className,
      )}
      {...props}
    />
  );
}
