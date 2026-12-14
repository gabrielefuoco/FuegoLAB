import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../cn";

/**
 * `Trace`: la ricetta di shadcn/ui per una sequenza di passi (pensieri, chiamate strumento,
 * errori), portata sui nostri token.
 *
 * Perché prenderla: la semantica di una traccia è più difficile di quanto sembri — `TraceLine`
 * da sola è testo e non un tab stop; diventa un bottone solo dentro un trigger, e la riga di
 * stato deve dire *cosa sta succedendo* a parole (`Running …` / `Failed to …`), non solo con un
 * colore e uno spinner. Sono le regole che il nostro `StepsBlock` aveva a metà.
 *
 * Cosa **non** è: un secondo design system. Nessun colore letterale, nessuna ombra nuova: solo
 * `text-meta`, `text-secondary`, `accent`, `danger`, `bg-elevated`.
 *
 * Riferimento: ui.shadcn.com/docs/components/base/trace
 */

export function Trace({ className, children, ...rest }: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cn("flex flex-col gap-0.5", className)} {...rest}>
      {children}
    </div>
  );
}

export interface TraceLineProps extends ComponentPropsWithoutRef<"span"> {
  /** `running` = in corso (spinner), `error` = fallito. Assente = riuscito. */
  status?: "running" | "error";
}

/**
 * Una riga della traccia. Da sola è uno `span` (testo, non tab stop); dentro un trigger diventa
 * il bottone, e prende `aria-expanded` da lui.
 */
export function TraceLine({ status, className, children, ...rest }: TraceLineProps) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-2 py-1 text-meta text-secondary",
        status === "error" && "text-danger",
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}

/** L'icona della riga: nascosta alle tecnologie assistive — il nome è il titolo. */
export function TraceIcon({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span aria-hidden="true" className={cn("shrink-0 text-muted", className)}>
      {children}
    </span>
  );
}

export function TraceTitle({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn("min-w-0 flex-1 truncate", className)}>{children}</span>;
}

export function TraceDescription({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <span className={cn("min-w-0 text-micro text-muted", className)}>{children}</span>;
}
