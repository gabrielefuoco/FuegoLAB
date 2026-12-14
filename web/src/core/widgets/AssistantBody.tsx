import { lazy, Suspense, useMemo, useState } from "react";
import { Pin } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button } from "@/core/ui";
import { WidgetRenderer } from "./WidgetRenderer";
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
  /** Fissa il widget negli artefatti dell app. Assente = nessun pulsante. */
  onPin?: (spec: string) => void;
  /** Sorgenti dati delle `Query(...)`: si costruiscono in `toolProvider.ts`. */
  toolProvider?: WidgetToolProvider;
}

function MarkdownPart({ value }: { value: string }) {
  return (
    <div>
      <Suspense fallback={<div className="whitespace-pre-wrap">{value}</div>}>
        <Markdown source={value} />
      </Suspense>
    </div>
  );
}

/**
 * Un widget con il suo fallback. Se il programma non parsa, la persona vede **il testo
 * che l'agente ha scritto** più l'errore e un "Riprova": mai uno schermo vuoto.
 */
function WidgetPart({
  spec,
  closed,
  isStreaming,
  onAction,
  onRepair,
  onPin,
  toolProvider,
}: {
  spec: string;
  /** Il blocco è chiuso? Se no è ancora in streaming. */
  closed: boolean;
  isStreaming?: boolean;
  onAction?: (action: WidgetAction) => void;
  onRepair?: (error: string) => void;
  onPin?: (spec: string) => void;
  toolProvider?: WidgetToolProvider;
}) {
  const [error, setError] = useState<string | null>(null);

  // Finché il blocco non si chiude non si disegna: un programma a metà produce errori
  // che poi si «aggiustano da soli», e la persona vede un widget che si rompe e rinasce.
  if (!closed) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="space-y-2 rounded-card bg-surface p-4 shadow-soft"
      >
        <div className="h-3 w-24 animate-pulse rounded-pill bg-elevated" />
        <div className="h-16 w-full animate-pulse rounded-control bg-elevated" />
        <p className="text-micro text-muted">{t("widget.preparing")}</p>
      </div>
    );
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
              setError(null);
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
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onPin(spec)}
          title={t("widget.pinTitle")}
          aria-label={t("widget.pinAria")}
          className="tap-actions absolute right-2 top-2 z-10 text-micro"
          leadingIcon={<Pin className="h-3 w-3" aria-hidden />}
        >
          {t("widget.pin")}
        </Button>
      ) : null}
      <WidgetRenderer
        response={spec}
        isStreaming={isStreaming ?? false}
        onParseError={setError}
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
            {...(onPin && segment.closed && !isStreaming ? { onPin } : {})}
            {...(toolProvider ? { toolProvider } : {})}
          />
        ),
      )}
    </div>
  );
}
