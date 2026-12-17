import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Cifratura simmetrica dei **segreti delle istanze** (ticket 208).
 *
 * AES-256-GCM con la chiave del server (`SECRETS_KEY`, 32 byte in hex o base64). Il valore
 * cifrato si salva in una sola colonna di testo, nel formato
 *
 *     v1.<iv base64url>.<ciphertext base64url>.<tag base64url>
 *
 * L'**AAD** (`<instanceId>\0<key>`) lega il crittosistema alla riga: copiare il valore
 * cifrato di un'istanza in un'altra (o di una chiave in un'altra) non lo rende leggibile,
 * fallisce l'autenticazione.
 *
 * Regola di sicurezza: nessun messaggio d'errore di questo modulo contiene mai il valore in
 * chiaro né il testo cifrato — solo il nome della variabile o della chiave.
 */

/** Versione del formato: sta nel testo cifrato, così una rotazione futura è leggibile. */
export const SECRET_CIPHER_VERSION = "v1";

/** `SECRETS_KEY` deve avere esattamente 32 byte (AES-256). */
export const SECRETS_KEY_BYTES = 32;

/** Lunghezza del nonce GCM: 12 byte, il default raccomandato con AES-GCM. */
const IV_BYTES = 12;

export type SecretsKeyParseResult =
  | { ok: true; key: Buffer }
  | { ok: false; error: string };

/**
 * Decodifica `SECRETS_KEY`: 32 byte scritti in **hex** (64 caratteri, `openssl rand -hex
 * 32`) oppure in **base64/base64url** (`openssl rand -base64 32`). Il messaggio d'errore
 * non riporta mai il valore ricevuto.
 */
export function parseSecretsKey(raw: string | undefined): SecretsKeyParseResult {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return {
      ok: false,
      error:
        "SECRETS_KEY: variabile mancante o vuota (32 byte in hex o base64, es. `openssl rand -hex 32`)",
    };
  }

  let key: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    key = Buffer.from(trimmed, "hex");
  } else {
    const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
      const candidate = Buffer.from(normalized, "base64");
      if (candidate.length === SECRETS_KEY_BYTES) key = candidate;
    }
  }

  if (!key || key.length !== SECRETS_KEY_BYTES) {
    return {
      ok: false,
      error:
        "SECRETS_KEY: deve essere una chiave di 32 byte in hex (64 caratteri) o base64 " +
        "(es. `openssl rand -hex 32`)",
    };
  }
  return { ok: true, key };
}

/** `true` se `raw` è una chiave utilizzabile (comodo nei test e nella diagnostica). */
export function isValidSecretsKey(raw: string | undefined): boolean {
  return parseSecretsKey(raw).ok;
}

/** AAD della riga: lega il crittosistema a istanza + chiave dichiarata. */
export function secretAad(instanceId: string, key: string): string {
  return `${instanceId}\u0000${key}`;
}

/** Cifra un segreto e restituisce il testo cifrato pronto per `instance_secrets`. */
export function encryptSecret(key: Buffer, plaintext: string, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    SECRET_CIPHER_VERSION,
    iv.toString("base64url"),
    ciphertext.toString("base64url"),
    tag.toString("base64url"),
  ].join(".");
}

/**
 * Decifra un testo cifrato prodotto da `encryptSecret`. Lancia (`Error`) se il formato non
 * è riconosciuto o se l'autenticazione fallisce (chiave ruotata, riga copiata altrove,
 * dato manomesso). Il messaggio d'errore **non** riporta mai il testo cifrato.
 */
export function decryptSecret(key: Buffer, packed: string, aad: string): string {
  const parts = packed.split(".");
  if (parts.length !== 4 || parts[0] !== SECRET_CIPHER_VERSION) {
    throw new Error("Segreto cifrato in un formato non riconosciuto");
  }
  const [, ivRaw, ciphertextRaw, tagRaw] = parts as [string, string, string, string];
  let iv: Buffer;
  let ciphertext: Buffer;
  let tag: Buffer;
  try {
    iv = Buffer.from(ivRaw, "base64url");
    ciphertext = Buffer.from(ciphertextRaw, "base64url");
    tag = Buffer.from(tagRaw, "base64url");
  } catch {
    throw new Error("Segreto cifrato illeggibile");
  }
  if (iv.length !== IV_BYTES || tag.length !== 16) {
    throw new Error("Segreto cifrato illeggibile");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
    "utf8",
  );
}
