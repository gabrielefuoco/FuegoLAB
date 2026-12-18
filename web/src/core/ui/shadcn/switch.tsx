import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "../cn";

/**
 * Interruttore binario su `@radix-ui/react-switch`, con raggi dai token (`rounded-pill` /
 * `rounded-control`: mai `rounded-full` come da DESIGN.md) e bersaglio touch esteso con
 * `.tap-target-square` senza deformare l'altezza visiva.
 */
export function Switch({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "tap-target-square tap-target-tall peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-pill p-0.5 ring-1 transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] outline-none",
        "focus-visible:ring-2 focus-visible:ring-[var(--composer-focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
        "disabled:cursor-not-allowed disabled:opacity-45",
        "data-[state=checked]:bg-accent data-[state=checked]:ring-accent",
        "data-[state=unchecked]:bg-elevated data-[state=unchecked]:ring-strong",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block h-5 w-5 rounded-control shadow-soft transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out)]",
          "data-[state=checked]:translate-x-5 data-[state=checked]:bg-accent-fg",
          "data-[state=unchecked]:translate-x-0 data-[state=unchecked]:bg-primary",
        )}
      />
    </SwitchPrimitive.Root>
  );
}
