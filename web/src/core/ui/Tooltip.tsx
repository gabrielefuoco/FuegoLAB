import { createContext, useContext } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "./cn";

const TooltipProviderMountedContext = createContext(false);

export type TooltipProviderProps = ComponentPropsWithoutRef<typeof TooltipPrimitive.Provider>;

/**
 * Provider unico dei tooltip Radix (montato una volta in `App.tsx`).
 *
 * Imposta di default un ingresso rapido (`200ms`, coerente con il vecchio CSS) e disabilita
 * il passaggio del puntatore sul contenuto (`disableHoverableContent`), perché i nostri tooltip
 * sono etichette pure senza azioni interne e non devono restare appesi al passaggio.
 */
export function TooltipProvider({
  delayDuration = 200,
  skipDelayDuration = 300,
  disableHoverableContent = true,
  children,
  ...props
}: TooltipProviderProps) {
  return (
    <TooltipProviderMountedContext.Provider value={true}>
      <TooltipPrimitive.Provider
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        disableHoverableContent={disableHoverableContent}
        {...props}
      >
        {children}
      </TooltipPrimitive.Provider>
    </TooltipProviderMountedContext.Provider>
  );
}

export interface TooltipProps {
  /** Testo del popup; se assente o vuoto il componente rende direttamente il figlio. */
  label?: string;
  side?: "right" | "top" | "bottom" | "left";
  sideOffset?: number;
  /** Deve essere un elemento singolo che accetta ref e handler (es. `<button>`, `<IconButton>`). */
  children: ReactNode;
  className?: string;
}

/**
 * Popup accessibile su `@radix-ui/react-tooltip` con Portal.
 *
 * Perché Radix + Portal invece del vecchio span CSS: qualsiasi contenitore con `overflow-y-auto`
 * (cronologia chat, pannello laterale, vista File) tagliava il popup orizzontalmente; il Portal
 * lo disegna su `document.body` sopra ogni layer (`--z-toast`) con collision detection, apertura
 * immediata su `focus` (tastiera) e ritardata su `hover`, e chiusura su `Esc`.
 */
export function Tooltip({
  label,
  side = "right",
  sideOffset = 8,
  children,
  className,
}: TooltipProps) {
  const hasProvider = useContext(TooltipProviderMountedContext);

  if (!label) {
    return <>{children}</>;
  }

  const root = (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={sideOffset}
          collisionPadding={8}
          className={cn(
            "motion-tooltip-state pointer-events-none z-[var(--z-toast)] max-w-xs break-words rounded-control bg-tooltip px-2 py-1 text-micro font-medium text-tooltip-fg shadow-soft",
            className,
          )}
        >
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );

  // Nei test unitari isolati senza `App.tsx`, garantisce comunque il context richiesto da Radix.
  return hasProvider ? root : <TooltipProvider>{root}</TooltipProvider>;
}
