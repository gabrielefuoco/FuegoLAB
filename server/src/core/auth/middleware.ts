import type { MiddlewareHandler } from "hono";
import { jsonError } from "../http/errors";
import { auth } from "./auth";
import type { AppEnv } from "./types";

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await auth.api.getSession({
    headers: c.req.raw.headers,
  });

  if (!session) {
    return jsonError(c, "UNAUTHENTICATED", "Autenticazione richiesta", 401);
  }

  c.set("user", session.user);
  await next();
};
