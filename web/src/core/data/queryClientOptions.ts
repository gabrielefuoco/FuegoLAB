import type { DefaultOptions } from "@tanstack/react-query";

/**
 * La freschezza dei dati, in un posto solo.
 *
 * Una regola sola (DESIGN.md → «Fluido e aggiornato»): *una superficie si rilegge quando
 * diventa visibile*. Qui ci sono i tre pezzi che la rendono vera:
 *
 * - `staleTime: 0` — i dati volatili sono **sempre** da rileggere. Non c'è un intervallo
 *   scelto a caso: chi decide quando i dati sono vecchi è l'invalidazione dopo una
 *   mutazione, non il passare del tempo.
 * - `refetchOnWindowFocus: true` — tornare sulla finestra (reload, cambio scheda, app
 *   riaperta sul telefono) rilegge. È il caso che l'app sbagliava di più: prima era
 *   `false`, quindi si vedevano i dati di dieci minuti fa.
 * - `retry: 1` — un errore di rete transitorio non deve lasciare la superficie vuota.
 *
 * Le opzioni sono esportate **anche singolarmente** (`volatileQueryOptions`) perché i
 * singoli `useQuery` le riusino: così il comportamento non dipende da un aggancio
 * dimenticato in `App.tsx` (vedi in fondo).
 */
export const volatileQueryOptions = {
  staleTime: 0,
  retry: 1,
  refetchOnWindowFocus: true,
} as const;

/**
 * Catalogo che non cambia mentre l'app è aperta (esercizi, template, alimenti di base):
 * si rilegge quando qualcuno lo invalida, non a ogni ritorno sulla finestra. Un catalogo
 * da 900 righe riletto a ogni focus è traffico che non serve a nessuno.
 */
export const catalogQueryOptions = {
  staleTime: 5 * 60_000,
  retry: 1,
  refetchOnWindowFocus: false,
} as const;

/** I default del client. Vedi il commento in testa per l'aggancio. */
export const queryClientOptions: DefaultOptions = {
  queries: { ...volatileQueryOptions },
  mutations: { retry: 0 },
};

/*
 * Aggancio (una riga in `web/src/App.tsx`, quando l'altro lavoro sulla cornice è dentro):
 *
 *   import { queryClientOptions } from "@/core/data";
 *   const queryClient = new QueryClient({ defaultOptions: queryClientOptions });
 *
 * `volatileQueryOptions` è già sparso dentro i `useQuery` di questo lavoro, quindi il
 * comportamento è quello nuovo **anche senza** toccare `App.tsx`: l'aggancio serve a
 * coprire le query che verranno scritte dopo.
 */
