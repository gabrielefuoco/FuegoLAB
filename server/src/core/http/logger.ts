import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";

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
      path: c.req.path,
      status: c.res.status,
      ms,
    };

    if (user?.id) {
      logEntry.userId = user.id;
    }

    console.log(JSON.stringify(logEntry));
  }
};
