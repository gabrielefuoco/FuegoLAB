import { createHash } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../auth/types";
import { jsonError } from "./errors";

/**
 * Difese sul bordo dell'autenticazione (handoff accesso, §3.3–§3.4).
 *
 * Con `lab.gabrielefuoco.dev` pubblico e senza 2FA, il throttle è l'unica difesa
 * contro il brute force: non riusa `createUserTokenBucketLimiter` (che chiave su
 * `user?.id ?? "anonymous"`, cioè un secchio solo per tutti i login anonimi) ma
 * conta **per IP del bordo Cloudflare** e **per email**.
 */

export const AUTH_FAILURE_LIMIT = 10;
/**
 * Per email il tetto è più alto di quello per IP: il limite stretto sull'IP
 * ferma il brute force da una macchina sola, quello sull'email ferma
 * l'attacco distribuito (un tentativo da mille IP diversi) senza bloccare il
 * proprietario che riprova da un hotspot.
 */
export const AUTH_EMAIL_FAILURE_LIMIT = 20;
export const AUTH_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const SIGNUP_LIMIT_PER_WINDOW = 1;
export const SIGNUP_WINDOW_MS = 15 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 12;

const MAX_TRACKED_KEYS = 5000;
const SIGN_IN_PREFIX = "/api/auth/sign-in";
const SIGN_UP_PREFIX = "/api/auth/sign-up";
const PASSWORD_POLICY_PATHS = [
  SIGN_UP_PREFIX,
  "/api/auth/change-password",
  "/api/auth/set-password",
];

/**
 * Password comuni e frammenti che le rendono indovinabili. Lista locale: il
 * server è a un utente e senza 2FA, quindi la policy sta qui e non in un
 * servizio esterno (nessun dato esce).
 */
const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password12",
  "password123",
  "password1234",
  "passw0rd",
  "123456",
  "1234567",
  "12345678",
  "123456789",
  "1234567890",
  "111111",
  "000000",
  "123123",
  "qwerty",
  "qwerty123",
  "abc123",
  "iloveyou",
  "admin",
  "administrator",
  "letmein",
  "welcome",
  "welcome1",
  "monkey",
  "dragon",
  "sunshine",
  "princess",
  "football",
  "baseball",
  "superman",
  "trustno1",
  "master",
  "shadow",
  "michael",
  "jennifer",
  "jordan",
  "harley",
  "ranger",
  "buster",
  "soccer",
  "hockey",
  "killer",
  "george",
  "robert",
  "matthew",
  "daniel",
  "andrew",
  "joshua",
  "amanda",
  "ashley",
  "nicole",
  "cameron",
  "matrix",
  "freedom",
  "whatever",
  "qazwsx",
  "zaq12wsx",
  "starwars",
  "computer",
  "internet",
  "samsung",
  "google",
  "changeme",
  "change-me",
  "default",
  "secret",
  "test1234",
  "permesso",
  "ciao1234",
]);

/** Frammenti vietati ovunque nella password (case-insensitive). */
const FORBIDDEN_FRAGMENTS = [
  "123456",
  "qwerty",
  "abc123",
  "iloveyou",
  "letmein",
  "welcome",
  "admin",
  "changeme",
];

export interface AuthThrottleOptions {
  enabled?: boolean;
  failureLimit?: number;
  emailFailureLimit?: number;
  failureWindowMs?: number;
  signupLimit?: number;
  signupWindowMs?: number;
  now?: () => number;
  /** Riga di audit (IP + email hash + timestamp, mai password né codici). */
  logLine?: (line: string) => void;
}

export interface PasswordPolicyOptions {
  enabled?: boolean;
  minLength?: number;
}

/** Email normalizzata e irriconoscibile nei log (solo hash breve). */
export function hashEmailForLog(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase(), "utf8").digest("hex").slice(0, 12);
}

/**
 * IP client: **solo** `CF-Connecting-IP`, l'header che il bordo Cloudflare
 * scrive e che il client non può falsificare su questo percorso (l'origine è su
 * loopback). Mai `X-Forwarded-For` (lo riempie il client prima del bordo).
 * Senza header (accesso diretto da tailnet/loopback) si usa un secchio
 * `direct`: il tailnet è già autenticato, e comunque il limite per email resta.
 */
function clientIp(getHeader: (name: string) => string | undefined): string {
  const cf = getHeader("cf-connecting-ip")?.trim();
  if (cf) return cf;
  return "direct";
}

async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const body = await request
    .clone()
    .json()
    .catch(() => null);
  return body && typeof body === "object"
    ? (body as Record<string, unknown>)
    : null;
}

function emailFromBody(body: Record<string, unknown> | null): string | null {
  const raw = body?.email;
  return typeof raw === "string" && raw.trim() !== ""
    ? raw.trim().toLowerCase()
    : null;
}

/**
 * Throttle su login e registrazione.
 *
 * - login (`/api/auth/sign-in*`): si contano i **fallimenti** (risposta 4xx) per
 *   IP e per email; al decimo fallimento in 15 minuti → 429 con `Retry-After`.
 *   I login riusciti non consumano il budget (non ci si blocca da soli).
 * - registrazione (`/api/auth/sign-up*`): 1 tentativo ogni 15 minuti per IP.
 */
export function createAuthThrottle(
  options: AuthThrottleOptions = {},
): MiddlewareHandler<AppEnv> {
  const enabled = options.enabled !== false;
  const failureLimit = options.failureLimit ?? AUTH_FAILURE_LIMIT;
  const emailFailureLimit =
    options.emailFailureLimit ?? AUTH_EMAIL_FAILURE_LIMIT;
  const failureWindowMs = options.failureWindowMs ?? AUTH_FAILURE_WINDOW_MS;
  const signupLimit = options.signupLimit ?? SIGNUP_LIMIT_PER_WINDOW;
  const signupWindowMs = options.signupWindowMs ?? SIGNUP_WINDOW_MS;
  const now = options.now ?? (() => Date.now());
  const logLine =
    options.logLine ??
    ((line: string) => {
      console.warn(line);
    });

  const failures = new Map<string, number[]>();
  const signups = new Map<string, number[]>();

  function prune(map: Map<string, number[]>, windowMs: number): void {
    if (map.size <= MAX_TRACKED_KEYS) return;
    const t = now();
    for (const [key, stamps] of map) {
      if (stamps.every((ts) => t - ts >= windowMs)) {
        map.delete(key);
      }
    }
  }

  function recentHits(
    map: Map<string, number[]>,
    key: string,
    windowMs: number,
    t: number,
  ): number[] {
    const stamps = map.get(key);
    if (!stamps) return [];
    const fresh = stamps.filter((ts) => t - ts < windowMs);
    if (fresh.length === 0) map.delete(key);
    else map.set(key, fresh);
    return fresh;
  }

  return async (c, next) => {
    if (!enabled || c.req.method !== "POST") {
      return next();
    }

    const path = c.req.path;
    const isSignIn = path.startsWith(SIGN_IN_PREFIX);
    const isSignUp = path.startsWith(SIGN_UP_PREFIX);
    if (!isSignIn && !isSignUp) {
      return next();
    }

    const ip = clientIp((name) => c.req.header(name));
    const body = await readJsonBody(c.req.raw);
    const email = emailFromBody(body);
    const t = now();

    if (isSignUp) {
      const fresh = recentHits(signups, ip, signupWindowMs, t);
      if (fresh.length >= signupLimit) {
        const oldest = fresh[0]!;
        const retryAfterSec = Math.max(
          1,
          Math.ceil((signupWindowMs - (t - oldest)) / 1000),
        );
        c.header("Retry-After", String(retryAfterSec));
        return jsonError(
          c,
          "RATE_LIMITED",
          "Troppe registrazioni da questo indirizzo. Riprova più tardi.",
          429,
        );
      }
      fresh.push(t);
      signups.set(ip, fresh);
      prune(signups, signupWindowMs);
      await next();
      return;
    }

    const keys: Array<{ key: string; limit: number }> = [
      { key: `ip:${ip}`, limit: failureLimit },
    ];
    if (email) {
      keys.push({
        key: `email:${hashEmailForLog(email)}`,
        limit: emailFailureLimit,
      });
    }

    for (const { key, limit } of keys) {
      const fresh = recentHits(failures, key, failureWindowMs, t);
      if (fresh.length >= limit) {
        const oldest = fresh[0]!;
        const retryAfterSec = Math.max(
          1,
          Math.ceil((failureWindowMs - (t - oldest)) / 1000),
        );
        c.header("Retry-After", String(retryAfterSec));
        return jsonError(
          c,
          "RATE_LIMITED",
          "Troppi tentativi di accesso. Riprova più tardi.",
          429,
        );
      }
    }

    await next();

    const status = c.res.status;
    if (status >= 400 && status !== 429) {
      for (const { key } of keys) {
        const fresh = recentHits(failures, key, failureWindowMs, t);
        fresh.push(t);
        failures.set(key, fresh);
      }
      prune(failures, failureWindowMs);
      logLine(
        `[auth] login fallito ip=${ip} email=${email ? hashEmailForLog(email) : "-"} status=${status} ts=${new Date(t).toISOString()}`,
      );
    }
  };
}

/**
 * Password policy (handoff accesso, §3.4): min 12 caratteri, niente password
 * comuni, niente email/nome dentro la password. Vale su registrazione e cambio
 * password, **non** sul login (una password vecchia e debole deve poter ancora
 * accedere: lì decide il throttle).
 */
export function createPasswordPolicy(
  options: PasswordPolicyOptions = {},
): MiddlewareHandler<AppEnv> {
  const enabled = options.enabled !== false;
  const minLength = options.minLength ?? MIN_PASSWORD_LENGTH;

  return async (c, next) => {
    if (!enabled || c.req.method !== "POST") {
      return next();
    }
    const path = c.req.path;
    if (!PASSWORD_POLICY_PATHS.some((prefix) => path.startsWith(prefix))) {
      return next();
    }

    const body = await readJsonBody(c.req.raw);
    if (!body) return next();

    const candidates = [body.password, body.newPassword].filter(
      (value): value is string => typeof value === "string",
    );
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const localPart = email.includes("@") ? email.split("@")[0]! : "";
    const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";

    for (const password of candidates) {
      const lower = password.toLowerCase();

      if (password.length < minLength) {
        return jsonError(
          c,
          "VALIDATION",
          `La password deve avere almeno ${minLength} caratteri.`,
        );
      }
      if (COMMON_PASSWORDS.has(lower) || FORBIDDEN_FRAGMENTS.some((f) => lower.includes(f))) {
        return jsonError(
          c,
          "VALIDATION",
          "Password troppo comune o indovinabile: scegline una diversa.",
        );
      }
      if (localPart.length >= 3 && lower.includes(localPart)) {
        return jsonError(
          c,
          "VALIDATION",
          "La password non deve contenere la tua email.",
        );
      }
      if (name.length >= 3 && lower.includes(name)) {
        return jsonError(
          c,
          "VALIDATION",
          "La password non deve contenere il tuo nome.",
        );
      }
    }

    await next();
  };
}
