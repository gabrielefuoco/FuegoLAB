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
  // CSP completa, per ora **solo in report-only** (handoff accesso, §3.6): la PWA non la
  // subisce ancora, il browser manda solo le violazioni in console. Serve a vedere cosa
  // carica davvero (iframe YouTube, anteprime `i.ytimg.com`, push) prima di renderla
  // enforcing — una CSP sbagliata rompe l'app in silenzio.
  c.header("Content-Security-Policy-Report-Only", CSP_REPORT_ONLY);
};

/**
 * Policy da promuovere a enforcing dopo che il report-only è rimasto pulito per un po'.
 * Nessuna origine esterna oltre a quelle che la PWA usa davvero: iframe
 * `youtube-nocookie`, anteprime YouTube. Niente Google Fonts né Maps JS (verificato nel
 * sorgente di `web/`).
 */
export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://i.ytimg.com",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src https://www.youtube-nocookie.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
