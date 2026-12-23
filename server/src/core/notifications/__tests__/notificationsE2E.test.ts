/**
 * Notifiche end-to-end (ticket 194): **due persone, una storia sola**, tutta dalle rotte
 * vere del Core, senza rete e senza chiavi LLM.
 *
 * Lo scenario del ticket, con A (Alice, titolare) e B (Bob, membro) sulla stessa istanza
 * dell'app Viaggi:
 *
 * 1. **Menzione** — A scrive `@bob` in chat: B ha la notifica non letta (inbox + pallino);
 *    `POST /:id/read` la segna letta, `POST /read-all` azzera il contatore;
 * 2. **Presenza** — B batte sulla chat (`POST /api/presence`): la menzione non nasce; il
 *    battito scade (TTL) o B batte su un'altra chat: la menzione successiva notifica;
 * 3. **Artefatto** — l'agente salva un artefatto (`save_artifact`): i membri sono
 *    notificati; chi sta guardando *quell'artefatto* no;
 * 4. **HITL** — l'agente propone una modifica: i membri non presenti in quella chat hanno
 *    la notifica;
 * 5. **Membro** — A aggiunge B → B notificato; A rimuove B → B notificato anche della
 *    rimozione (riga + push; l'inbox di chi non è più membro non mostra nulla);
 * 6. **Potatura** — una notifica di ieri sparisce all'apertura dell'inbox di oggi (letta o
 *    no);
 * 7. **Preferenze** — tipo spento → né riga né push; riacceso → torna;
 * 8. **Web Push** (servizio finto) — con abbonamento e senza presenza parte il push; con
 *    presenza no.
 *
 * Il `PushSender` è finto (`setPushHub`), il Pianificatore è un `FakeAgentSession` che
 * esegue i tool veri (`generate_full_itinerary`, `save_artifact`): nessuna chiamata a
 * Places, nessun modello. Il DB è un SQLite temporaneo; l'autenticazione è l'header
 * `x-test-user` (come `sharingE2E.test.ts`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createTripsBackendApp } from "@fuegolab/plugin-trips/server";
import type {
  MarkNotificationReadDto,
  MarkNotificationsReadDto,
  NotificationPreferencesDto,
  NotificationsDto,
} from "@fuegolab/shared/notifications";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import { createArtifactRoutes } from "../../artifacts/routes";
import { createChatRoutes } from "../../chat/routes";
import { setDefaultDb } from "../../db/client";
import { runPluginMigrations } from "../../db/pluginMigrations";
import { notifications } from "../../db/schema";
import { createHitlRoutes } from "../../hitl";
import { createInstanceRoutes } from "../../instances/routes";
import { createInstanceResolver } from "../../instances/request";
import { createNotificationRoutes } from "../../notifications/routes";
import { notify, setPresenceCheck } from "../../notifications/notify";
import { startOfLocalDay } from "../../notifications/store";
import { createPresenceRoutes } from "../../presence/routes";
import { PRESENCE_TTL_MS, PresenceStore } from "../../presence/store";
import {
  FakeAgentSession,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import { setPushHub } from "../../push/dispatch";
import { createPushRoutes, type RegisterPushSubscriptionDto } from "../../push/routes";
import type { PushSender, PushSubscriptionRecord } from "../../push/sender";
import { encodeBase64Url, generateVapidKeys, type VapidKeys } from "../../push/vapid";
import type { PushPayload } from "../../push/webPush";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "../../testing/fakeApp";
import { workspaceDirFor } from "../../workspace/paths";
import { SAVE_ARTIFACT_TOOL } from "../../workspace/tools";

const APP = "trips";
const INSTANCE_NAME = "Cracovia con Marco";
const CHAT_TITLE = "Nuova chat";

const vapid: VapidKeys = {
  ...generateVapidKeys(),
  subject: "mailto:e2e@example.com",
};

function sessionUser(id: string, name: string, email: string): SessionUser {
  return { ...makeFakeSessionUser(id, name), email };
}

interface PushCall {
  subscription: PushSubscriptionRecord;
  payload: PushPayload;
}

type FakePushSender = PushSender & { calls: PushCall[] };

/** `PushSender` finto: registra gli invii e risponde sempre `ok`. Niente rete. */
function makeFakePushSender(): FakePushSender {
  const calls: PushCall[] = [];
  return {
    calls,
    async send(subscription, payload) {
      calls.push({ subscription, payload });
      return { ok: true };
    },
  };
}

/** Un dispositivo finto con chiavi valide (p256dh 65 byte `0x04…`, auth 16 byte). */
function fakeDevice(n = 1): {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent: string;
} {
  return {
    endpoint: `https://push.example.test/send/device-${n}`,
    keys: {
      p256dh: encodeBase64Url(
        Buffer.concat([Buffer.from([0x04]), crypto.randomBytes(64)]),
      ),
      auth: encodeBase64Url(crypto.randomBytes(16)),
    },
    userAgent: "E2E Notifications",
  };
}

let tdb: TempTestDb;
let db: TempTestDb["db"];
let dataDir: string;
let cleanupDb: () => void;
let sessionHost: PiSessionHost;
let app: Hono<AppEnv>;
let presence: PresenceStore;
let presenceClock: { now: Date };
let pushSender: FakePushSender;
/** Id degli artefatti creati dalla rotta (per rendere osservabile la presenza). */
let artifactIdQueue: string[];
let artifactIdCounter: number;

beforeEach(() => {
  const harness = createTempTestDb();
  tdb = harness;
  db = harness.db;
  dataDir = harness.dataDir;
  cleanupDb = harness.cleanup;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);

  // Il tool `save_artifact` del Core usa il db di default (come nel server vero): qui è il
  // DB temporaneo del test.
  setDefaultDb({
    db: db as never,
    sqlite: harness.sqlite,
    path: harness.dbPath,
    close: () => {},
  });

  presenceClock = { now: new Date() };
  presence = new PresenceStore({ now: () => presenceClock.now });
  setPresenceCheck(presence.isPresent);

  pushSender = makeFakePushSender();
  setPushHub({ sender: pushSender });

  artifactIdQueue = [];
  artifactIdCounter = 0;

  const resolveInstance = createInstanceResolver(db);
  const tripsApp = createTripsBackendApp({
    db: db as never,
    dataDir,
    resolveInstance,
    // Nessuna rete: qualunque fetch (Places, meteo, Wikipedia) fallisce qui.
    fetchImpl: async () => {
      throw new Error("rete vietata nello scenario e2e delle notifiche");
    },
  });
  const getApp = (appId: string) => (appId === APP ? tripsApp : undefined);
  runPluginMigrations(harness.sqlite, [
    {
      id: tripsApp.id,
      tableNames: tripsApp.tableNames,
      migrationsDir: tripsApp.migrationsDir!,
    },
  ]);

  sessionHost = new PiSessionHost({
    dataDir,
    turnTimeoutMs: 10_000,
    sessionFactory: async ({ allowedToolNames, customTools }) => {
      const proposeTool = customTools.find(
        (tool) => tool.name === "generate_full_itinerary",
      );
      const saveArtifactTool = customTools.find(
        (tool) => tool.name === SAVE_ARTIFACT_TOOL,
      );
      if (!saveArtifactTool) {
        throw new Error(
          "save_artifact mancante: il Pianificatore ha toolbox.workspace e deve averlo",
        );
      }
      return new FakeAgentSession({
        activeToolNames: allowedToolNames,
        onPrompt: async ({ text, emit }) => {
          const lower = text.toLowerCase();
          if (proposeTool && lower.includes("aggiungi una tappa a roma")) {
            const args = {
              itinerary: [
                {
                  title: "Giorno 1",
                  dateStr: "12 Agosto",
                  stages: [
                    {
                      activityTitle: "Passeggiata a Roma",
                      timeSlot: "10:00",
                      locationAddress: "Roma",
                      lat: 41.9028,
                      lng: 12.4964,
                    },
                  ],
                },
              ],
            };
            emit(
              fakeToolExecutionStartEvent(
                "tc-plan",
                "generate_full_itinerary",
                args,
              ),
            );
            const result = await proposeTool.execute(
              "tc-plan",
              args,
              undefined,
              undefined,
              {} as never,
            );
            emit(
              fakeToolExecutionEndEvent(
                "tc-plan",
                "generate_full_itinerary",
                result,
              ),
            );
            emit(
              fakeTextDeltaEvent(
                "Ho preparato la proposta: una tappa a Roma. Manca solo la conferma.",
              ),
            );
            return;
          }
          if (lower.includes("salva il riassunto")) {
            const args = { path: "briefings/riassunto.md" };
            emit(fakeToolExecutionStartEvent("tc-art", SAVE_ARTIFACT_TOOL, args));
            const result = await saveArtifactTool.execute(
              "tc-art",
              args,
              undefined,
              undefined,
              {} as never,
            );
            emit(
              fakeToolExecutionEndEvent("tc-art", SAVE_ARTIFACT_TOOL, result),
            );
            emit(fakeTextDeltaEvent("Fatto: il riassunto è fra gli artefatti."));
            return;
          }
          emit(fakeTextDeltaEvent(`Ricevuto: ${text}`));
        },
      });
    },
  });

  app = createHeaderAuthHono({
    "user-a": sessionUser("user-a", "Alice", "alice@example.com"),
    "user-b": sessionUser("user-b", "Bob", "bob@example.com"),
  });

  const api = new Hono<AppEnv>();
  api.route("/", createInstanceRoutes({ db, getApp }));
  api.route("/", createChatRoutes({ db, sessionHost, getApp, dataDir }));
  api.route("/", createHitlRoutes({ database: harness.hitlDb, getApp }));
  api.route(
    "/",
    createArtifactRoutes({
      db,
      dataDir,
      newId: () => {
        const queued = artifactIdQueue.shift();
        if (queued) return queued;
        artifactIdCounter += 1;
        return `art-auto-${artifactIdCounter}`;
      },
    }),
  );
  api.route("/", createNotificationRoutes({ db }));
  api.route("/", createPresenceRoutes({ presence }));
  api.route("/", createPushRoutes({ db, vapid }));
  tripsApp.mountRoutes(api);
  app.route("/api", api);
});

afterEach(() => {
  // Presenza e hub del push sono stato di modulo: si riportano al default.
  setPresenceCheck(null);
  setPushHub(null);
  sessionHost?.disposeAll();
  setDefaultDb(null);
  cleanupDb?.();
});

// ── attrezzi ─────────────────────────────────────────────────────────────────

function req(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  urlPath: string,
  options: { user?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.user) headers["x-test-user"] = options.user;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return Promise.resolve(
    app.request(`/api${urlPath}`, {
      method,
      headers,
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    }),
  );
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

function writeWorkspaceFile(
  instanceId: string,
  relative: string,
  content: string,
): void {
  const target = path.join(workspaceDirFor(instanceId, dataDir), relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

/** Manda un messaggio in chat e consuma tutto lo stream SSE (il turno si chiude). */
async function sendMessage(
  user: string,
  chatId: string,
  content: string,
): Promise<void> {
  const res = await req("POST", `/chats/${chatId}/messages`, {
    user,
    body: { content },
  });
  expect(res.status).toBe(200);
  await res.text();
}

async function inboxOf(user: string): Promise<NotificationsDto> {
  const res = await req("GET", "/notifications", { user });
  expect(res.status).toBe(200);
  return json<NotificationsDto>(res);
}

async function readAllOf(user: string): Promise<MarkNotificationsReadDto> {
  const res = await req("POST", "/notifications/read-all", { user });
  expect(res.status).toBe(200);
  return json<MarkNotificationsReadDto>(res);
}

async function beatOf(
  user: string,
  body: Record<string, unknown>,
): Promise<{ ok: true; ttlMs: number }> {
  const res = await req("POST", "/presence", { user, body });
  expect(res.status).toBe(200);
  return json<{ ok: true; ttlMs: number }>(res);
}

/** A crea l'istanza «Cracovia con Marco» dall'app Viaggi. */
async function createTrip(): Promise<string> {
  const res = await req("POST", "/v1/instances", {
    user: "user-a",
    body: { appId: APP, name: INSTANCE_NAME, agentIds: ["planner"] },
  });
  expect(res.status).toBe(201);
  return (await json<{ id: string }>(res)).id;
}

async function addMemberToTrip(
  instanceId: string,
  userId: string,
): Promise<Response> {
  return req("POST", `/v1/instances/${instanceId}/members`, {
    user: "user-a",
    body: { userId },
  });
}

async function openChat(instanceId: string): Promise<string> {
  const res = await req("POST", `/apps/${APP}/chats`, {
    user: "user-a",
    body: { instanceId, agentId: "planner" },
  });
  expect(res.status).toBe(201);
  return (await json<{ id: string }>(res)).id;
}

/**
 * Il mondo di partenza: A titolare, B membro (la notifica di aggiunta è già letta: il
 * contatore parte da zero), una chat dell'istanza.
 */
async function sharedTrip(): Promise<{
  instanceId: string;
  chatId: string;
}> {
  const instanceId = await createTrip();
  const added = await addMemberToTrip(instanceId, "user-b");
  expect(added.status).toBe(201);
  const read = await readAllOf("user-b");
  expect(read.unreadCount).toBe(0);
  const chatId = await openChat(instanceId);
  return { instanceId, chatId };
}

function queueArtifactId(id: string): void {
  artifactIdQueue.push(id);
}

function resetPush(): void {
  pushSender.calls.length = 0;
}

/**
 * Aspetta che il push (fuoco e dimentica) arrivi a `expected` chiamate, poi lascia un giro
 * di orologio per far emergere eventuali invii in più. Con `expected = 0` è solo la pausa.
 */
async function waitForPushCalls(expected: number, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (pushSender.calls.length < expected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await new Promise((resolve) => setTimeout(resolve, 10));
}

function allNotificationRows() {
  return db.select().from(notifications).all();
}

// ── lo scenario 1–8 ──────────────────────────────────────────────────────────

describe("notifiche end-to-end: due persone, una storia (194)", () => {
  test("1. menzione: non letta in inbox, il click la segna letta, «segna tutte» azzera il contatore", async () => {
    const { instanceId, chatId } = await sharedTrip();

    // A menziona B nella chat condivisa.
    await sendMessage("user-a", chatId, "@bob ci sei?");

    const bInbox = await inboxOf("user-b");
    expect(bInbox.unreadCount).toBe(1);
    // Nell'inbox c'è anche la notifica di aggiunta (già letta in partenza).
    const mentionsBefore = bInbox.notifications.filter((n) => n.type === "mention");
    expect(mentionsBefore).toHaveLength(1);
    const mention = mentionsBefore[0]!;
    expect(mention).toMatchObject({
      recipientId: "user-b",
      instanceId,
      type: "mention",
      title: "Alice ti ha menzionato in «Nuova chat»",
      link: { kind: "chat", appId: APP, chatId },
      actorId: "user-a",
      readAt: null,
    });
    // Il click (POST /:id/read) la segna letta e spegne il pallino.
    const readRes = await req("POST", `/notifications/${mention.id}/read`, {
      user: "user-b",
    });
    expect(readRes.status).toBe(200);
    const readBody = await json<MarkNotificationReadDto>(readRes);
    expect(readBody.notification.id).toBe(mention.id);
    expect(readBody.notification.readAt).not.toBeNull();
    expect(readBody.unreadCount).toBe(0);

    // Idempotente: un secondo click non cambia nulla.
    const againRes = await req("POST", `/notifications/${mention.id}/read`, {
      user: "user-b",
    });
    expect(againRes.status).toBe(200);
    const again = await json<MarkNotificationReadDto>(againRes);
    expect(again.notification.readAt).toBe(readBody.notification.readAt);
    expect(again.unreadCount).toBe(0);

    // Due menzioni nuove: il contatore sale a 2, «segna tutte» lo azzera.
    await sendMessage("user-a", chatId, "@bob primo sollecito");
    await sendMessage("user-a", chatId, "@bob secondo sollecito");
    const beforeAll = await inboxOf("user-b");
    expect(beforeAll.unreadCount).toBe(2);
    expect(beforeAll.notifications.filter((n) => n.type === "mention")).toHaveLength(3);

    const readAll = await readAllOf("user-b");
    expect(readAll).toMatchObject({ marked: 2, unreadCount: 0 });

    const afterAll = await inboxOf("user-b");
    expect(afterAll.unreadCount).toBe(0);
    expect(afterAll.notifications.filter((n) => n.type === "mention")).toHaveLength(3);
    expect(afterAll.notifications.every((n) => n.readAt !== null)).toBe(true);

    // A non riceve nulla delle proprie menzioni.
    const aInbox = await inboxOf("user-a");
    expect(aInbox.notifications).toHaveLength(0);
    expect(aInbox.unreadCount).toBe(0);
  });

  test("2. presenza: battito sulla chat zittisce la menzione; scaduto il TTL (o battito altrove) notifica", async () => {
    const { instanceId, chatId } = await sharedTrip();

    // B ha la chat in primo piano: batte sulla chat.
    const ack = await beatOf("user-b", { appId: APP, instanceId, chatId });
    expect(ack).toEqual({ ok: true, ttlMs: PRESENCE_TTL_MS });

    await sendMessage("user-a", chatId, "@bob sei in chat?");
    let bInbox = await inboxOf("user-b");
    expect(bInbox.notifications.filter((n) => n.type === "mention")).toHaveLength(0);
    expect(bInbox.unreadCount).toBe(0);

    // Il battito scade (46 s > 45 s): la menzione successiva notifica.
    presenceClock.now = new Date(presenceClock.now.getTime() + 46_000);
    await sendMessage("user-a", chatId, "@bob ci sei ancora?");
    bInbox = await inboxOf("user-b");
    expect(bInbox.notifications.filter((n) => n.type === "mention")).toHaveLength(1);
    expect(bInbox.unreadCount).toBe(1);

    // B batte su un'altra chat: quella chat non è più «guardata».
    await beatOf("user-b", {
      appId: APP,
      instanceId,
      chatId: "altra-chat",
    });
    await sendMessage("user-a", chatId, "@bob terza volta");
    bInbox = await inboxOf("user-b");
    expect(bInbox.notifications.filter((n) => n.type === "mention")).toHaveLength(2);
    expect(bInbox.unreadCount).toBe(2);
  });

  test("3. artefatto: l'agente lo salva e i membri sono notificati; chi guarda quell'artefatto no", async () => {
    const { instanceId, chatId } = await sharedTrip();

    // Il file esiste nel workspace dell'istanza; l'agente lo registra con save_artifact.
    writeWorkspaceFile(
      instanceId,
      "briefings/riassunto.md",
      "# Riassunto del viaggio\n\nGiorno 1: Roma.\n",
    );
    await sendMessage("user-a", chatId, "salva il riassunto fra gli artefatti");

    const artifactsRes = await req(
      "GET",
      `/apps/${APP}/artifacts?instance=${instanceId}`,
      { user: "user-b" },
    );
    expect(artifactsRes.status).toBe(200);
    const artifacts = await json<
      Array<{ id: string; path: string; title: string }>
    >(artifactsRes);
    expect(artifacts).toHaveLength(1);
    const agentArtifact = artifacts[0]!;
    expect(agentArtifact).toMatchObject({
      path: "briefings/riassunto.md",
      title: "Riassunto del viaggio",
    });

    // L'artefatto l'ha salvato l'agente (`actorId` null): nessuno è l'attore, tutti i
    // membri non presenti sono notificati.
    for (const user of ["user-a", "user-b"]) {
      const inbox = await inboxOf(user);
      const row = inbox.notifications.find(
        (n) =>
          n.type === "artifact" &&
          n.link.kind === "artifact" &&
          n.link.artifactId === agentArtifact.id,
      );
      expect(row).toBeDefined();
      expect(row!.title).toBe("Nuovo artefatto: Riassunto del viaggio");
      expect(row!.actorId).toBeNull();
      expect(row!.instanceId).toBe(instanceId);
      expect(inbox.unreadCount).toBe(1);
    }

    // Presenza sull'artefatto giusto: nessuna notifica. La rotta vera con id
    // deterministico rende osservabile la soppressione (il link porta l'id dell'artefatto,
    // che il client conosce solo dopo la creazione; la sorgente è la stessa `notifyArtifactCreated`).
    queueArtifactId("art-guardato");
    writeWorkspaceFile(
      instanceId,
      "briefings/guardato.md",
      "# Documento guardato\n\nTesto.\n",
    );
    await beatOf("user-b", {
      appId: APP,
      instanceId,
      artifactId: "art-guardato",
    });
    const savedRes = await req("POST", `/apps/${APP}/artifacts`, {
      user: "user-a",
      body: {
        instanceId,
        path: "briefings/guardato.md",
        title: "Documento guardato",
      },
    });
    expect(savedRes.status).toBe(201);
    expect((await json<{ id: string }>(savedRes)).id).toBe("art-guardato");

    let bInbox = await inboxOf("user-b");
    expect(
      bInbox.notifications.some(
        (n) => n.link.kind === "artifact" && n.link.artifactId === "art-guardato",
      ),
    ).toBe(false);
    expect(bInbox.unreadCount).toBe(1);

    // Controllo: la presenza è per artefatto, non un silenzio generale — un altro
    // documento notifica lo stesso.
    queueArtifactId("art-non-guardato");
    writeWorkspaceFile(
      instanceId,
      "briefings/non-guardato.md",
      "# Documento non guardato\n\nTesto.\n",
    );
    const savedOther = await req("POST", `/apps/${APP}/artifacts`, {
      user: "user-a",
      body: {
        instanceId,
        path: "briefings/non-guardato.md",
        title: "Documento non guardato",
      },
    });
    expect(savedOther.status).toBe(201);
    expect((await json<{ id: string }>(savedOther)).id).toBe("art-non-guardato");

    bInbox = await inboxOf("user-b");
    expect(
      bInbox.notifications.some(
        (n) =>
          n.link.kind === "artifact" &&
          n.link.artifactId === "art-non-guardato",
      ),
    ).toBe(true);
    expect(bInbox.unreadCount).toBe(2);
  });

  test("4. HITL: l'agente propone una modifica; chi non è presente in quella chat ha la notifica", async () => {
    const { instanceId, chatId } = await sharedTrip();

    // B sta guardando la chat: la proposta non gli arriva.
    await beatOf("user-b", { appId: APP, instanceId, chatId });
    await sendMessage("user-a", chatId, "aggiungi una tappa a Roma");

    let aInbox = await inboxOf("user-a");
    let bInbox = await inboxOf("user-b");
    expect(aInbox.notifications.filter((n) => n.type === "hitl")).toHaveLength(1);
    const firstHitl = aInbox.notifications.find((n) => n.type === "hitl")!;
    expect(firstHitl.title.startsWith("Il Pianificatore propone:")).toBe(true);
    expect(firstHitl.link).toEqual({ kind: "chat", appId: APP, chatId });
    expect(firstHitl.actorId).toBeNull();
    expect(firstHitl.instanceId).toBe(instanceId);
    expect(bInbox.notifications.filter((n) => n.type === "hitl")).toHaveLength(0);
    expect(bInbox.unreadCount).toBe(0);

    // Scaduta la presenza di B, la proposta successiva lo notifica (e A, non presente in
    // chat, ha la sua).
    presenceClock.now = new Date(presenceClock.now.getTime() + 46_000);
    await sendMessage("user-a", chatId, "aggiungi una tappa a Roma");

    aInbox = await inboxOf("user-a");
    bInbox = await inboxOf("user-b");
    expect(aInbox.notifications.filter((n) => n.type === "hitl")).toHaveLength(2);
    const hitls = bInbox.notifications.filter((n) => n.type === "hitl");
    expect(hitls).toHaveLength(1);
    expect(hitls[0]!.link).toEqual({ kind: "chat", appId: APP, chatId });
    expect(bInbox.unreadCount).toBe(1);
  });

  test("5. membro: A aggiunge B (B notificato) e poi lo rimuove (B notificato anche della rimozione)", async () => {
    const instanceId = await createTrip();

    const added = await addMemberToTrip(instanceId, "user-b");
    expect(added.status).toBe(201);

    let bInbox = await inboxOf("user-b");
    expect(bInbox.unreadCount).toBe(1);
    expect(bInbox.notifications).toHaveLength(1);
    expect(bInbox.notifications[0]).toMatchObject({
      recipientId: "user-b",
      instanceId,
      type: "member",
      title: `Ti ha aggiunto a ${INSTANCE_NAME}`,
      link: { kind: "instance", appId: APP },
      actorId: "user-a",
      readAt: null,
    });
    expect((await inboxOf("user-a")).notifications).toHaveLength(0);

    // B si abbona al push: la rimozione è l'unica cosa che gli resta da ricevere, perché
    // l'inbox di chi non è più membro filtra le notifiche di quell'istanza.
    const device = fakeDevice();
    const subRes = await req("POST", "/push/subscriptions", {
      user: "user-b",
      body: device,
    });
    expect(subRes.status).toBe(201);
    resetPush();

    const removed = await req(
      "DELETE",
      `/v1/instances/${instanceId}/members/user-b`,
      { user: "user-a" },
    );
    expect(removed.status).toBe(200);

    // Il push parte comunque, con il collegamento all'app (l'istanza non è più sua).
    await waitForPushCalls(1);
    expect(pushSender.calls).toHaveLength(1);
    expect(pushSender.calls[0]!.subscription.endpoint).toBe(device.endpoint);
    expect(pushSender.calls[0]!.payload).toEqual({
      title: `Ti ha rimosso da ${INSTANCE_NAME}`,
      body: "Cambio ai membri dell'istanza",
      link: { kind: "app", appId: APP },
      instanceId,
    });

    // La riga della notifica esiste davvero (B è stato notificato della rimozione)...
    const removal = allNotificationRows().find(
      (row) =>
        row.recipientId === "user-b" &&
        row.title === `Ti ha rimosso da ${INSTANCE_NAME}`,
    );
    expect(removal).toBeDefined();
    expect(removal!.type).toBe("member");
    expect(removal!.linkKind).toBe("app");
    expect(removal!.actorId).toBe("user-a");
    expect(removal!.instanceId).toBe(instanceId);

    // ...ma l'inbox di chi non è più membro non mostra più nulla di quell'istanza.
    bInbox = await inboxOf("user-b");
    expect(bInbox.notifications).toEqual([]);
    expect(bInbox.unreadCount).toBe(0);
    expect((await inboxOf("user-a")).notifications).toHaveLength(0);
  });

  test("6. potatura: una notifica di ieri sparisce all'apertura dell'inbox di oggi, letta o no", async () => {
    const { instanceId, chatId } = await sharedTrip();

    // Due notifiche di ieri (una letta, una no): le scrive `notify()` con l'orologio indietro
    // di un minuto rispetto alla mezzanotte locale di oggi (lo stesso confine della potatura).
    const yesterday = new Date(startOfLocalDay(new Date()).getTime() - 60_000);
    const yesterdayAt = () => yesterday;
    const oldUnread = notify(
      db,
      {
        instanceId,
        recipientId: "user-b",
        type: "member",
        title: "Avviso di ieri (non letto)",
        link: { kind: "app", appId: APP },
        actorId: "user-a",
      },
      { now: yesterdayAt },
    );
    const oldRead = notify(
      db,
      {
        instanceId,
        recipientId: "user-b",
        type: "member",
        title: "Avviso di ieri (letto)",
        link: { kind: "app", appId: APP },
        actorId: "user-a",
      },
      { now: yesterdayAt },
    );
    expect(oldUnread).not.toBeNull();
    expect(oldRead).not.toBeNull();

    // Una la segniamo letta prima di aprire l'inbox di oggi.
    const readRes = await req("POST", `/notifications/${oldRead!.id}/read`, {
      user: "user-b",
    });
    expect(readRes.status).toBe(200);

    // Prima della GET le righe ci sono entrambe.
    const beforeIds = allNotificationRows().map((row) => row.id);
    expect(beforeIds).toEqual(
      expect.arrayContaining([oldUnread!.id, oldRead!.id]),
    );

    // Oggi arriva una menzione: è l'unica cosa che l'inbox deve mostrare.
    await sendMessage("user-a", chatId, "@bob oggi");

    const inbox = await inboxOf("user-b");
    expect(
      inbox.notifications.map((n) => n.title).sort(),
    ).toEqual(
      [
        "Alice ti ha menzionato in «Nuova chat»",
        `Ti ha aggiunto a ${INSTANCE_NAME}`,
      ].sort(),
    );
    expect(inbox.notifications.filter((n) => n.type === "mention")).toHaveLength(1);
    expect(inbox.unreadCount).toBe(1);

    // La GET di oggi ha potato entrambe le righe di ieri, letta o no.
    const afterIds = allNotificationRows().map((row) => row.id);
    expect(afterIds).not.toContain(oldUnread!.id);
    expect(afterIds).not.toContain(oldRead!.id);
  });

  test("7. preferenze: tipo spento → né riga né push; riacceso → torna", async () => {
    const { chatId } = await sharedTrip();

    // B ha un dispositivo abbonato: se una notifica nascesse, il push partirebbe.
    const device = fakeDevice();
    const subRes = await req("POST", "/push/subscriptions", {
      user: "user-b",
      body: device,
    });
    expect(subRes.status).toBe(201);
    resetPush();

    // B spegne «menzione».
    const offRes = await req("PUT", "/notifications/preferences/mention", {
      user: "user-b",
      body: { enabled: false },
    });
    expect(offRes.status).toBe(200);
    const prefs = await json<NotificationPreferencesDto>(offRes);
    expect(prefs.preferences).toEqual([
      { type: "mention", enabled: false },
      { type: "artifact", enabled: true },
      { type: "hitl", enabled: true },
      { type: "member", enabled: true },
      { type: "agent", enabled: true },
    ]);

    await sendMessage("user-a", chatId, "@bob ci sei?");
    let bInbox = await inboxOf("user-b");
    expect(bInbox.notifications.filter((n) => n.type === "mention")).toHaveLength(0);
    expect(bInbox.unreadCount).toBe(0);
    // Né riga in tabella né push.
    expect(
      allNotificationRows().filter(
        (row) => row.recipientId === "user-b" && row.type === "mention",
      ),
    ).toHaveLength(0);
    await waitForPushCalls(0);
    expect(pushSender.calls).toHaveLength(0);

    // Riaccendendolo, la menzione torna (riga + push).
    const onRes = await req("PUT", "/notifications/preferences/mention", {
      user: "user-b",
      body: { enabled: true },
    });
    expect(onRes.status).toBe(200);

    await sendMessage("user-a", chatId, "@bob bentornato");
    bInbox = await inboxOf("user-b");
    expect(bInbox.notifications.filter((n) => n.type === "mention")).toHaveLength(1);
    expect(bInbox.unreadCount).toBe(1);
    await waitForPushCalls(1);
    expect(pushSender.calls).toHaveLength(1);
    expect(pushSender.calls[0]!.payload.body).toBe("Ti ha menzionato in chat");
  });

  test("8. Web Push (servizio finto): con abbonamento e senza presenza parte; con presenza no", async () => {
    const { instanceId, chatId } = await sharedTrip();
    const device = fakeDevice();

    const keyRes = await req("GET", "/push/public-key", { user: "user-b" });
    expect(keyRes.status).toBe(200);
    expect(await json(keyRes)).toEqual({
      enabled: true,
      publicKey: vapid.publicKey,
    });

    const subRes = await req("POST", "/push/subscriptions", {
      user: "user-b",
      body: device,
    });
    expect(subRes.status).toBe(201);
    expect(
      (await json<RegisterPushSubscriptionDto>(subRes)).subscription.endpoint,
    ).toBe(device.endpoint);
    resetPush();

    // Senza presenza: la menzione nasce e il push parte verso il dispositivo di B.
    await sendMessage("user-a", chatId, "@bob ti cercano");
    const firstInbox = await inboxOf("user-b");
    expect(firstInbox.notifications.filter((n) => n.type === "mention")).toHaveLength(1);
    await waitForPushCalls(1);
    expect(pushSender.calls).toHaveLength(1);
    expect(pushSender.calls[0]!.subscription.userId).toBe("user-b");
    expect(pushSender.calls[0]!.subscription.endpoint).toBe(device.endpoint);
    expect(pushSender.calls[0]!.payload).toEqual({
      title: "Alice ti ha menzionato in «Nuova chat»",
      body: "Ti ha menzionato in chat",
      link: { kind: "chat", appId: APP, chatId },
      instanceId,
    });

    // Con la presenza sulla chat: nessuna riga nuova e nessun push.
    await readAllOf("user-b");
    resetPush();
    await beatOf("user-b", { appId: APP, instanceId, chatId });
    await sendMessage("user-a", chatId, "@bob ci sei?");
    const afterInbox = await inboxOf("user-b");
    expect(afterInbox.notifications.filter((n) => n.type === "mention")).toHaveLength(1);
    expect(afterInbox.unreadCount).toBe(0);
    await waitForPushCalls(0);
    expect(pushSender.calls).toHaveLength(0);
  });
});
