import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifica delle richieste firmate (ticket 137) — copia **deliberata** di
 * `sandbox/auth.ts` e della canonica di `server/src/core/sandbox/hmac.ts`.
 *
 * Perché duplicata invece che importata da `shared/`: l'immagine del supervisor copia
 * solo `supervisor/` (`supervisor/Dockerfile`), quella del sandbox solo i suoi file. Un
 * import condiviso vorrebbe dire portarsi dietro il monorepo nei due container, cioè più
 * superficie per un pugno di righe di HMAC. Il prezzo è che le tre copie vanno cambiate
 * insieme: `server/src/core/sandbox/__tests__/hmac.test.ts` le mette a confronto.
 *
 * Canonica: HMAC-SHA256(secret, method\npath\ncwd\ntimestamp\nnonce\nsha256(body)).
 */

const MAX_CLOCK_SKEW_SECONDS = 30;
/** Il nonce resta in cache più della finestra: un replay a +45 s è già scaduto. */
const NONCE_TTL_MS = 60_000;
const seenNonces = new Map<string, number>();
const HEX_SHA256 = /^[0-9a-f]{64}$/;

/** Gli stessi nomi di header che usa l'app (`server/src/core/sandbox/hmac.ts`). */
export const SANDBOX_SIGNATURE_HEADER = "x-sandbox-signature";
export const SANDBOX_TIMESTAMP_HEADER = "x-sandbox-timestamp";
export const SANDBOX_NONCE_HEADER = "x-sandbox-nonce";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function sandboxCanonical(input: {
  method: string;
  path: string;
  cwd: string;
  timestamp: string;
  nonce: string;
  body: string;
}): string {
  return [
    input.method.toUpperCase(),
    input.path,
    input.cwd,
    input.timestamp,
    input.nonce,
    sha256Hex(input.body),
  ].join("\n");
}

export type SandboxAuthFailure =
  | "missing_secret"
  | "missing_headers"
  | "invalid_timestamp"
  | "expired_timestamp"
  | "invalid_signature"
  | "nonce_reused";

export type SandboxAuthResult = { ok: true } | { ok: false; reason: SandboxAuthFailure };

/** Dimentica i nonce visti: serve solo ai test, in produzione la cache scade da sola. */
export function resetNonceCache(): void {
  seenNonces.clear();
}

function pruneNonces(nowMs: number): void {
  for (const [nonce, seenAt] of seenNonces) {
    if (nowMs - seenAt > NONCE_TTL_MS) seenNonces.delete(nonce);
  }
}

export function verifySandboxRequest(params: {
  secret: string;
  method: string;
  path: string;
  cwd: string;
  body: string;
  signature: string | null;
  timestamp: string | null;
  nonce: string | null;
  /** Secondi epoch; default l'ora corrente. Nei test si sposta l'orologio. */
  now?: number;
}): SandboxAuthResult {
  if (!params.secret) return { ok: false, reason: "missing_secret" };
  const { signature, timestamp, nonce } = params;
  if (!signature || !timestamp || !nonce) return { ok: false, reason: "missing_headers" };

  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "invalid_timestamp" };
  const now = params.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "expired_timestamp" };
  }

  if (!HEX_SHA256.test(signature)) return { ok: false, reason: "invalid_signature" };

  const expected = createHmac("sha256", params.secret)
    .update(
      sandboxCanonical({
        method: params.method,
        path: params.path,
        cwd: params.cwd,
        timestamp,
        nonce,
        body: params.body,
      }),
      "utf8",
    )
    .digest();

  const given = Buffer.from(signature, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "invalid_signature" };
  }

  // Il nonce si registra **solo** dopo una firma valida: altrimenti chiunque potrebbe
  // avvelenare la cache con nonce arbitrari e far fallire le richieste vere.
  const nowMs = Date.now();
  pruneNonces(nowMs);
  if (seenNonces.has(nonce)) return { ok: false, reason: "nonce_reused" };
  seenNonces.set(nonce, nowMs);
  return { ok: true };
}
