import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import type { PiSessionHost } from "../pi/sessionHost";
import type { CoreMetricsSnapshot, MetricsRegistry } from "./metrics";

export interface MetricsRoutesDeps {
  metrics: MetricsRegistry;
  /** Da qui arrivano i turni attivi e il tetto (`maxConcurrentTurns`). */
  sessionHost?: Pick<PiSessionHost, "getActiveTurnCount"> & {
    readonly maxConcurrentTurns: number;
  };
  /** Iniettabile nei test: `uptimeSec` e `perMinuteLast5m` devono essere deterministici. */
  now?: () => number;
}

/**
 * `GET /api/metrics` — snapshot delle metriche del Core (ticket 138).
 *
 * È montata nel router protetto: la sessione (cookie) o un token API con lo scope
 * richiesto bastano. Nel progetto **non esiste un ruolo admin**, quindi "qualsiasi utente
 * autenticato" è la regola: i numeri sono aggregati di processo, non dati di un utente,
 * e senza credenziali si risponde `401` (fatto dal `requireAuth` a monte).
 *
 * Le metriche vivono in memoria: dopo un riavvio ripartono da zero. Non è uno storico.
 */
export function createMetricsRoutes(
  deps: MetricsRoutesDeps,
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get("/metrics", (c) => {
    const snapshot: CoreMetricsSnapshot = deps.metrics.snapshot(
      {
        activeTurns: deps.sessionHost?.getActiveTurnCount() ?? 0,
        maxTurns: deps.sessionHost?.maxConcurrentTurns ?? 0,
      },
      deps.now?.(),
    );
    return c.json(snapshot);
  });

  return router;
}
