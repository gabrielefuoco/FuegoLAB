import * as React from "react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { cn } from "../cn";

/**
 * Il menu di shadcn/ui, portato dentro i nostri token.
 *
 * Perché una ricetta shadcn e non un menu scritto a mano: il portal (un menù dentro una lista
 * che scorre viene tagliato da `overflow-y-auto`), il collision detection rispetto al bordo
 * dello schermo e la navigazione da tastiera sono le tre cose che a mano si sbagliano sempre.
 *
 * Cosa **non** è: un secondo design system. Le classi sono token nostri (`bg-surface`,
 * `shadow-lift`, `text-meta`, `rounded-control`), e `shadcn-bridge.css` mappa le variabili
 * shadcn (`--popover`, `--border`, `--radius`) sui token A2.2 per le ricette che verranno.
 *
 * `cn` qui **non** fa merge (non abbiamo `tailwind-merge`): per questo non c'è un default che
 * venga sovrascritto dal chiamante sullo stesso gruppo di proprietà. Chi estende, aggiunge.
 */

export const DropdownMenu = DropdownMenuPrimitive.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
export const DropdownMenuGroup = DropdownMenuPrimitive.Group;

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          "z-[var(--z-toast)] min-w-44 rounded-control bg-surface p-1 text-meta text-primary shadow-lift ring-1 ring-subtle",
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuItem({
  className,
  variant = "default",
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & {
  variant?: "default" | "danger";
}) {
  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        "tap-target flex cursor-pointer items-center gap-2 rounded-control px-2.5 py-1.5 outline-none transition-colors",
        "data-[highlighted]:bg-elevated data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        variant === "danger"
          ? "text-danger data-[highlighted]:bg-danger-soft"
          : "text-primary",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      className={cn("my-1 h-px bg-subtle", className)}
      {...props}
    />
  );
}
