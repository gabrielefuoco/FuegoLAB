import { lazy, Suspense } from "react";
import type { ActionEvent } from "@openuidev/react-lang";
import type { WidgetAction } from "./types";
import type { WidgetToolProvider } from "./toolProvider";
import { cn } from "@/core/ui/cn";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { t } from "@/core/i18n/strings.it";

/**
 * Confine con OpenUI: **questo è l'unico file che la shell deve conoscere**.
 *
 * Il renderer vero (e con lui i 60+ componenti) sta in un chunk caricato solo
 * quando serve: senza questo confine, React + `@openuidev/react-ui` entrerebbero
 * nel bundle d'ingresso dell'app.
 *
 * Se il pacchetto viene sostituito, si riscrive questo file e `OpenUIRenderer`;
 * nient'altro nella shell importa `@openuidev/*`.
 */
const OpenUIRenderer = lazy(() => import("./OpenUIRenderer"));

export interface WidgetRendererProps {
  /** Programma in OpenUI Lang accumulato finora. */
  response: string;
  isStreaming?: boolean;
  /** La shell riceve un tipo nostro: `@openuidev/*` resta dentro OpenUIRenderer. */
  onAction?: (event: WidgetAction) => void;
  /** Diagnostica: l'errore di parse più il testo grezzo, invece di uno schermo vuoto. */
  onParseError?: (message: string) => void;
  /** Segnala che lo spec è stato parsato senza errori a stream concluso. */
  onParseSuccess?: () => void;
  /**
   * Sorgenti dati delle `Query(...)` dello spec: `{ nome: async (args) => dati }`.
   * Si costruisce **solo** in `toolProvider.ts`. Assente = nessuna query risolvibile.
   */
  toolProvider?: WidgetToolProvider;
  className?: string;
}

export interface WidgetSkeletonProps {
  /** Messaggio di stato mentre il widget si prepara o si ripara. */
  label?: string;
  /** Disegna la card del widget prima che il renderer prenda la superficie. */
  framed?: boolean;
  className?: string;
}

/**
 * Scheletro unico per widget in caricamento, preparazione o riparazione:
 * evita di duplicare placeholder fra `AssistantBody` e `WidgetRenderer`.
 */
export function WidgetSkeleton({
  label,
  framed = false,
  className,
}: WidgetSkeletonProps) {
  if (framed) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={cn(
          "space-y-2 rounded-card bg-surface p-4 shadow-soft",
          className,
        )}
      >
        <Skeleton className="h-3 w-24 rounded-control" />
        <Skeleton className="h-16 w-full" />
        {label ? <p className="text-micro text-muted">{label}</p> : null}
      </div>
    );
  }

  // Senza etichetta resta un segnaposto muto (riempitivo); con la label è uno stato
  // annunciato: è quello che il fallback del `lazy` in `WidgetRenderer` usa (ticket 225),
  // così il primo widget di una sessione dice «preparazione» anche mentre arriva il chunk.
  if (label) {
    return (
      <div role="status" aria-live="polite" className={cn("space-y-2", className)}>
        <Skeleton className="h-4 w-1/3 rounded-control" />
        <Skeleton className="h-24 w-full rounded-card" />
        <p className="text-micro text-muted">{label}</p>
      </div>
    );
  }

  return (
    <div className={cn("space-y-2", className)} aria-hidden="true">
      <Skeleton className="h-4 w-1/3 rounded-control" />
      <Skeleton className="h-24 w-full rounded-card" />
    </div>
  );
}

/**
 * Un widget generato. Mentre carica mostra uno scheletro con le stesse forme del
 * contenuto (nessun salto di layout), e non occupa spazio se non c'è nulla da
 * mostrare.
 */
export function WidgetRenderer({
  response,
  isStreaming = false,
  onAction,
  onParseError,
  onParseSuccess,
  toolProvider,
  className,
}: WidgetRendererProps) {
  if (!response.trim()) return null;

  return (
    <div className={cn("min-w-0", className)}>
      <Suspense fallback={<WidgetSkeleton label={t("widget.preparing")} />}>
        <OpenUIRenderer
          response={response}
          isStreaming={isStreaming}
          {...(onAction ? { onAction: (event: ActionEvent) => onAction(event as WidgetAction) } : {})}
          {...(onParseError ? { onParseError } : {})}
          {...(onParseSuccess ? { onParseSuccess } : {})}
          {...(toolProvider ? { toolProvider } : {})}
        />
      </Suspense>
    </div>
  );
}
