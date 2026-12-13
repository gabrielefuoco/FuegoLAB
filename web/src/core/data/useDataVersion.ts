import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";

/**
 * `dataVersion`: un contatore che cambia quando qualcosa viene invalidato.
 *
 * Serve **ai widget**, che sono l'unico pezzo dell'app che non passa da React Query: uno
 * spec OpenUI chiama `Query()` e risolve **al mount**. Con il pannello sempre montato
 * (DESIGN.md: la chat non si smonta mai, le superfici si nascondono), tornare sulla
 * libreria non rimonta il widget, quindi non rilegge: si vedrebbe il dato di prima.
 *
 * Uso lato integrazione: la `dataVersion` va come `key` del renderer dei widget
 *
 *     <WidgetRenderer key={`widget-${artifact.id}-${dataVersion}`} … />
 *
 * Cambiando la `key` React rimonta il widget: il `Query()` riparte, il pannello **non**
 * si rimonta (la `key` è sul widget, non sulla superficie). Il contatore è fuori da React
 * (`useSyncExternalStore`): lo incrementa chi invalida, non un effetto.
 *
 * È un contatore di modulo, non uno stato in un provider: chi invalida sta a volte dentro
 * un modulo (`invalidation.ts`) e non ha un hook a disposizione.
 */
let version = 0;
const listeners = new Set<() => void>();

/** Legge il valore corrente. Stabile: è la `getSnapshot` di `useSyncExternalStore`. */
export function getDataVersion(): number {
  return version;
}

/** Fa avanzare il contatore: i widget montati si ridisegnano. */
export function bumpDataVersion(): number {
  version += 1;
  for (const listener of [...listeners]) listener();
  return version;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** La versione corrente dei dati, come valore reattivo. */
export function useDataVersion(): number {
  return useSyncExternalStore(subscribe, getDataVersion, getDataVersion);
}

/**
 * Lega il contatore alla cache di React Query: **ogni** invalidazione (anche quella
 * scritta a mano da un plugin) fa avanzare la versione, senza doversene ricordare.
 *
 * Da chiamare una volta, dove si crea il `QueryClient`:
 *
 *     bindQueryCacheToDataVersion(queryClient);
 *
 * `invalidateApp`/`invalidateDomain` chiamano `bumpDataVersion()` da soli, quindi senza
 * questo aggancio la versione si muove comunque; l'aggancio copre le invalidazioni
 * fatte con `queryClient.invalidateQueries(...)` dirette.
 */
export function bindQueryCacheToDataVersion(queryClient: QueryClient): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "invalidate") {
      bumpDataVersion();
    }
  });
}

/** Solo per i test: riporta il contatore a zero. */
export function resetDataVersionForTests(): void {
  version = 0;
  listeners.clear();
}
