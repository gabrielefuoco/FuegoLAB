import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "../cn";

/**
 * Il selettore di shadcn/ui su `@radix-ui/react-select`, portato dentro i token A2.2.
 *
 * Perché sostituisce `<select>`: il controllo nativo ignora temi, raggi e font del prodotto (e su
 * Windows/Android apre menu di sistema fuori scala). Radix gestisce portal (niente taglio da
 * `overflow`), posizionamento, navigazione da tastiera e ripristino del focus sul trigger.
 */

export const Select = SelectPrimitive.Root;
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export type SelectTriggerSize = "sm" | "md";
export type SelectTriggerSurface = "canvas" | "elevated";

const TRIGGER_SIZE_CLASSES: Record<SelectTriggerSize, string> = {
  sm: "px-2 py-1 text-meta",
  md: "px-3 py-2 text-meta",
};

const TRIGGER_SURFACE_CLASSES: Record<SelectTriggerSurface, string> = {
  canvas: "bg-canvas",
  elevated: "bg-elevated",
};

export interface SelectTriggerProps
  extends React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> {
  size?: SelectTriggerSize;
  surface?: SelectTriggerSurface;
}

export function SelectTrigger({
  className,
  size = "md",
  surface = "canvas",
  children,
  ...props
}: SelectTriggerProps) {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "tap-target inline-flex items-center justify-between gap-2 rounded-control border border-subtle text-primary outline-none transition-colors",
        "focus:border-strong focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)]",
        "disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted [&>span]:truncate",
        TRIGGER_SIZE_CLASSES[size],
        TRIGGER_SURFACE_CLASSES[surface],
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      className={cn(
        "flex cursor-default items-center justify-center py-1 text-muted",
        className,
      )}
      {...props}
    >
      <ChevronUp className="h-3.5 w-3.5" />
    </SelectPrimitive.ScrollUpButton>
  );
}

export function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      className={cn(
        "flex cursor-default items-center justify-center py-1 text-muted",
        className,
      )}
      {...props}
    >
      <ChevronDown className="h-3.5 w-3.5" />
    </SelectPrimitive.ScrollDownButton>
  );
}

export function SelectContent({
  className,
  children,
  position = "popper",
  sideOffset = 4,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position={position}
        sideOffset={sideOffset}
        className={cn(
          "motion-popover-state z-[var(--z-toast)] min-w-32 overflow-hidden rounded-control bg-surface text-meta text-primary shadow-lift ring-1 ring-subtle",
          position === "popper"
            ? "max-h-[min(18rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)]"
            : "max-h-72",
          className,
        )}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport className="p-1">
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectLabel({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      className={cn("px-2 py-1 text-micro font-medium text-muted", className)}
      {...props}
    />
  );
}

export function SelectItem({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      className={cn(
        "tap-target relative flex w-full cursor-pointer select-none items-center rounded-control py-1.5 pl-7 pr-3 text-meta text-primary outline-none transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
        "data-[highlighted]:bg-elevated data-[state=checked]:font-medium data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="h-3.5 w-3.5 text-accent" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

export function SelectSeparator({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      className={cn("my-1 h-px bg-subtle", className)}
      {...props}
    />
  );
}
