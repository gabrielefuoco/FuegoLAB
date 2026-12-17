import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";
import { jsonError } from "../http/errors";

/**
 * Quota oraria dell'automazione (ticket 151, regola 8).
 *
 * - **Le letture non consumano**: `GET`/`HEAD` passano sempre, altrimenti un cron che
 *   aspetta l'esito di un turno si mangerebbe la quota che serve a farlo partire.
 * - La chiave è il **token** (`api_tokens.id`), non l'utente: due script con due token
 *   diversi non si rubano la quota a vicenda.
 * - Finestra fissa di un'ora, in memoria del processo. Come il token bucket della chat non
 *   è uno store: al riavvio la quota riparte piena, e questo è un limite dichiarato, non
 *   un segreto (un rate limit che sopravvive al riavvio richiederebbe una tabella, che
 *   questo ticket non introduce).
 */
export interface AutomationQuotaOptions {
  /** Richieste/ora per token (default: da `AUTOMATION_REQUESTS_PER_HOUR`, 30). */
  limit: number;
  now?: () => Date;
  windowMs?: number;
}

interface QuotaBucket {
  windowStartMs: number;
  used: number;
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function createAutomationQuota(
  options: AutomationQuotaOptions,
): MiddlewareHandler<AppEnv> {
  const windowMs = options.windowMs ?? 60 * 60 * 1000;
  const limit = Math.max(1, Math.floor(options.limit));
  const buckets = new Map<string, QuotaBucket>();

  return async (c, next) => {
    if (READ_METHODS.has(c.req.method.toUpperCase())) {
      return next();
    }

    const key = c.get("tokenId") ?? c.get("user")?.id ?? "anonymous";
    const nowMs = (options.now?.() ?? new Date()).getTime();

    // Igiene: le finestre chiuse di chi non chiama più non crescono all'infinito.
    if (buckets.size > 1000) {
      for (const [bucketKey, bucket] of buckets) {
        if (nowMs - bucket.windowStartMs >= windowMs) buckets.delete(bucketKey);
      }
    }

    let bucket = buckets.get(key);
    if (!bucket || nowMs - bucket.windowStartMs >= windowMs) {
      bucket = { windowStartMs: nowMs, used: 0 };
      buckets.set(key, bucket);
    }

    if (bucket.used >= limit) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((bucket.windowStartMs + windowMs - nowMs) / 1000),
      );
      c.header("Retry-After", String(retryAfterSec));
      return jsonError(
        c,
        "RATE_LIMITED",
        `Quota di automazione esaurita (${limit} richieste/ora per token): le letture restano gratuite.`,
        429,
      );
    }

    // Si conta solo ciٍ che entra davvero: un 4xx di validazione (o un 404) non è una
    // richiesta riuscita e non deve mangiare la quota di uno script che sbaglia un campo.
    await next();
    if (c.res.status < 400) bucket.used += 1;
  };
}
