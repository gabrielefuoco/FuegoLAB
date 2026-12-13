import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";
import { jsonError } from "../http/errors";

/**
 * Porta locale per gli script (ticket 151) — **le difese prima del token**.
 *
 * Ordine, e non è negoziabile:
 *
 * 1. `AUTOMATION=off` → `404`, come se la rotta non esistesse (default: il prodotto non
 *    cambia, nessun documento pubblicizza la porta).
 * 2. `Origin` presente, o `Host` diverso da `127.0.0.1:<porta>` (più gli host in
 *    `TRUSTED_ORIGINS`, per il deploy remoto) → `403` **senza leggere l'header
 *    Authorization**. È la difesa dal DNS rebinding: su un listener loopback l'unico
 *    attacco che conta è una pagina web che fa risolvere il proprio dominio su
 *    127.0.0.1, e in quel caso il browser manda `Origin` e un `Host` che non è il nostro.
 * 3. Corpo dichiarato > 32 KiB → `413`, sempre prima di toccare il token.
 *
 * Il token non viene mai letto in questo file: chi risponde `403` non ha ancora visto una
 * credenziale, quindi non può finirci nei log di un errore sbagliato.
 */

/** Tetto al corpo di una richiesta di automazione (ticket 151, regola 8). */
export const MAX_AUTOMATION_BODY_BYTES = 32 * 1024;

/** Host ammessi: il loopback sulla nostra porta, più gli host dichiarati fidati. */
export function allowedAutomationHosts(options: {
  port: number;
  trustedOrigins?: readonly string[];
}): string[] {
  const hosts = new Set<string>([`127.0.0.1:${options.port}`]);
  for (const origin of options.trustedOrigins ?? []) {
    try {
      hosts.add(new URL(origin).host.toLowerCase());
    } catch {
      // Una voce non parsabile non deve aprire niente: si ignora.
    }
  }
  return [...hosts];
}

export interface AutomationGuardOptions {
  enabled: boolean;
  port: number;
  trustedOrigins?: readonly string[];
  maxBodyBytes?: number;
}

export function createAutomationGuard(
  options: AutomationGuardOptions,
): MiddlewareHandler<AppEnv> {
  const allowedHosts = allowedAutomationHosts(options);
  const maxBodyBytes = options.maxBodyBytes ?? MAX_AUTOMATION_BODY_BYTES;

  return async (c, next) => {
    if (!options.enabled) {
      return jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404);
    }

    // Regola 3: niente Origin, e Host esattamente il nostro. Prima del token.
    if (c.req.header("origin") !== undefined) {
      return jsonError(
        c,
        "FORBIDDEN",
        "Origine non ammessa per l'automazione locale",
        403,
      );
    }
    const host = (c.req.header("host") ?? "").trim().toLowerCase();
    if (!host || !allowedHosts.includes(host)) {
      return jsonError(
        c,
        "FORBIDDEN",
        "Host non ammesso per l'automazione locale",
        403,
      );
    }

    // Regola 8: un corpo enorme non deve nemmeno arrivare all'handler.
    const declaredBytes = Number(c.req.header("content-length") ?? "");
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBodyBytes) {
      return jsonError(
        c,
        "VALIDATION",
        `Payload troppo grande (massimo ${maxBodyBytes} byte)`,
        413,
      );
    }

    await next();
  };
}
