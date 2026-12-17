/**
 * La crittografia e le chiavi del Web Push (ticket 193), verificate **senza rete**:
 *
 * - il payload cifrato dal server si **decifra** con la chiave privata del dispositivo
 *   (RFC 8291 rifatto al contrario nel test): se il test lo legge, lo leggerà anche il
 *   browser;
 * - il JWT VAPID si verifica con la chiave pubblica, e `aud`/`sub`/`exp` sono quelli;
 * - le chiavi si generano, si parsano dall'env, e una coppia storta si rifiuta all'avvio;
 * - il `PushSender` vero chiama il push service con gli header giusti e distingue
 *   404/410 (abbonamento scaduto) da 500 (errore passeggero).
 */
import { describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import {
  decodeBase64Url,
  encodeBase64Url,
  generateVapidKeys,
  parseVapidEnv,
  vapidAuthorization,
} from "../vapid";
import {
  createWebPushSender,
  encryptPushPayload,
  isPushEndpoint,
  type PushPayload,
} from "../webPush";
import type { PushSubscriptionRecord } from "../sender";

function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, length));
}

/** Un dispositivo finto: chiavi P-256 + segreto di autenticazione, come le dà il browser. */
function makeDevice(): {
  privateKey: Buffer;
  publicKey: Buffer;
  auth: Buffer;
  keys: { p256dh: string; auth: string };
} {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const publicKey = ecdh.getPublicKey();
  const privateKey = ecdh.getPrivateKey();
  const auth = crypto.randomBytes(16);
  return {
    privateKey,
    publicKey,
    auth,
    keys: {
      p256dh: encodeBase64Url(publicKey),
      auth: encodeBase64Url(auth),
    },
  };
}

/** Il lato del browser: decifra il corpo `aes128gcm` prodotto da `encryptPushPayload`. */
function decryptAsDevice(
  body: Buffer,
  device: { privateKey: Buffer; publicKey: Buffer; auth: Buffer },
): Buffer {
  const salt = body.subarray(0, 16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);

  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(device.privateKey);
  const shared = ecdh.computeSecret(asPublic);
  const ikm = hkdf(
    device.auth,
    shared,
    Buffer.concat([Buffer.from("WebPush: info\0", "ascii"), device.publicKey, asPublic]),
    32,
  );
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0", "ascii"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0", "ascii"), 12);

  const tag = ciphertext.subarray(ciphertext.length - 16);
  const data = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(tag);
  const record = Buffer.concat([decipher.update(data), decipher.final()]);
  // Ultimo record: `0x02` in coda (RFC 8188).
  expect(record[record.length - 1]).toBe(0x02);
  return record.subarray(0, record.length - 1);
}

const PAYLOAD: PushPayload = {
  title: "Alice ti ha menzionato",
  body: "Ti ha menzionato in chat",
  link: { kind: "chat", appId: "books", chatId: "chat-1" },
  instanceId: "inst-1",
};

describe("Web Push: cifratura del payload (RFC 8291)", () => {
  test("il dispositivo decifra esattamente il payload del server", () => {
    const device = makeDevice();
    const plaintext = Buffer.from(JSON.stringify(PAYLOAD), "utf8");
    const body = encryptPushPayload(plaintext, device.keys);
    const decoded = JSON.parse(decryptAsDevice(body, device).toString("utf8"));
    expect(decoded).toEqual(PAYLOAD);
  });

  test("header aes128gcm: salt 16 byte, rs 4096, idlen 65, chiave effimera non compressa", () => {
    const device = makeDevice();
    const body = encryptPushPayload(Buffer.from("{}"), device.keys);
    expect(body.subarray(0, 16).length).toBe(16);
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(body[20]).toBe(65);
    expect(body[21]).toBe(0x04);
  });

  test("due cifrature dello stesso payload sono diverse (chiave effimera e salt nuovi)", () => {
    const device = makeDevice();
    const plaintext = Buffer.from(JSON.stringify(PAYLOAD), "utf8");
    const a = encryptPushPayload(plaintext, device.keys);
    const b = encryptPushPayload(plaintext, device.keys);
    expect(a.equals(b)).toBe(false);
  });

  test("chiavi del dispositivo malformate → errore, non un payload che nessuno può leggere", () => {
    expect(() =>
      encryptPushPayload(Buffer.from("x"), { p256dh: "AAAA", auth: encodeBase64Url(crypto.randomBytes(16)) }),
    ).toThrow();
    expect(() =>
      encryptPushPayload(Buffer.from("x"), {
        p256dh: encodeBase64Url(Buffer.concat([Buffer.from([0x04]), crypto.randomBytes(64)])),
        auth: encodeBase64Url(crypto.randomBytes(8)),
      }),
    ).toThrow(/auth/);
  });
});

describe("VAPID: chiavi, JWT e header", () => {
  test("generateVapidKeys produce una coppia coerente (pubblica 65 byte, privata 32)", () => {
    const pair = generateVapidKeys();
    expect(decodeBase64Url(pair.publicKey, "publicKey").length).toBe(65);
    expect(decodeBase64Url(pair.publicKey, "publicKey")[0]).toBe(0x04);
    expect(decodeBase64Url(pair.privateKey, "privateKey").length).toBe(32);
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(decodeBase64Url(pair.privateKey, "privateKey"));
    expect(encodeBase64Url(ecdh.getPublicKey())).toBe(pair.publicKey);
  });

  test("l'header è `vapid t=<jwt>, k=<pubblica>` e il JWT è ES256 verificabile", () => {
    const pair = generateVapidKeys();
    const keys = { ...pair, subject: "mailto:test@example.com" };
    const header = vapidAuthorization({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
      keys,
      now: new Date(1_800_000_000_000),
    });
    expect(header.startsWith("vapid t=")).toBe(true);
    const [jwt] = header.match(/^vapid t=([^,]+), k=(.+)$/)!.slice(1) as [string, string];
    expect(header.endsWith(`, k=${pair.publicKey}`)).toBe(true);

    const [h, p, s] = jwt!.split(".");
    const decodedHeader = JSON.parse(Buffer.from(h!, "base64url").toString("utf8"));
    const decodedPayload = JSON.parse(Buffer.from(p!, "base64url").toString("utf8"));
    expect(decodedHeader).toEqual({ typ: "JWT", alg: "ES256" });
    // `aud` è l'ORIGINE del push service, non l'URL del dispositivo.
    expect(decodedPayload.aud).toBe("https://fcm.googleapis.com");
    expect(decodedPayload.sub).toBe("mailto:test@example.com");
    expect(decodedPayload.exp).toBe(1_800_000_000 + 12 * 3600);

    const publicRaw = decodeBase64Url(pair.publicKey, "publicKey");
    const publicKeyObject = crypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: publicRaw.subarray(1, 33).toString("base64url"),
        y: publicRaw.subarray(33, 65).toString("base64url"),
      },
      format: "jwk",
    });
    const ok = crypto.verify(
      "sha256",
      Buffer.from(`${h}.${p}`, "utf8"),
      { key: publicKeyObject, dsaEncoding: "ieee-p1363" },
      Buffer.from(s!, "base64url"),
    );
    expect(ok).toBe(true);
  });
});

describe("env: parseVapidEnv", () => {
  const pair = generateVapidKeys();
  const good = {
    VAPID_PUBLIC_KEY: pair.publicKey,
    VAPID_PRIVATE_KEY: pair.privateKey,
    VAPID_SUBJECT: "mailto:tu@esempio.it",
  };

  test("tutte e tre assenti → push spento, nessun errore", () => {
    expect(parseVapidEnv({})).toEqual({ ok: true, value: undefined });
    // Un subject orfano non accende niente.
    expect(parseVapidEnv({ VAPID_SUBJECT: "mailto:tu@esempio.it" })).toEqual({
      ok: true,
      value: undefined,
    });
  });

  test("le tre variabili valide → le chiavi, con il subject", () => {
    const parsed = parseVapidEnv(good);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toEqual({
        publicKey: pair.publicKey,
        privateKey: pair.privateKey,
        subject: "mailto:tu@esempio.it",
      });
    }
  });

  test("una chiave sola è un errore: una configurazione a metà non deve arrivare al primo invio", () => {
    const onlyPublic = parseVapidEnv({ VAPID_PUBLIC_KEY: pair.publicKey, VAPID_SUBJECT: good.VAPID_SUBJECT });
    expect(onlyPublic.ok).toBe(false);
    if (!onlyPublic.ok) expect(onlyPublic.errors.join(" ")).toContain("VAPID_PRIVATE_KEY");
    const onlyPrivate = parseVapidEnv({ VAPID_PRIVATE_KEY: pair.privateKey, VAPID_SUBJECT: good.VAPID_SUBJECT });
    expect(onlyPrivate.ok).toBe(false);
  });

  test("chiave pubblica storta, privata corta, coppia che non corrisponde → errori che non riportano i valori", () => {
    const other = generateVapidKeys();
    const mismatch = parseVapidEnv({ ...good, VAPID_PRIVATE_KEY: other.privateKey });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      const text = mismatch.errors.join(" | ");
      expect(text).toContain("non corrisponde");
      expect(text).not.toContain(pair.privateKey);
      expect(text).not.toContain(other.privateKey);
    }
    const shortPrivate = parseVapidEnv({ ...good, VAPID_PRIVATE_KEY: encodeBase64Url(crypto.randomBytes(16)) });
    expect(shortPrivate.ok).toBe(false);
    const badPublic = parseVapidEnv({ ...good, VAPID_PUBLIC_KEY: encodeBase64Url(Buffer.alloc(65, 7)) });
    expect(badPublic.ok).toBe(false);
  });

  test("subject obbligatorio e con una forma sensata", () => {
    const { VAPID_SUBJECT: _drop, ...noSubject } = good;
    const missing = parseVapidEnv(noSubject);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors.join(" ")).toContain("VAPID_SUBJECT");
    expect(parseVapidEnv({ ...good, VAPID_SUBJECT: "ciao" }).ok).toBe(false);
    expect(parseVapidEnv({ ...good, VAPID_SUBJECT: "https://fuegolab.example" }).ok).toBe(true);
  });
});

describe("PushSender vero: POST al push service", () => {
  const vapid = { ...generateVapidKeys(), subject: "mailto:tu@esempio.it" };
  const device = makeDevice();
  const subscription: PushSubscriptionRecord = {
    id: "sub-1",
    userId: "user-a",
    endpoint: "https://push.example.test/send/device-1",
    p256dh: device.keys.p256dh,
    auth: device.keys.auth,
    createdAt: new Date(1_800_000_000_000),
    userAgent: "FakeBrowser/1.0",
  };

  test("consegna: header giusti e corpo che il dispositivo decifra", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const sender = createWebPushSender({
      vapid,
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response(null, { status: 201 });
      },
    });
    const result = await sender.send(subscription, PAYLOAD);
    expect(result).toEqual({ ok: true });
    expect(calls.length).toBe(1);
    const call = calls[0]!;
    expect(call.url).toBe(subscription.endpoint);
    const headers = call.init.headers as Record<string, string>;
    expect(headers.Authorization.startsWith("vapid t=")).toBe(true);
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers.TTL).toBe("86400");
    const decoded = JSON.parse(
      decryptAsDevice(Buffer.from(call.init.body as Uint8Array), device).toString("utf8"),
    );
    expect(decoded).toEqual(PAYLOAD);
  });

  test("404 e 410 → abbonamento scaduto (expired: true)", async () => {
    for (const status of [404, 410]) {
      const sender = createWebPushSender({
        vapid,
        fetchImpl: async () => new Response(null, { status }),
      });
      const result = await sender.send(subscription, PAYLOAD);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.expired).toBe(true);
        expect(result.status).toBe(status);
      }
    }
  });

  test("500 o rete giù → fallito ma NON scaduto (l'abbonamento resta)", async () => {
    const sender500 = createWebPushSender({
      vapid,
      fetchImpl: async () => new Response(null, { status: 500 }),
    });
    const r500 = await sender500.send(subscription, PAYLOAD);
    expect(r500.ok).toBe(false);
    if (!r500.ok) expect(r500.expired).toBe(false);

    const senderDown = createWebPushSender({
      vapid,
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    const down = await senderDown.send(subscription, PAYLOAD);
    expect(down.ok).toBe(false);
    if (!down.ok) expect(down.expired).toBe(false);
  });

  test("endpoint non https → rifiutato senza nemmeno chiamare la rete", async () => {
    let called = 0;
    const sender = createWebPushSender({
      vapid,
      fetchImpl: async () => {
        called += 1;
        return new Response(null, { status: 201 });
      },
    });
    const result = await sender.send({ ...subscription, endpoint: "http://push.example.test/x" }, PAYLOAD);
    expect(result.ok).toBe(false);
    expect(called).toBe(0);
    expect(isPushEndpoint("https://push.example.test/x")).toBe(true);
    expect(isPushEndpoint("not-a-url")).toBe(false);
  });
});
