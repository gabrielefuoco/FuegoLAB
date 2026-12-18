import type { ReactNode } from "react";
import { cn } from "@/core/ui/cn";

/**
 * Dove sta un widget decide **una cosa sola**: questo contenitore.
 *
 * Il difetto che ha reso necessario il componente è misurato: lo stesso widget (titolo + 3 KPI +
 * tabella) aveva quattro cornici — card `r=24` + ombra in chat, **nuda** nel dettaglio Artefatti,
 * inset su `bg-canvas` nell'anteprima, card `r=22` in HITL — e quattro padding che si sommavano
 * (32 / 24 / 24 / 17). Quattro superfici, un contenuto, quattro regole: nessuna era «sbagliata»,
 * era l'assenza di una regola.
 *
 * Le varianti sono **tre più una**, e ognuna è un ruolo, non un file:
 * - `message`: il widget è una **card** dentro un messaggio (chat).
 * - `page`: il widget è **la pagina** (dettaglio Artefatti): niente cornice, il padding lo dà la
 *   pagina. Il widget non aggiunge un secondo padding: i padding non si sommano.
 * - `preview`: il widget è un **inset** su `bg-canvas` (anteprima). Non è un ritaglio: chi lo
 *   mostra decide una sintesi (vedi `summarizeWidgetSpec`), non un `overflow: hidden`.
 * - `proposal`: il widget è una **proposta** (HITL `pin_page`), e la card che lo contiene ha già
 *   il suo padding — quindi zero.
 *
 * `container-type: inline-size` è la parte che conta: da qui in giù la responsività è a
 * **contenitore**, non a viewport. Una tabella non sa quanto è larga la finestra, sa quanto è
 * larga la card in cui vive — che è l'unica cosa che le serve.
 */
export type WidgetShellVariant = "message" | "page" | "preview" | "proposal";

const VARIANT_CLASSES: Record<WidgetShellVariant, string> = {
  message: "rounded-card bg-surface p-3 shadow-soft md:p-4",
  page: "p-0",
  preview: "rounded-control bg-canvas p-2",
  proposal: "p-0",
};

export interface WidgetShellProps {
  variant: WidgetShellVariant;
  children: ReactNode;
  className?: string;
}

export function WidgetShell({ variant, children, className }: WidgetShellProps) {
  return (
    <div
      data-widget-shell={variant}
      className={cn(
        // `min-w-0`: senza, il `min-content` del widget risale la catena flex/grid e la pagina
        // si allarga oltre la finestra — dove la shell, che ha `overflow: hidden`, la taglia.
        "relative min-w-0 w-full [container-type:inline-size]",
        VARIANT_CLASSES[variant],
        className,
      )}
    >
      {children}
    </div>
  );
}
