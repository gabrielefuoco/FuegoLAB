import type { PluginUiQuery } from "@fuegolab/shared/plugin";
import { readErrorMessage } from "@/core/http/errorMessage";

/**
 * Le sorgenti dati dei widget: **l'unico posto** in cui si costruisce la mappa
 * `nome query → fetch`.
 *
 * Regola (DESIGN.md → «Scritture e letture»): il plugin dichiara la sorgente, il modello
 * compone. Il nome che compare nello spec (`Query("library", {})`) non è un URL: è una
 * chiave che il core risolve qui, su una rotta che il plugin ha dichiarato in
 * `capabilities.ui.queries` (e che la validazione obbliga a stare in un suo `routePrefix`).
 * Il modello non può quindi inventare una destinazione.
 *
 * Il percorso finale è `apiBase` + rotta (`/api` + `/books`): le rotte dei plugin sono
 * montate sotto `/api` dal core.
 */
export type WidgetToolProvider = Record<
  string,
  (args: Record<string, unknown>) => Promise<unknown>
>;

export interface BuildToolProviderOptions {
  /** Prefisso delle rotte API: `/api` nel browser (default). */
  apiBase?: string;
  /**
   * `routePrefix` del plugin. Serve per le rotte scritte **relative** al prefisso
   * (`/recent` → `/api/studio/recent`); una rotta già prefissata (`/books`) si usa com'è.
   */
  routePrefix?: string | readonly string[];
  fetchImpl?: typeof fetch;
}

/** `/books` + `/books` → `/api/books`; `/recent` + `/studio` → `/api/studio/recent`. */
export function queryUrl(
  route: string,
  args: Record<string, unknown> = {},
  options: { apiBase?: string; routePrefix?: string | readonly string[] } = {},
): string {
  const apiBase = options.apiBase ?? "/api";
  const prefissi =
    options.routePrefix === undefined
      ? []
      : typeof options.routePrefix === "string"
        ? [options.routePrefix]
        : [...options.routePrefix];

  // Due forme, entrambe ammesse dalla validazione (la rotta deve comunque stare in un
  // `routePrefix` del plugin): `/books` è già la rotta montata, `/recent` è relativa al
  // prefisso principale. Senza questa distinzione, `/books` diventerebbe `/books/books`.
  const giaPrefissata = prefissi.some(
    (prefisso) => route === prefisso || route.startsWith(`${prefisso}/`),
  );
  const percorso = giaPrefissata
    ? route
    : `${prefissi[0] ?? ""}/${route.replace(/^\/+/, "")}`;

  const assoluto = /^https?:/i.test(apiBase);
  const url = new URL(
    `${apiBase}${percorso.startsWith("/") ? percorso : `/${percorso}`}`,
    // Base fittizia: serve solo a costruire e serializzare i parametri.
    "http://localhost",
  );

  // Solo valori semplici diventano parametri: gli argomenti composti li filtra il server.
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      url.searchParams.set(key, String(value));
    }
  }

  return assoluto ? url.href : `${url.pathname}${url.search}`;
}

/**
 * `{ [nomeQuery]: async (args) => dati }`, la forma che il campo `toolProvider` del
 * renderer OpenUI si aspetta. `undefined` quando il plugin non dichiara sorgenti: nessun
 * `toolProvider` passato al renderer, nessun `Query()` risolvibile.
 */
export function buildToolProvider(
  queries: readonly PluginUiQuery[] | undefined,
  options: BuildToolProviderOptions = {},
): WidgetToolProvider | undefined {
  if (!queries || queries.length === 0) return undefined;

  const doFetch = options.fetchImpl ?? fetch;
  const provider: WidgetToolProvider = {};

  for (const query of queries) {
    provider[query.name] = async (args = {}) => {
      const url = queryUrl(query.route, args, options);
      // `credentials: include`: la rotta risponde per l'utente loggato (cookie di sessione).
      const res = await doFetch(url, {
        credentials: "include",
        headers: { accept: "application/json" },
      });
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, `Sorgente «${query.name}» non disponibile`));
      }
      return res.json();
    };
  }

  return provider;
}
