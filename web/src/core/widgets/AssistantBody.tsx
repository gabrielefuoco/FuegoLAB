import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { Pin } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, Tooltip } from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { WidgetRenderer, WidgetSkeleton } from "./WidgetRenderer";
import { WidgetShell } from "./WidgetShell";
import { splitFences } from "./splitFences";
import type { WidgetAction } from "./types";
import type { WidgetToolProvider } from "./toolProvider";

const Markdown = lazy(() => import("@/core/markdown/Markdown"));

/**
 * Il corpo di una risposta dell'assistente: **testo e widget**, nell'ordine in cui il
 * modello li ha scritti.
 *
 * Regola di DESIGN.md → «Due stati di cornice»: il widget occupa la superficie (colonna
 * piena), la prosa resta a misura di lettura (72ch). La cornice del messaggio — sfondo,
 * ombra, padding — la decide chi ci chiama, perché dipende da cosa contiene il messaggio.
 */
export interface AssistantBodyProps {
  text: string;
  isStreaming?: boolean;
  onAction?: (action: WidgetAction) => void;
  /** Chiamato quando un widget non parsa: di solito invia un turno di riparazione. */
  onRepair?: (error: string) => void;
  /**
   * Auto-riparazione silenziosa: chiamato al primo errore del blocco chiuso. Se ritorna
   * `true`, l'errore viene nascosto e il widget mostra uno stato neutro di attesa.
   */
  onAutoRepair?: (error: string) => boolean;
  /** Segnala un widget disegnato senza errori (azzera il budget di auto-riparazione). */
  onWidgetSuccess?: () => void;
  /** Fissa il widget negli artefatti dell app. Assente = nessun pulsante. */
  onPin?: (spec: string) => void;
  /** Sorgenti dati delle `Query(...)`: si costruiscono in `toolProvider.ts`. */
  toolProvider?: WidgetToolProvider;
}

/**
 * Fallback del chunk markdown: **mai il testo grezzo**.
 *
 * Prima qui c'era `<div className="whitespace-pre-wrap">{value}</div>`: alla prima risposta
 * di una sessione si vedeva il markdown non renderizzato (con i `#`, gli asterischi, le
 * fence) per il tempo del download del chunk. Ora lo spazio del testo è tenuto da righe
 * skeleton della stessa misura della colonna di lettura, così non c'è salto di layout
 * quando il markdown arriva. La scelta vale per **tutto** il testo, blocchi di codice
 * compresi: nessun contenuto mostra il grezzo mentre il modulo carica (ticket 225).
 */
export function MarkdownFallback({ text }: { text: string }) {
  // 2–6 righe in base a quanto è lungo il testo: la forma ricorda quella che arriverà.
  // `text` serve **solo** a dimensionare le righe: non viene mai stampato.
  const rows = Math.min(6, Math.max(2, Math.ceil(text.length / 90)));
  return (
    <div role="status" aria-label={t("common.loading")}>
      <div className="space-y-2" aria-hidden="true">
        <Skeleton className="h-4 w-1/2 rounded-control" />
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton
            key={index}
            className={`h-3.5 rounded-control ${index === rows - 1 ? "w-2/3" : "w-full"}`}
          />
        ))}
      </div>
    </div>
  );
}

function MarkdownPart({ value }: { value: string }) {
  return (
    <div>
      <Suspense fallback={<MarkdownFallback text={value} />}>
        <Markdown source={value} />
      </Suspense>
    </div>
  );
}

/**
 * Un widget con il suo fallback. Se il programma non parsa, prova prima la riparazione
 * silenziosa (`onAutoRepair`); se non è presa in carico, la persona vede **il testo
 * che l'agente ha scritto** più l'errore e un "Riprova": mai uno schermo vuoto.
 */
export function WidgetPart({
  spec,
  closed,
  isStreaming,
  onAction,
  onRepair,
  onAutoRepair,
  onWidgetSuccess,
  onPin,
  toolProvider,
}: {
  spec: string;
  /** Il blocco è chiuso? Se no è ancora in streaming. */
  closed: boolean;
  isStreaming?: boolean;
  onAction?: (action: WidgetAction) => void;
  onRepair?: (error: string) => void;
  onAutoRepair?: (error: string) => boolean;
  onWidgetSuccess?: () => void;
  onPin?: (spec: string) => void;
  toolProvider?: WidgetToolProvider;
}) {
  const [errorState, setErrorState] = useState<{ spec: string; message: string } | null>(null);
  const [fixingSpec, setFixingSpec] = useState<string | null>(null);
  // StrictMode esegue due volte effetti e callback: si tenta l'auto-riparazione al massimo una volta per spec.
  const attemptedResultRef = useRef<{ spec: string; taken: boolean } | null>(null);

  const error = errorState?.spec === spec ? errorState.message : null;
  const autoFixing = fixingSpec === spec;

  const handleParseError = useCallback(
    (err: string) => {
      if (closed && onAutoRepair) {
        if (attemptedResultRef.current?.spec !== spec) {
          const taken = onAutoRepair(err);
          attemptedResultRef.current = { spec, taken };
        }
        if (attemptedResultRef.current.taken) {
          setErrorState(null);
          setFixingSpec(spec);
          return;
        }
      }
      setFixingSpec(null);
      setErrorState({ spec, message: err });
    },
    [closed, onAutoRepair, spec],
  );

  // Finché il blocco non si chiude non si disegna: un programma a metà produce errori
  // che poi si «aggiustano da soli», e la persona vede un widget che si rompe e rinasce.
  if (!closed) {
    return <WidgetSkeleton label={t("widget.preparing")} framed />;
  }

  if (autoFixing) {
    return <WidgetSkeleton label={t("widget.fixing")} framed />;
  }

  if (error) {
    return (
      <div className="space-y-2">
        <p className="text-meta text-danger">
          {t("widget.renderError", { error: String(error) })}
        </p>
        <pre className="scroll-slim max-h-56 overflow-auto rounded-control bg-elevated px-3 py-2 text-micro text-muted">
          {spec}
        </pre>
        {onRepair ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setErrorState(null);
              onRepair(error);
            }}
          >
            {t("widget.retry")}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <WidgetShell variant="message" className="group/widget">
      {onPin ? (
        // Fissare è un gesto deliberato: presente ma discreto, come la copia dei messaggi.
        <Tooltip label={t("widget.pinTitle")} side="top">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onPin(spec)}
            aria-label={t("widget.pinAria")}
            className="tap-actions absolute right-2 top-2 z-10 text-micro"
            leadingIcon={<Pin className="h-3 w-3" aria-hidden />}
          >
            {t("widget.pin")}
          </Button>
        </Tooltip>
      ) : null}
      <WidgetRenderer
        response={spec}
        isStreaming={isStreaming ?? false}
        onParseError={handleParseError}
        {...(onWidgetSuccess ? { onParseSuccess: onWidgetSuccess } : {})}
        {...(onAction ? { onAction } : {})}
        {...(toolProvider ? { toolProvider } : {})}
      />
    </WidgetShell>
  );
}

export function AssistantBody({
  text,
  isStreaming,
  onAction,
  onRepair,
  onAutoRepair,
  onWidgetSuccess,
  onPin,
  toolProvider,
}: AssistantBodyProps) {
  const segments = useMemo(() => splitFences(text), [text]);

  // Il caso normale — tutta prosa — non deve pagare nemmeno un contenitore in più.
  if (segments.length === 0) return null;
  if (segments.length === 1 && segments[0]!.kind === "text") {
    return (
      <div className="max-w-[var(--reading-column)]">
        <MarkdownPart value={segments[0]!.value} />
      </div>
    );
  }

  // La prosa ha un cap (68ch), il widget no: la colonna che li contiene è già centrata e larga
  // 832 px, quindi il cap non lascia «mezzo schermo vuoto» — è il bordo destro della colonna.
  return (
    <div className="min-w-0 space-y-3">
      {segments.map((segment, index) =>
        segment.kind === "text" ? (
          // La prosa si ferma alla misura di lettura, il widget prende la colonna: due misure,
          // un solo asse (il bordo sinistro è lo stesso).
          <div key={`t-${index}`} className="max-w-[var(--reading-column)]">
            <MarkdownPart value={segment.value} />
          </div>
        ) : (
          <WidgetPart
            key={`w-${index}`}
            spec={segment.value}
            closed={segment.closed}
            isStreaming={isStreaming}
            {...(onAction ? { onAction } : {})}
            {...(onRepair ? { onRepair } : {})}
            {...(onAutoRepair ? { onAutoRepair } : {})}
            {...(onWidgetSuccess ? { onWidgetSuccess } : {})}
            {...(onPin && segment.closed && !isStreaming ? { onPin } : {})}
            {...(toolProvider ? { toolProvider } : {})}
          />
        ),
      )}
    </div>
  );
}
