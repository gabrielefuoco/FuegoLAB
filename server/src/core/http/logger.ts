import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";

/**
 * Il percorso di un webhook **è** un segreto (`/api/hooks/:routineId/:secret`): finire nei
 * log vorrebbe dire stamparlo su disco a ogni consegna. Si redige il segmento del segreto
 * prima di scrivere la riga, e la regola sta qui perché il logger è l'unico che vede tutti
 * i percorsi.
 */
export function redactLoggedPath(path: string): string {
  const match = /^(\/api\/hooks\/[^/]+)\/[^/]+(.*)$/.exec(path);
  if (match) return `${match[1]}/[redacted]${match[2]}`;
  return path;
}

export const requestLogger: MiddlewareHandler<AppEnv> = async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set("requestId", requestId);
  c.header("X-Request-Id", requestId);

  const startedAt = performance.now();

  try {
    await next();
  } finally {
    const ms = Math.round((performance.now() - startedAt) * 100) / 100;
    const user = c.get("user");

    try {
      c.res.headers.set("X-Request-Id", requestId);
    } catch {
      // Alcune Response (es. immutabili) non consentono mutazione diretta degli header.
    }

    const logEntry: Record<string, unknown> = {
      ts: new Date().toISOString(),
      requestId,
      method: c.req.method,
      path: redactLoggedPath(c.req.path),
      status: c.res.status,
      ms,
    };

    if (user?.id) {
      logEntry.userId = user.id;
    }

    console.log(JSON.stringify(logEntry));
  }
};
