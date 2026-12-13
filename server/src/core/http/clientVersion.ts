import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";
import type { MetricsRegistry } from "../observability/metrics";
import {
  CLIENT_VERSION_HEADER,
  MIN_SUPPORTED_CLIENT,
  clientVersionLabel,
  isClientVersionSupported,
  parseClientVersion,
} from "@fuegolab/shared/version";

/**
 * `X-Client-Version` su **ogni** richiesta di `/api/*` (ticket 157), letto e contato.
 *
 * Tre decisioni, tutte deliberate:
 *
 * 1. **Non rifiuta niente.** Un client sotto `MIN_SUPPORTED_CLIENT` passa lo stesso: il
 *    ticket chiede il conteggio, e rifiutare senza contare renderebbe impossibile sapere
 *    quando la soglia si può alzare. Il rifiuto (`426`) è una decisione futura, che si
 *    prende guardando `clients.byVersion` in `GET /api/metrics`.
 * 2. **Logga una volta per versione**, non una riga per richiesta: un client vecchio che
 *    insiste farebbe un log illeggibile, e la prima riga è già l'informazione ("c'è
 *    qualcuno a v0/v1 in giro"). Il conteggio esatto vive nelle metriche.
 * 3. **Un header assente vale 0 = «non dichiarata»**, non un `400`: un parser severo
 *    trasformerebbe un client vecchio in un errore, cioè nel problema che stiamo evitando.
 *
 * Sta **prima** di `requireAuth` nell'ordine delle rotte: così conta anche le richieste che
 * l'autenticazione respinge, che sono spesso quelle di un client rimasto indietro.
 */
export interface ClientVersionGuardOptions {
  /** Iniettabile nei test: la riga di log diventa un valore invece di uno stdout. */
  log?: (entry: Record<string, unknown>) => void;
  /** Iniettabile nei test: `ts` deterministico. */
  now?: () => number;
}

export function createClientVersionGuard(
  metrics: MetricsRegistry,
  options: ClientVersionGuardOptions = {},
): MiddlewareHandler<AppEnv> {
  const write = options.log ?? ((entry: Record<string, unknown>) => console.warn(JSON.stringify(entry)));
  const now = options.now ?? Date.now;
  const loggedVersions = new Set<number>();

  return async (c, next) => {
    const version = parseClientVersion(c.req.header(CLIENT_VERSION_HEADER));
    metrics.onClientVersion(version);

    if (!isClientVersionSupported(version) && !loggedVersions.has(version)) {
      loggedVersions.add(version);
      write({
        ts: new Date(now()).toISOString(),
        level: "warn",
        msg: "client sotto MIN_SUPPORTED_CLIENT (loggato, non rifiutato)",
        clientVersion: version,
        clientVersionLabel: clientVersionLabel(version),
        minSupported: MIN_SUPPORTED_CLIENT,
        path: c.req.path,
        hint: "il conteggio per versione è in GET /api/metrics → clients.byVersion",
      });
    }

    await next();
  };
}
