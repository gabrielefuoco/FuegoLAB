import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * Firma delle richieste app → sandbox/supervisor (ticket 137).
 *
 * `SANDBOX_TOKEN` non viaggia più in chiaro: è solo il **segreto** con cui si firma ogni
 * richiesta. Chi legge un log non trova il segreto, e una richiesta catturata non vale né
 * per un altro workspace né due volte.
 *
 * Canonica (identica in `supervisor/auth.ts` e `sandbox/auth.ts`):
 *
 *   HMAC-SHA256(secret, method + "\n" + path + "\n" + cwd + "\n" + timestamp + "\n" +
 *                      nonce + "\n" + sha256(body))     → hex
 *
 * `timestamp` è in **secondi** epoch, `cwd` è la cwd relativa che sta nel body: il binding
 * al workspace è dentro la firma, quindi una firma per `u1/a` non apre `u2/b`.
 */

export const SANDBOX_SIGNATURE_HEADER = "x-sandbox-signature";
export const SANDBOX_TIMESTAMP_HEADER = "x-sandbox-timestamp";
export const SANDBOX_NONCE_HEADER = "x-sandbox-nonce";

/** Tolleranza sull'orologio fra app e container (secondi). */
export const SANDBOX_CLOCK_SKEW_SECONDS = 30;

export interface SandboxSignatureInput {
  method: string;
  path: string;
  cwd: string;
  timestamp: string;
  nonce: string;
  /** Il body **esatto** che viaggia sulla rete, già serializzato. */
  body: string;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function sandboxCanonical(input: SandboxSignatureInput): string {
  return [
    input.method.toUpperCase(),
    input.path,
    input.cwd,
    input.timestamp,
    input.nonce,
    sha256Hex(input.body),
  ].join("\n");
}

export interface SignedSandboxRequest {
  headers: Record<string, string>;
  timestamp: string;
  nonce: string;
  signature: string;
}

export function signSandboxRequest(params: {
  secret: string;
  method: string;
  path: string;
  cwd: string;
  body: string;
  /** Secondi epoch; default l'ora corrente. */
  timestamp?: number;
  nonce?: string;
}): SignedSandboxRequest {
  const timestamp = String(params.timestamp ?? Math.floor(Date.now() / 1000));
  const nonce = params.nonce ?? randomBytes(16).toString("hex");
  const signature = createHmac("sha256", params.secret)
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
    .digest("hex");
  return {
    headers: {
      [SANDBOX_SIGNATURE_HEADER]: signature,
      [SANDBOX_TIMESTAMP_HEADER]: timestamp,
      [SANDBOX_NONCE_HEADER]: nonce,
    },
    timestamp,
    nonce,
    signature,
  };
}
