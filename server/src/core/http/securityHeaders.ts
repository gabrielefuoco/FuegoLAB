import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";

/**
 * Header di sicurezza di base (handoff accesso, §3.6).
 *
 * Scritti nel Core e non solo al bordo: così valgono anche su `127.0.0.1:3000`
 * e nei test. HSTS non è qui: il `.dev` è nella HSTS preload list, e un header
 * in più su un host che parla solo HTTPS non aggiunge nulla.
 */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("X-Frame-Options", "DENY");
  c.header("Content-Security-Policy", "frame-ancestors 'none'");
};
