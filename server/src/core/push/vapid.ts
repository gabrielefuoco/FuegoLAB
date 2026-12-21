import crypto from "node:crypto";

/**
 * Le **chiavi VAPID** del Web Push (ticket 193): chi manda il push si firma, e il push
 * service del browser (FCM, Mozilla, Apple) accetta il messaggio solo se la firma è di
 * una chiave che il client conosce — quella pubblica, che il web scarica da
 * `GET /api/push/public-key` e passa a `pushManager.subscribe()`.
 *
 * **Niente libreria**: la firma è un JWT ES256 (P-256) e l'header è
 * `Authorization: vapid t=<jwt>, k=<chiave pubblica>`; sono ~30 righe con `node:crypto`,
 * e aggiungere `web-push` avrebbe portato sei dipendenze transitive per due chiamate.
 * La crittografia del payload (RFC 8291) sta in `webPush.ts`, anche quella senza
 * dipendenze.
 *
 * Formato delle chiavi (lo stesso dei browser, base64url senza padding):
 * - pubblica: **punto non compresso** P-256, 65 byte (`0x04 || X || Y`);
 * - privata: scalare di 32 byte.
 *
 * Per generarle una volta sola: `generateVapidKeys()` (vedi `.env.example`).
 */

export interface VapidKeys {
  /** Chiave pubblica, base64url (65 byte). Va nel client: non è un segreto. */
  publicKey: string;
  /** Chiave privata, base64url (32 byte). Resta nel `.env` del server. */
  privateKey: string;
  /** `sub` del JWT: un contatto per chi gestisce il push (`mailto:` o `https://`). */
  subject: string;
}

/** Sola coppia di chiavi, senza subject: quello che serve per generarle e testarle. */
export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

/** Quanti secondi vive il JWT VAPID. Il minimo raccomandato è 12 ore. */
const VAPID_JWT_TTL_SECONDS = 12 * 60 * 60;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Decodifica **stretta** di base64url: niente padding, niente caratteri fuori alfabeto. */
export function decodeBase64Url(value: string, what: string): Buffer {
  if (typeof value !== "string" || value.length === 0 || !BASE64URL.test(value)) {
    throw new Error(`${what}: base64url non valido`);
  }
  const buf = Buffer.from(value, "base64url");
  if (buf.length === 0) throw new Error(`${what}: decodifica vuota`);
  return buf;
}

export function encodeBase64Url(value: Buffer): string {
  return value.toString("base64url");
}

/**
 * Lo scalare privato di una chiave P-256 è **sempre** di 32 byte: `getPrivateKey()` di
 * Node restituisce talvolta 31 byte (quando il byte più alto è zero, ~0,4% dei casi), e
 * una chiave così corta verrebbe rifiutata da `parseVapidEnv` e dalla firma JWT. Qui si
 * riporta a 32 con zeri in testa.
 */
export function padPrivateScalar(raw: Buffer): Buffer {
  if (raw.length === 32) return raw;
  if (raw.length > 32) return raw.subarray(raw.length - 32);
  return Buffer.concat([Buffer.alloc(32 - raw.length), raw]);
}

/**
 * Genera una coppia VAPID nuova. **Una volta sola** per installazione: cambiarla invalida
 * tutti gli abbonamenti già registrati (i browser li hanno legati alla chiave pubblica).
 */
export function generateVapidKeys(): VapidKeyPair {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: padPrivateScalar(ecdh.getPrivateKey()).toString("base64url"),
  };
}

/** Il punto non compresso P-256 (65 byte, `0x04` in testa) → `{ x, y }` in base64url. */
function splitPublicKey(publicKeyRaw: Buffer, what: string): { x: string; y: string } {
  if (publicKeyRaw.length !== 65 || publicKeyRaw[0] !== 0x04) {
    throw new Error(`${what}: atteso un punto P-256 non compresso (65 byte, 0x04)`);
  }
  return {
    x: publicKeyRaw.subarray(1, 33).toString("base64url"),
    y: publicKeyRaw.subarray(33, 65).toString("base64url"),
  };
}

/**
 * La chiave privata come `KeyObject` (JWK: la `d` non basta, servono `x`/`y`).
 * Riporta errore invece di lanciare: la usa anche il parsing dell'env.
 */
function privateKeyObject(privateRaw: Buffer, publicRaw: Buffer): crypto.KeyObject {
  const { x, y } = splitPublicKey(publicRaw, "VAPID_PUBLIC_KEY");
  return crypto.createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: privateRaw.toString("base64url"),
      x,
      y,
    },
    format: "jwk",
  });
}

/** «La privata corrisponde alla pubblica?» — un paio sbagliato si scopre all'avvio. */
function keysMatch(privateRaw: Buffer, publicRaw: Buffer): boolean {
  try {
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(privateRaw);
    return ecdh.getPublicKey().equals(publicRaw);
  } catch {
    return false;
  }
}

export type VapidParseResult =
  | { ok: true; value: VapidKeys | undefined }
  | { ok: false; errors: string[] };

/**
 * Parsing **puro** delle tre variabili (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
 * `VAPID_SUBJECT`).
 *
 * - Tutte e tre assenti → `undefined`: il push è **spento**, il resto delle notifiche
 *   funziona (l'inbox resta).
 * - Una coppia sola → errore: una configurazione a metà si scoprirebbe al primo invio.
 * - Formato sbagliato, coppia che non corrisponde, subject che non è un contatto → errore
 *   all'avvio. Il messaggio non riporta mai il valore delle chiavi.
 */
export function parseVapidEnv(
  source: Record<string, string | undefined>,
): VapidParseResult {
  const rawPublic = source.VAPID_PUBLIC_KEY?.trim() ?? "";
  const rawPrivate = source.VAPID_PRIVATE_KEY?.trim() ?? "";
  const rawSubject = source.VAPID_SUBJECT?.trim() ?? "";
  const errors: string[] = [];

  if (!rawPublic && !rawPrivate) {
    // Push spento: nessun errore. Un subject orfano non accende niente.
    return { ok: true, value: undefined };
  }
  if (!rawPublic) errors.push("VAPID_PUBLIC_KEY: mancante (c'è la privata)");
  if (!rawPrivate) errors.push("VAPID_PRIVATE_KEY: mancante (c'è la pubblica)");
  if (errors.length > 0) return { ok: false, errors };

  let publicRaw: Buffer | null = null;
  let privateRaw: Buffer | null = null;
  try {
    publicRaw = decodeBase64Url(rawPublic, "VAPID_PUBLIC_KEY");
    splitPublicKey(publicRaw, "VAPID_PUBLIC_KEY");
  } catch (err) {
    errors.push(msgOf(err));
    publicRaw = null;
  }
  try {
    privateRaw = decodeBase64Url(rawPrivate, "VAPID_PRIVATE_KEY");
    if (privateRaw.length !== 32) {
      errors.push("VAPID_PRIVATE_KEY: attesi 32 byte (scalare P-256)");
      privateRaw = null;
    }
  } catch (err) {
    errors.push(msgOf(err));
    privateRaw = null;
  }

  if (publicRaw && privateRaw && !keysMatch(privateRaw, publicRaw)) {
    errors.push(
      "VAPID_PRIVATE_KEY: non corrisponde a VAPID_PUBLIC_KEY (rigenera la coppia)",
    );
  }

  if (!rawSubject) {
    errors.push(
      "VAPID_SUBJECT: obbligatorio quando il push è configurato (es. mailto:tu@esempio.it)",
    );
  } else if (
    !/^mailto:[^\s@]+@[^\s@]+$/.test(rawSubject) &&
    !/^https:\/\/\S+$/.test(rawSubject)
  ) {
    errors.push(
      "VAPID_SUBJECT: deve essere un contatto mailto:... oppure un URL https://...",
    );
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { publicKey: rawPublic, privateKey: rawPrivate, subject: rawSubject },
  };
}

function msgOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * L'header `Authorization` di una richiesta Web Push: `vapid t=<jwt>, k=<pubblica>`.
 *
 * Il JWT è ES256 sul `aud` (l'**origine** dell'endpoint, non l'URL intero: è quello che
 * i push service verificano) con `exp` a 12 ore e `sub` = il contatto configurato.
 * `now` è iniettabile per i test.
 */
export function vapidAuthorization(params: {
  endpoint: string;
  keys: VapidKeys;
  now?: Date;
}): string {
  const { endpoint, keys } = params;
  const audience = new URL(endpoint).origin;
  const nowSeconds = Math.floor((params.now ?? new Date()).getTime() / 1000);
  const header = { typ: "JWT", alg: "ES256" };
  const payload = {
    aud: audience,
    exp: nowSeconds + VAPID_JWT_TTL_SECONDS,
    sub: keys.subject,
  };
  const signingInput = `${encodeBase64Url(Buffer.from(JSON.stringify(header), "utf8"))}.${encodeBase64Url(
    Buffer.from(JSON.stringify(payload), "utf8"),
  )}`;
  const privateRaw = decodeBase64Url(keys.privateKey, "VAPID_PRIVATE_KEY");
  const publicRaw = decodeBase64Url(keys.publicKey, "VAPID_PUBLIC_KEY");
  const key = privateKeyObject(privateRaw, publicRaw);
  // `ieee-p1363` = r||s in chiaro (64 byte): è la firma che vuole JWS ES256, non il DER.
  const signature = crypto.sign("sha256", Buffer.from(signingInput, "utf8"), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  const jwt = `${signingInput}.${encodeBase64Url(signature)}`;
  return `vapid t=${jwt}, k=${keys.publicKey}`;
}
