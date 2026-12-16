import { lazy, Suspense } from "react";
import type { ActionEvent } from "@openuidev/react-lang";
import type { WidgetAction } from "./types";
import type { WidgetToolProvider } from "./toolProvider";
import { cn } from "@/core/ui/cn";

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

function WidgetFallback() {
  return (
    <div className="space-y-2" aria-hidden>
      <div className="h-4 w-1/3 animate-pulse rounded-pill bg-elevated" />
      <div className="h-24 w-full animate-pulse rounded-card bg-elevated" />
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
      <Suspense fallback={<WidgetFallback />}>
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
