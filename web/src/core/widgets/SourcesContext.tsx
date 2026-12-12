import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type { WidgetToolProvider } from "./toolProvider";

/**
 * Le sorgenti dati dei widget, disponibili a **qualsiasi** widget disegnato dentro la
 * cornice — comprese le anteprime dentro una card HITL.
 *
 * Perché un contesto e non una prop: il renderer HITL (`HitlRendererEntry.CardBody`) ha
 * una firma chiusa (`action`, `draft`, `onDraftChange`, `disabled`) che non può portarsi
 * dietro le sorgenti senza toccare ogni renderer dei plugin. Il contesto lo fornisce chi
 * le sorgenti le ha già costruite (`AppWorkspace`), e chi disegna se le prende.
 *
 * Assente = nessuna sorgente dichiarata: il widget non risolve `Query(...)` e mostra lo
 * stato «dati non disponibili», che è l'informazione giusta.
 */
const WidgetSourcesContext = createContext<WidgetToolProvider | undefined>(undefined);

export function WidgetSourcesProvider({
  value,
  children,
}: {
  value: WidgetToolProvider | undefined;
  children: ReactNode;
}) {
  return (
    <WidgetSourcesContext.Provider value={value}>
      {children}
    </WidgetSourcesContext.Provider>
  );
}

export function useWidgetSources(): WidgetToolProvider | undefined {
  return useContext(WidgetSourcesContext);
}
