/**
 * Il Web Push del Core (ticket 193) dal lato delle regole:
 *
 * - **rotte**: `GET /api/push/public-key` (spenta o accesa), `POST /api/push/subscriptions`
 *   (registra, riallinea, rifiuta corpi storti), `DELETE` (solo le proprie);
 * - **invio**: parte **solo** per una notifica che nasce davvero — presenza sul bersaglio o
 *   tipo spento nelle preferenze la zittiscono, e allora il sender non viene chiamato —
 *   e parte a **tutti** i dispositivi della persona con `{ title, body, link }`;
 * - **scaduto**: un abbonamento che risponde 410/404 si rimuove, uno che fallisce per un
 *   errore passeggero resta;
 * - **env**: le tre VAPID in `parseEnv` accendono il push, senza spengono e basta.
 */
import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import type { NotificationDto } from "@fuegolab/shared/notifications";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { parseEnv } from "../../env";
import { notify, setPresenceCheck } from "../../notifications/notify";
import { setNotificationPreference } from "../../notifications/store";
import { pushSubscriptions } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "../../testing/fakeApp";
import {
  dispatchNotificationPush,
  getPushHub,
  pushPayloadForNotification,
  setPushHub,
  type PushDispatchOutcome,
} from "../dispatch";
import {
  createPushRoutes,
  type PushConfigDto,
  type RegisterPushSubscriptionDto,
  type UnregisterPushSubscriptionDto,
} from "../routes";
import type { PushSender, PushSendResult, PushSubscriptionRecord } from "../sender";
import { encodeBase64Url, generateVapidKeys, padPrivateScalar } from "../vapid";
import type { PushPayload } from "../webPush";

/**
 * Coppie VAPID **fisse** per i test: `generateVapidKeys()` passa da `crypto.createECDH`,
 * che su Node può restituire la privata su 31 byte quando ha uno zero iniziale (≈0,5% delle
 * volte), facendo fallire a intermittenza il parsing di `parseEnv` (che pretende 32 byte).
 * Qui i test non devono dipendere dalla fortuna della generazione.
 */
const VAPID_A = {
  publicKey:
    "BE7kM9ffeBumkFPRMk06TJfcd6xNZpUj-2x7KeYyEzZiZndeP7EHEcPbMX3oFzkn8ca9RtuSdQG_4Bv1HSXwX7M",
  privateKey: "kz6gfnhbc-u9ggC7DfWMGk_ZSTzdysBAH7N7zrthyxw",
};
const VAPID_B = {
  publicKey:
    "BEIohn_mCrwkEAnEalU99_ijHw2ptNtySp4qgVMQCklA4tj1KVGSYIDz8iUx4LwNvnweBsotKQXLD3vEBKBLkMQ",
  privateKey: "IIp-P0f3hgf-6V9Wt-EXrTUsU4DDZxWYUXy1FkWBc_w",
};

const cleanups: Array<() => void> = [];

afterEach(() => {
  setPresenceCheck(null);
  setPushHub(null);
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

/** Un dispositivo finto: chiavi valide (65 byte `0x04…`, auth 16 byte) e endpoint https. */
function fakeDevice(n = 1): { endpoint: string; keys: { p256dh: string; auth: string } } {
  return {
    endpoint: `https://push.example.test/send/device-${n}`,
    keys: {
      p256dh: encodeBase64Url(
        Buffer.concat([Buffer.from([0x04]), crypto.randomBytes(64)]),
      ),
      auth: encodeBase64Url(crypto.randomBytes(16)),
    },
  };
}

/** `PushSender` finto: registra le chiamate e risponde secondo una tabella per endpoint. */
function fakeSender(
  results: Record<string, PushSendResult> = {},
): PushSender & {
  calls: Array<{ subscription: PushSubscriptionRecord; payload: PushPayload }>;
} {
  const calls: Array<{ subscription: PushSubscriptionRecord; payload: PushPayload }> = [];
  return {
    calls,
    async send(subscription, payload) {
      calls.push({ subscription, payload });
      return results[subscription.endpoint] ?? { ok: true };
    },
  };
}

const INST_A = "inst-books-a";
const INST_B = "inst-books-b";

function seedWorld(tdb: TempTestDb): void {
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);
  const now = new Date(2026, 11, 16, 10, 0, 0).getTime();
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INST_A}', 'books', 'La mia libreria', ${now}),
      ('${INST_B}', 'books', 'Libreria di Bob', ${now});
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('${INST_A}', 'user-a', 'owner'),
      ('${INST_B}', 'user-b', 'owner');
  `);
}

interface Harness {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  clock: { now: Date };
  get: (userId: string | null, path: string) => Promise<Response>;
  post: (userId: string | null, path: string, body?: unknown) => Promise<Response>;
  del: (userId: string | null, path: string, body?: unknown) => Promise<Response>;
}

function createHarness(
  options: { vapid?: { publicKey: string; privateKey: string; subject: string } } = {},
): Harness {
  const tdb = track(createTempTestDb());
  seedWorld(tdb);
  const clock = { now: new Date(2026, 11, 16, 10, 0, 0) };
  const app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
  });
  app.route(
    "/api",
    createPushRoutes({
      db: tdb.db,
      now: () => clock.now,
      newId: () => crypto.randomUUID(),
      ...(options.vapid ? { vapid: options.vapid } : {}),
    }),
  );
  const headers = (userId: string | null): Record<string, string> =>
    userId ? { "x-test-user": userId } : {};
  return {
    tdb,
    app,
    clock,
    get: async (userId, path) => await app.request(path, { headers: headers(userId) }),
    post: async (userId, path, body) =>
      await app.request(path, {
        method: "POST",
        headers: { ...headers(userId), "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    del: async (userId, path, body) =>
      await app.request(path, {
        method: "DELETE",
        headers: { ...headers(userId), "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
  };
}

/** Registra un dispositivo attraverso le rotte vere, con l'autenticazione finta. */
async function subscribeDevice(
  tdb: TempTestDb,
  userId: string,
  device: { endpoint: string; keys: { p256dh: string; auth: string } },
): Promise<Response> {
  const app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
  });
  app.route("/api", createPushRoutes({ db: tdb.db }));
  return await app.request("/api/push/subscriptions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": userId },
    body: JSON.stringify(device),
  });
}

describe("rotte: /api/push", () => {
  test("public-key: con VAPID è la chiave pubblica, senza è enabled:false", async () => {
    const vapid = { ...VAPID_A, subject: "mailto:tu@esempio.it" };
    const acceso = createHarness({ vapid });
    const res = await acceso.get("user-a", "/api/push/public-key");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: true, publicKey: vapid.publicKey });

    const spento = createHarness();
    const off = await spento.get("user-a", "/api/push/public-key");
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ enabled: false, publicKey: null });
  });

  test("le rotte sono autenticate: senza sessione 401", async () => {
    const h = createHarness();
    expect((await h.get(null, "/api/push/public-key")).status).toBe(401);
    expect((await h.post(null, "/api/push/subscriptions", fakeDevice())).status).toBe(401);
    expect((await h.del(null, "/api/push/subscriptions?endpoint=x")).status).toBe(401);
  });

  test("POST registra l'abbonamento del dispositivo: 201, riga in tabella con userAgent", async () => {
    const h = createHarness();
    const device = fakeDevice(1);
    const res = await h.post("user-a", "/api/push/subscriptions", {
      ...device,
      userAgent: "FakeBrowser/1.0",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as RegisterPushSubscriptionDto;
    expect(body.subscription.endpoint).toBe(device.endpoint);
    expect(body.subscription.userAgent).toBe("FakeBrowser/1.0");
    expect(body.subscription.createdAt).toBe(h.clock.now.toISOString());
    const rows = h.tdb.db.select().from(pushSubscriptions).all();
    expect(rows.length).toBe(1);
    expect(rows[0]!.userId).toBe("user-a");
    expect(rows[0]!.p256dh).toBe(device.keys.p256dh);
    expect(rows[0]!.auth).toBe(device.keys.auth);
  });

  test("più dispositivi per la stessa persona; lo stesso endpoint riabbonato aggiorna la riga", async () => {
    const h = createHarness();
    const first = fakeDevice(1);
    const second = fakeDevice(2);
    await h.post("user-a", "/api/push/subscriptions", first);
    await h.post("user-a", "/api/push/subscriptions", second);
    expect(h.tdb.db.select().from(pushSubscriptions).all().length).toBe(2);

    // Lo stesso dispositivo si riabbona con chiavi nuove: niente riga in più, id uguale.
    const before = h.tdb.db.select().from(pushSubscriptions).all();
    const firstId = before.find((row) => row.endpoint === first.endpoint)!.id;
    const renewed = fakeDevice(1);
    const res = await h.post("user-a", "/api/push/subscriptions", renewed);
    expect(res.status).toBe(201);
    const after = h.tdb.db.select().from(pushSubscriptions).all();
    expect(after.length).toBe(2);
    const row = after.find((r) => r.endpoint === first.endpoint)!;
    expect(row.id).toBe(firstId);
    expect(row.p256dh).toBe(renewed.keys.p256dh);

    // Lo stesso browser con un altro account: la riga passa a Bob.
    await h.post("user-b", "/api/push/subscriptions", renewed);
    const taken = h.tdb.db.select().from(pushSubscriptions).all();
    expect(taken.length).toBe(2);
    expect(taken.find((r) => r.endpoint === renewed.endpoint)!.userId).toBe("user-b");
  });

  test("POST rifiuta endpoint non https e chiavi storte (400), senza scrivere niente", async () => {
    const h = createHarness();
    const device = fakeDevice(1);
    const badEndpoint = await h.post("user-a", "/api/push/subscriptions", {
      ...device,
      endpoint: "http://push.example.test/send/x",
    });
    expect(badEndpoint.status).toBe(400);
    const badP256dh = await h.post("user-a", "/api/push/subscriptions", {
      ...device,
      keys: { ...device.keys, p256dh: encodeBase64Url(crypto.randomBytes(10)) },
    });
    expect(badP256dh.status).toBe(400);
    const badAuth = await h.post("user-a", "/api/push/subscriptions", {
      ...device,
      keys: { ...device.keys, auth: encodeBase64Url(crypto.randomBytes(4)) },
    });
    expect(badAuth.status).toBe(400);
    const noJson = await h.app.request("/api/push/subscriptions", {
      method: "POST",
      headers: { "x-test-user": "user-a", "content-type": "application/json" },
      body: "{non-json",
    });
    expect(noJson.status).toBe(400);
    expect(h.tdb.db.select().from(pushSubscriptions).all().length).toBe(0);
  });

  test("DELETE disiscrive: per query o per corpo, e solo le proprie", async () => {
    const h = createHarness();
    const alice = fakeDevice(1);
    const bob = fakeDevice(2);
    await h.post("user-a", "/api/push/subscriptions", alice);
    await h.post("user-b", "/api/push/subscriptions", bob);

    // Alice prova a cancellare il dispositivo di Bob: removed false, riga intatta.
    const cross = await h.del(
      "user-a",
      `/api/push/subscriptions?endpoint=${encodeURIComponent(bob.endpoint)}`,
    );
    expect(cross.status).toBe(200);
    expect(((await cross.json()) as UnregisterPushSubscriptionDto).removed).toBe(false);
    expect(h.tdb.db.select().from(pushSubscriptions).all().length).toBe(2);

    // La propria, via query.
    const own = await h.del(
      "user-a",
      `/api/push/subscriptions?endpoint=${encodeURIComponent(alice.endpoint)}`,
    );
    expect(((await own.json()) as UnregisterPushSubscriptionDto).removed).toBe(true);
    // Idempotente: la seconda volta non c'è più niente da rimuovere.
    const again = await h.del(
      "user-a",
      `/api/push/subscriptions?endpoint=${encodeURIComponent(alice.endpoint)}`,
    );
    expect(((await again.json()) as UnregisterPushSubscriptionDto).removed).toBe(false);
    // Quella di Bob, via corpo JSON.
    const bobRes = await h.del("user-b", "/api/push/subscriptions", { endpoint: bob.endpoint });
    expect(((await bobRes.json()) as UnregisterPushSubscriptionDto).removed).toBe(true);
    expect(h.tdb.db.select().from(pushSubscriptions).all().length).toBe(0);

    // Senza endpoint: 400.
    expect((await h.del("user-a", "/api/push/subscriptions")).status).toBe(400);
  });
});

describe("invio: notify() → push", () => {
  const baseInput = {
    instanceId: INST_A,
    recipientId: "user-a",
    type: "mention" as const,
    title: "Bob ti ha menzionato in «Prestiti»",
    link: { kind: "chat" as const, appId: "books", chatId: "chat-9" },
  };

  test("payload: titolo dell'inbox, corpo breve per tipo, link e istanza per il click", () => {
    const notification: NotificationDto = {
      id: "n-1",
      instanceId: INST_A,
      recipientId: "user-a",
      type: "hitl",
      title: "Proposta da confermare",
      link: { kind: "artifact", appId: "files", artifactId: "art-3" },
      actorId: null,
      createdAt: new Date(2026, 11, 16, 10, 0, 0).toISOString(),
      readAt: null,
    };
    expect(pushPayloadForNotification(notification)).toEqual({
      title: "Proposta da confermare",
      body: "Proposta da confermare",
      link: { kind: "artifact", appId: "files", artifactId: "art-3" },
      instanceId: INST_A,
    });
    expect(
      pushPayloadForNotification({ ...notification, type: "mention", title: "Titolo" }),
    ).toEqual({
      title: "Titolo",
      body: "Ti ha menzionato in chat",
      link: notification.link,
      instanceId: INST_A,
    });
  });

  test("una notifica che nasce manda il push a TUTTI i dispositivi una volta ciascuno", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    const sender = fakeSender();
    setPushHub({ sender });
    const phone = fakeDevice(1);
    const laptop = fakeDevice(2);
    expect((await subscribeDevice(tdb, "user-a", phone)).status).toBe(201);
    expect((await subscribeDevice(tdb, "user-a", laptop)).status).toBe(201);

    const written = notify(tdb.db, baseInput);
    expect(written).not.toBeNull();
    // Il dispatch è fuoco-e-dimentica: si aspettano i microtask del sender finto.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sender.calls.length).toBe(2);
    const endpoints = sender.calls.map((call) => call.subscription.endpoint).sort();
    expect(endpoints).toEqual([phone.endpoint, laptop.endpoint].sort());
    for (const call of sender.calls) {
      expect(call.payload).toEqual({
        title: baseInput.title,
        body: "Ti ha menzionato in chat",
        link: baseInput.link,
        instanceId: INST_A,
      });
    }
  });

  test("presenza sul bersaglio: la riga non nasce e il sender non viene chiamato", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    const sender = fakeSender();
    setPushHub({ sender });
    expect((await subscribeDevice(tdb, "user-a", fakeDevice(1))).status).toBe(201);

    setPresenceCheck(() => true);
    expect(notify(tdb.db, baseInput)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sender.calls.length).toBe(0);
  });

  test("tipo spento nelle preferenze: né riga né push", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    const sender = fakeSender();
    setPushHub({ sender });
    expect((await subscribeDevice(tdb, "user-a", fakeDevice(1))).status).toBe(201);

    setNotificationPreference(tdb.db, { userId: "user-a", type: "mention", enabled: false });
    expect(notify(tdb.db, baseInput)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sender.calls.length).toBe(0);
  });

  test("senza hub (VAPID assenti) il push è spento ma la notifica si scrive lo stesso", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    setPushHub(null);
    const written = notify(tdb.db, baseInput);
    expect(written).not.toBeNull();
    expect(written!.title).toBe(baseInput.title);
  });

  test("`push` iniettato nelle opzioni vince sull'hub e riceve il DTO scritto", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    const hubSender = fakeSender();
    setPushHub({ sender: hubSender });
    const injected: NotificationDto[] = [];
    const written = notify(tdb.db, baseInput, {
      push: (_db, notification) => {
        injected.push(notification);
      },
    });
    expect(injected.length).toBe(1);
    expect(injected[0]).toEqual(written!);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hubSender.calls.length).toBe(0);
  });
});

describe("dispatch: abbonamenti scaduti e falliti", () => {
  const notification: NotificationDto = {
    id: "n-2",
    instanceId: INST_A,
    recipientId: "user-a",
    type: "mention",
    title: "Titolo",
    link: { kind: "chat", appId: "books", chatId: "chat-1" },
    actorId: null,
    createdAt: new Date(2026, 11, 16, 10, 0, 0).toISOString(),
    readAt: null,
  };

  function seedSubscriptions(tdb: TempTestDb): void {
    const now = new Date();
    const e1 = fakeDevice(1);
    const e2 = fakeDevice(2);
    const other = fakeDevice(3);
    tdb.db
      .insert(pushSubscriptions)
      .values([
        { id: "s1", userId: "user-a", endpoint: e1.endpoint, p256dh: e1.keys.p256dh, auth: e1.keys.auth, createdAt: now, userAgent: null },
        { id: "s2", userId: "user-a", endpoint: e2.endpoint, p256dh: e2.keys.p256dh, auth: e2.keys.auth, createdAt: now, userAgent: null },
        { id: "s3", userId: "user-b", endpoint: other.endpoint, p256dh: other.keys.p256dh, auth: other.keys.auth, createdAt: now, userAgent: null },
      ])
      .run();
  }

  test("410 rimuove SOLO l'abbonamento scaduto, gli altri restano", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    seedSubscriptions(tdb);
    const sender = fakeSender({
      [fakeDevice(1).endpoint]: { ok: false, expired: true, status: 410 },
    });
    const outcome = await dispatchNotificationPush(tdb.db, notification, { sender });
    expect(outcome).toEqual<PushDispatchOutcome>({ attempted: 2, sent: 1, removed: 1 });
    const left = tdb.db.select().from(pushSubscriptions).all().map((r) => r.id).sort();
    // s1 (scaduto) via; s2 (consegnato) e s3 (di Bob) restano.
    expect(left).toEqual(["s2", "s3"]);
  });

  test("404 è scadenza anche lui; un 500 o un sender che lancia NON rimuovono niente", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    seedSubscriptions(tdb);
    const notFound = fakeSender({
      [fakeDevice(1).endpoint]: { ok: false, expired: true, status: 404 },
    });
    const first = await dispatchNotificationPush(tdb.db, notification, { sender: notFound });
    expect(first.removed).toBe(1);

    const failing = fakeSender({
      [fakeDevice(2).endpoint]: { ok: false, expired: false, status: 500 },
    });
    const second = await dispatchNotificationPush(tdb.db, notification, { sender: failing });
    expect(second).toEqual<PushDispatchOutcome>({ attempted: 1, sent: 0, removed: 0 });
    expect(tdb.db.select().from(pushSubscriptions).all().map((r) => r.id)).toEqual(["s2", "s3"]);

    const throwing: PushSender = {
      async send() {
        throw new Error("rete giù");
      },
    };
    const third = await dispatchNotificationPush(tdb.db, notification, { sender: throwing });
    expect(third).toEqual<PushDispatchOutcome>({ attempted: 1, sent: 0, removed: 0 });
    expect(tdb.db.select().from(pushSubscriptions).all().map((r) => r.id)).toEqual(["s2", "s3"]);
  });

  test("nessun abbonamento o nessun hub: il dispatch non fa niente e non lancia", async () => {
    const tdb = track(createTempTestDb());
    seedWorld(tdb);
    expect(await dispatchNotificationPush(tdb.db, notification, { sender: fakeSender() })).toEqual({
      attempted: 0,
      sent: 0,
      removed: 0,
    });
    expect(await dispatchNotificationPush(tdb.db, notification, null)).toEqual({
      attempted: 0,
      sent: 0,
      removed: 0,
    });
    expect(getPushHub()).toBeNull();
  });
});

describe("generateVapidKeys: lo scalare privato è sempre di 32 byte", () => {
  test("uno scalare di 31 byte (zero iniziale perso) si riporta a 32 con zeri in testa", () => {
    const short = Buffer.from([0x01, 0x02, 0x03]);
    const padded = padPrivateScalar(short);
    expect(padded.length).toBe(32);
    expect(padded.subarray(29).toString("hex")).toBe("010203");
    expect(padded.subarray(0, 29).every((b) => b === 0)).toBe(true);
    expect(padPrivateScalar(padded)).toBe(padded);
  });

  test("una coppia generata si rilegge come chiave valida (32 byte, curve P-256)", () => {
    for (let i = 0; i < 50; i++) {
      const pair = generateVapidKeys();
      expect(Buffer.from(pair.privateKey, "base64url").length).toBe(32);
      expect(Buffer.from(pair.publicKey, "base64url").length).toBe(65);
    }
  });
});

describe("env: VAPID in parseEnv", () => {
  const base = {
    PORT: "3000",
    BETTER_AUTH_URL: "http://127.0.0.1:3000",
    BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
    SIGNUP_MODE: "open",
    LLM_PROVIDER: "opencode-go",
    LLM_MODEL: "deepseek-v4.1-flash",
    OPENCODE_API_KEY: "test-key",
  };

  test("senza VAPID il Core parte lo stesso e `env.push` è assente", () => {
    const parsed = parseEnv(base);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.push).toBeUndefined();
  });

  test("con VAPID valide `env.push` porta le tre cose", () => {
    const pair = VAPID_A;
    const parsed = parseEnv({
      ...base,
      VAPID_PUBLIC_KEY: pair.publicKey,
      VAPID_PRIVATE_KEY: pair.privateKey,
      VAPID_SUBJECT: "mailto:tu@esempio.it",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.push).toEqual({
        publicKey: pair.publicKey,
        privateKey: pair.privateKey,
        subject: "mailto:tu@esempio.it",
      });
    }
  });

  test("VAPID storte fermano l'avvio con un errore che non stampa le chiavi", () => {
    const pair = VAPID_A;
    const other = VAPID_B;
    const parsed = parseEnv({
      ...base,
      VAPID_PUBLIC_KEY: pair.publicKey,
      VAPID_PRIVATE_KEY: other.privateKey,
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      const text = parsed.errors.join(" | ");
      expect(text).toContain("VAPID_SUBJECT");
      expect(text).toContain("non corrisponde");
      expect(text).not.toContain(pair.publicKey);
      expect(text).not.toContain(other.privateKey);
    }
  });
});
