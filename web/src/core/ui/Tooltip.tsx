import type { ReactNode } from "react";
import { cn } from "./cn";

export interface TooltipProps {
  /** Il testo del popup: la stessa frase dell'`aria-label` del comando. */
  label: string;
  side?: "right" | "top" | "bottom";
  /** Deve essere un controllo già accessibile: qui non si aggiungono ruoli al figlio. */
  children: ReactNode;
  className?: string;
}

/**
 * Il popup che dice cosa fa un'icona, senza aspettare il `title` del browser.
 *
 * Il `title` nativo arriva dopo un secondo circa, è disegnato dal sistema operativo, e su un rail
 * di icone è la differenza fra «non so cosa sia» e «lo so». Qui è un `span` con `role="tooltip"`
 * che compare su hover **e** su `focus-within` (tastiera), quindi non serve JavaScript: il popup
 * non costa un render, e resta coerente con la regola «niente stato React per una cosa che fa il
 * CSS».
 *
 * Non c'è `aria-describedby`: il testo del tooltip ripete l'`aria-label` del bottone che lo
 * contiene, e annunciarlo due volte è rumore. `aria-hidden` sul popup, quindi: è la parte
 * visiva dello stesso nome.
 *
 * Il genitore deve lasciar uscire il popup (`overflow` visibile) e stare sopra i pari
 * (`relative z-*`): un tooltip tagliato dal contenitore accanto è peggio di nessun tooltip.
 */
export function Tooltip({ label, side = "right", children, className }: TooltipProps) {
  return (
    <span className={cn("group/tt relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute z-[var(--z-toast)] whitespace-nowrap rounded-control bg-tooltip px-2 py-1 text-micro font-medium text-tooltip-fg opacity-0 shadow-soft transition-opacity duration-150",
          // Il ritardo è solo sull'ingresso: uscire deve essere immediato, o il popup resta
          // appeso mentre il puntatore è già altrove.
          "group-hover/tt:opacity-100 group-hover/tt:delay-200 group-focus-within/tt:opacity-100",
          side === "right"
            ? "left-full top-1/2 ml-2 -translate-y-1/2"
            : side === "bottom"
              ? // In testata non c'è spazio sopra il bottone: il popup esce sotto, verso il
                // contenuto, che è l'unico posto libero.
                "left-1/2 top-full mt-2 -translate-x-1/2"
              : "bottom-full left-1/2 mb-2 -translate-x-1/2",
        )}
      >
        {label}
      </span>
    </span>
  );
}
