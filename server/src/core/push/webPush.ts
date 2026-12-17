import crypto from "node:crypto";
import type { NotificationLink } from "@fuegolab/shared/notifications";
import { decodeBase64Url, vapidAuthorization, type VapidKeys } from "./vapid";
import type { PushSender } from "./sender";

/**
 * **Web Push senza libreria**: la crittografia del payload (RFC 8291, `aes128gcm`) e il
 * client HTTP che manda il messaggio al push service del browser.
 *
 * Perché a mano: `web-push` porta con sé `jwa`, `jws`, `http_ece`, `https-proxy-agent`,
 * `asn1.js` e `minimist` per fare, in tutto, un ECDH, due HKDF, un AES-GCM e una POST. Qui
 * sono ~100 righe con `node:crypto`, e il test le verifica **decifrando** ciò che il
 * server cifra (niente rete, niente fede).
 *
 * Il payload che viaggia è JSON: `{ title, body, link, instanceId }`. Lo legge il service
 * worker (`web/public/push-sw.js`), che mostra la notifica di sistema e, al click, apre il
 * percorso del bersaglio.
 */

export interface PushPayload {
  /** Titolo della notifica: lo stesso dell'inbox. */
  title: string;
  /** Corpo breve: una riga per tipo, il resto si legge nell'inbox. */
  body: string;
  /** Il collegamento strutturato: il service worker lo traduce in percorso. */
  link: NotificationLink;
  /** L'istanza del bersaglio: senza, `chat`/`artifact` non hanno un percorso. */
  instanceId: string;
}

/** Le chiavi del dispositivo (`PushSubscription.toJSON().keys`). */
export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

/** Record size dichiarato nell'header `aes128gcm`: un solo record, il payload è piccolo. */
const RECORD_SIZE = 4096;

/** Byte di padding dell'ultimo record (RFC 8188: `0x02` = ultimo record). */
const LAST_RECORD_DELIMITER = 0x02;

export class PushCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PushCryptoError";
  }
}

function hkdf(
  salt: Buffer,
  ikm: Buffer,
  info: Buffer,
  length: number,
): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, length));
}

/** Il punto non compresso del dispositivo (65 byte) → `KeyObject` pubblico JWK. */
function uaPublicKeyObject(p256dhRaw: Buffer): crypto.KeyObject {
  if (p256dhRaw.length !== 65 || p256dhRaw[0] !== 0x04) {
    throw new PushCryptoError("p256dh: atteso un punto P-256 non compresso (65 byte)");
  }
  return crypto.createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: p256dhRaw.subarray(1, 33).toString("base64url"),
      y: p256dhRaw.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
}

/**
 * Cifra il payload per **quel** dispositivo (RFC 8291, content coding `aes128gcm`).
 *
 * Passi, tutti verificati dal test che decifra:
 * 1. chiave effimera del server (P-256) e segreto ECDH con la pubblica del dispositivo;
 * 2. `IKM = HKDF(salt = auth, ecdh, "WebPush: info\0" || ua_public || as_public)`;
 * 3. `CEK`/`NONCE` derivati con un salt nuovo per messaggio;
 * 4. AES-128-GCM sul payload + `0x02` (ultimo record);
 * 5. header: salt (16) || rs (4, big endian) || idlen (1) || as_public (65).
 */
export function encryptPushPayload(
  plaintext: Buffer,
  keys: PushSubscriptionKeys,
  options: { salt?: Buffer } = {},
): Buffer {
  const uaPublicRaw = decodeBase64Url(keys.p256dh, "p256dh");
  const authSecret = decodeBase64Url(keys.auth, "auth");
  if (authSecret.length !== 16) {
    throw new PushCryptoError("auth: attesi 16 byte");
  }
  const uaPublicKey = uaPublicKeyObject(uaPublicRaw);

  const ephemeral = crypto.createECDH("prime256v1");
  ephemeral.generateKeys();
  const asPublic = ephemeral.getPublicKey();
  // Il segreto ECDH si calcola dalla pubblica del dispositivo (grezza: Bun non accetta
  // il KeyObject qui).
  const ecdhSecret = ephemeral.computeSecret(uaPublicRaw);

  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "ascii"),
    uaPublicRaw,
    asPublic,
  ]);
  const ikm = hkdf(authSecret, ecdhSecret, keyInfo, 32);

  const salt = options.salt ?? crypto.randomBytes(16);
  const cek = hkdf(
    salt,
    ikm,
    Buffer.from("Content-Encoding: aes128gcm\0", "ascii"),
    16,
  );
  const nonce = hkdf(
    salt,
    ikm,
    Buffer.from("Content-Encoding: nonce\0", "ascii"),
    12,
  );

  const record = Buffer.concat([plaintext, Buffer.from([LAST_RECORD_DELIMITER])]);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(record),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE, 0);
  const header = Buffer.concat([
    salt,
    recordSize,
    Buffer.from([asPublic.length]),
    asPublic,
  ]);
  return Buffer.concat([header, ciphertext]);
}

/** L'endpoint è un URL https? (i push service veri lo sono sempre; niente http in chiaro). */
export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.length > 0;
  } catch {
    return false;
  }
}

export type PushFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface WebPushSenderOptions {
  vapid: VapidKeys;
  /** `fetch` iniettabile (test): di default quello globale. */
  fetchImpl?: PushFetch;
  /** Orologio del JWT (test). */
  now?: () => Date;
  /** Quanto il push service tiene il messaggio se il dispositivo è offline. */
  ttlSeconds?: number;
}

/**
 * Il `PushSender` vero: firma VAPID, cifra e fa la POST all'endpoint del dispositivo.
 *
 * Esiti:
 * - `2xx` → consegnato;
 * - `404`/`410` → **abbonamento scaduto** (`expired: true`): chi chiama lo rimuove;
 * - tutto il resto (rete giù, 429, 5xx) → fallito ma **non** scaduto: l'abbonamento resta.
 */
export function createWebPushSender(options: WebPushSenderOptions): PushSender {
  const fetchImpl: PushFetch =
    options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => new Date());
  const ttlSeconds = options.ttlSeconds ?? 24 * 60 * 60;

  return {
    async send(subscription, payload) {
      if (!isPushEndpoint(subscription.endpoint)) {
        return { ok: false, expired: false, error: "endpoint non valido" };
      }
      let body: Buffer;
      let authorization: string;
      try {
        body = encryptPushPayload(
          Buffer.from(JSON.stringify(payload), "utf8"),
          { p256dh: subscription.p256dh, auth: subscription.auth },
        );
        authorization = vapidAuthorization({
          endpoint: subscription.endpoint,
          keys: options.vapid,
          now: now(),
        });
      } catch (err) {
        // Chiavi del dispositivo corrotte o coppia VAPID incoerente: non è un problema di
        // rete. L'abbonamento è inservibile come uno scaduto.
        return {
          ok: false,
          expired: true,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      try {
        const res = await fetchImpl(subscription.endpoint, {
          method: "POST",
          headers: {
            Authorization: authorization,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(ttlSeconds),
          },
          // Buffer → Uint8Array: `BodyInit` dei tipi DOM vuole un ArrayBufferView.
          body: new Uint8Array(body),
        });
        if (res.ok) return { ok: true };
        const expired = res.status === 404 || res.status === 410;
        return { ok: false, expired, status: res.status };
      } catch (err) {
        return {
          ok: false,
          expired: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };
}
