/**
 * Le **quattro sorgenti** delle notifiche (ticket 191): menzione, artefatto salvato,
 * proposta HITL dell'agente, aggiunto/rimosso da un'istanza.
 *
 * Per ciascuna cosa deve restare vero:
 * - i **destinatari** giusti (e nessuno all'attore, dove l'attore è una persona);
 * - titolo, collegamento e `actorId` giusti;
 * - **presenza** sul bersaglio → nessuna riga;
 * - **preferenza spenta** per quel tipo → nessuna riga.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import {
  chatSessions,
  instanceMembers,
  instances,
  notificationPreferences,
  notifications,
} from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { createInstanceRoutes } from "../../instances/routes";
import { PresenceStore } from "../../presence/store";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { notifyMentions } from "../../chat/mentions";
import { saveArtifact, notifyArtifactCreated } from "../../artifacts/store";
import { notifyHitlProposed } from "../../hitl/propose";
import { setPresenceCheck } from "../notify";

let tdb: TempTestDb;
let cleanup: () => void;

const INSTANCE = "inst-191";
const CHAT = "chat-191";
const APP = "books";

function fakeUser(id: string): SessionUser {
  const now = new Date();
  const name = id === "user-a" ? "Alice" : id === "user-b" ? "Bob" : "Carla";
  return {
    id,
    name,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

beforeEach(() => {
  const harness = createTempTestDb();
  tdb = harness;
  cleanup = harness.cleanup;
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
    { id: "user-c", name: "Carla", email: "carla@example.com" },
  ]);

  const now = new Date();
  tdb.db.insert(instances).values({
    id: INSTANCE,
    appId: APP,
    name: "Cracovia",
    createdAt: now,
  }).run();
  tdb.db.insert(instanceMembers).values([
    { instanceId: INSTANCE, userId: "user-a", role: "owner" },
    { instanceId: INSTANCE, userId: "user-b", role: "member" },
  ]).run();
  tdb.db.insert(chatSessions).values({
    id: CHAT,
    userId: "user-a",
    appId: APP,
    agentId: "librarian",
    instanceId: INSTANCE,
    title: "Cracovia",
    piSessionPath: `user-a/${APP}/librarian/${CHAT}.jsonl`,
    archived: false,
    createdAt: now,
    updatedAt: now,
  }).run();
});

afterEach(() => {
  setPresenceCheck(null);
  cleanup?.();
});

function notificationRows() {
  return tdb.db.select().from(notifications).all();
}

function turnOff(userId: string, type: "mention" | "artifact" | "hitl" | "member") {
  tdb.db
    .insert(notificationPreferences)
    .values({ userId, type, enabled: false })
    .run();
}

const chat = { id: CHAT, appId: APP, title: "Cracovia", instanceId: INSTANCE };
const author = { id: "user-a", name: "Alice" };

describe("sorgente: menzione", () => {
  test("destinatari, titolo, link e autore giusti; nessuna riga a chi si taglia da solo", () => {
    const written = notifyMentions(tdb.db, {
      chat,
      author,
      text: "@bob @alice @carla ci siete?",
    });
    expect(written).toBe(1);
    const rows = notificationRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.recipientId).toBe("user-b");
    expect(rows[0]!.type).toBe("mention");
    expect(rows[0]!.title).toBe("Alice ti ha menzionato in «Cracovia»");
    expect(rows[0]!.linkKind).toBe("chat");
    expect(rows[0]!.linkAppId).toBe(APP);
    expect(rows[0]!.linkChatId).toBe(CHAT);
    expect(rows[0]!.actorId).toBe("user-a");
  });

  test("chi ha la presenza su quella chat non riceve la riga", () => {
    const presence = new PresenceStore();
    presence.beat("user-b", { appId: APP, instanceId: INSTANCE, chatId: CHAT });
    setPresenceCheck(presence.isPresent);

    const written = notifyMentions(tdb.db, {
      chat,
      author,
      text: "@bob ci sei?",
    });
    expect(written).toBe(0);
    expect(notificationRows()).toHaveLength(0);

    // Un battito su un'altra chat non copre questa.
    const otherPresence = new PresenceStore();
    otherPresence.beat("user-b", {
      appId: APP,
      instanceId: INSTANCE,
      chatId: "altra-chat",
    });
    setPresenceCheck(otherPresence.isPresent);
    expect(
      notifyMentions(tdb.db, { chat, author, text: "@bob ci sei?" }),
    ).toBe(1);
  });

  test("preferenza «mention» spenta per il menzionato → nessuna riga", () => {
    turnOff("user-b", "mention");
    expect(
      notifyMentions(tdb.db, { chat, author, text: "@bob ci sei?" }),
    ).toBe(0);
    expect(notificationRows()).toHaveLength(0);
  });
});

describe("sorgente: artefatto salvato", () => {
  function createArtifact() {
    return saveArtifact(tdb.db, {
      instanceId: INSTANCE,
      appId: APP,
      path: "briefings/oggi.md",
      kind: "md",
      title: "Il briefing di oggi",
      createdByKind: "agent",
      createdBy: "curatore",
    }).artifact;
  }

  test("una riga per ogni membro (tranne l'attore), link all'artefatto, autore giusto", () => {
    const artifact = createArtifact();
    // L'agente salva: `actorId` null.
    expect(notifyArtifactCreated(tdb.db, { artifact })).toBe(2);
    const initial = notificationRows();
    expect(initial.map((row) => row.recipientId).sort()).toEqual([
      "user-a",
      "user-b",
    ]);
    for (const row of initial) {
      expect(row.type).toBe("artifact");
      expect(row.title).toBe("Nuovo artefatto: Il briefing di oggi");
      expect(row.linkKind).toBe("artifact");
      expect(row.linkArtifactId).toBe(artifact.id);
      expect(row.actorId).toBeNull();
    }

    tdb.db.delete(notifications).run();
    // Un utente lo salva: lui non si notifica.
    expect(notifyArtifactCreated(tdb.db, { artifact, actorId: "user-a" })).toBe(1);
    expect(notificationRows().map((row) => row.recipientId)).toEqual(["user-b"]);
  });

  test("chi sta guardando quell'artefatto non riceve la riga", () => {
    const artifact = createArtifact();
    const presence = new PresenceStore();
    presence.beat("user-b", {
      appId: APP,
      instanceId: INSTANCE,
      artifactId: artifact.id,
    });
    setPresenceCheck(presence.isPresent);

    expect(notifyArtifactCreated(tdb.db, { artifact })).toBe(1);
    expect(notificationRows().map((row) => row.recipientId)).toEqual(["user-a"]);
  });

  test("preferenza «artifact» spenta per un membro → nessuna riga per lui", () => {
    const artifact = createArtifact();
    turnOff("user-b", "artifact");
    expect(notifyArtifactCreated(tdb.db, { artifact })).toBe(1);
    expect(notificationRows().map((row) => row.recipientId)).toEqual(["user-a"]);
  });
});

describe("sorgente: proposta HITL dell'agente", () => {
  const action: PendingAction = {
    id: "act-1",
    appId: APP,
    chatId: CHAT,
    turnId: "turn-1",
    actionType: "book.upsert",
    status: "pending",
    payload: { title: "Il nome del libro" },
    createdAt: new Date().toISOString(),
  };

  test("tutti i membri (anche chi ha chiesto la modifica), titolo, link alla chat, attore agente", () => {
    const written = notifyHitlProposed(tdb.db, {
      action,
      agentName: "Curatore",
      instanceId: INSTANCE,
    });
    expect(written).toBe(2);
    const rows = notificationRows();
    expect(rows.map((row) => row.recipientId).sort()).toEqual([
      "user-a",
      "user-b",
    ]);
    for (const row of rows) {
      expect(row.type).toBe("hitl");
      expect(row.title).toBe("Il Curatore propone: Il nome del libro");
      expect(row.linkKind).toBe("chat");
      expect(row.linkChatId).toBe(CHAT);
      expect(row.actorId).toBeNull();
    }
  });

  test("chi è presente in quella chat non riceve la riga", () => {
    const presence = new PresenceStore();
    presence.beat("user-b", { appId: APP, instanceId: INSTANCE, chatId: CHAT });
    setPresenceCheck(presence.isPresent);

    expect(
      notifyHitlProposed(tdb.db, {
        action,
        agentName: "Curatore",
        instanceId: INSTANCE,
      }),
    ).toBe(1);
    expect(notificationRows().map((row) => row.recipientId)).toEqual(["user-a"]);
  });

  test("preferenza «hitl» spenta → nessuna riga", () => {
    turnOff("user-a", "hitl");
    turnOff("user-b", "hitl");
    expect(
      notifyHitlProposed(tdb.db, {
        action,
        agentName: "Curatore",
        instanceId: INSTANCE,
      }),
    ).toBe(0);
    expect(notificationRows()).toHaveLength(0);
  });

  test("l'oggetto breve cade sull'actionType se il payload non ha un titolo", () => {
    expect(
      notifyHitlProposed(tdb.db, {
        action: { ...action, actionType: "diet.daily_log", payload: { kcal: 500 } },
        agentName: "Curatore",
        instanceId: INSTANCE,
      }),
    ).toBe(2);
    expect(notificationRows()[0]!.title).toBe(
      "Il Curatore propone: diet.daily_log",
    );
  });
});

describe("sorgente: aggiunto / rimosso da un'istanza", () => {
  function makeApp(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.use("/api/*", async (c, next) => {
      const id = c.req.header("x-test-user") ?? "user-a";
      c.set("user", fakeUser(id));
      await next();
    });
    app.route(
      "/api",
      createInstanceRoutes({
        db: tdb.db,
        getApp: (appId) =>
          appId === APP ? { agents: { librarian: {} } } : undefined,
      }),
    );
    return app;
  }

  function call(
    app: Hono<AppEnv>,
    method: "POST" | "DELETE",
    path: string,
    user: string,
    body?: unknown,
  ): Promise<Response> {
    return Promise.resolve(
      app.request(`/api${path}`, {
        method,
        headers: {
          "x-test-user": user,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
    );
  }

  test("aggiunta: notifica la persona aggiunta, link all'istanza, attore chi l'ha aggiunta", async () => {
    const app = makeApp();
    const res = await call(
      app,
      "POST",
      `/v1/instances/${INSTANCE}/members`,
      "user-a",
      { userId: "user-c" },
    );
    expect(res.status).toBe(201);

    const rows = notificationRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.recipientId).toBe("user-c");
    expect(rows[0]!.type).toBe("member");
    expect(rows[0]!.title).toBe("Ti ha aggiunto a Cracovia");
    expect(rows[0]!.linkKind).toBe("instance");
    expect(rows[0]!.linkAppId).toBe(APP);
    expect(rows[0]!.actorId).toBe("user-a");

    // Aggiungere chi è già membro non ri-notifica.
    const again = await call(
      app,
      "POST",
      `/v1/instances/${INSTANCE}/members`,
      "user-a",
      { userId: "user-c" },
    );
    expect(again.status).toBe(200);
    expect(notificationRows()).toHaveLength(1);
  });

  test("rimozione: notifica la persona rimossa, link all'app, attore il titolare", async () => {
    const app = makeApp();
    const res = await call(
      app,
      "DELETE",
      `/v1/instances/${INSTANCE}/members/user-b`,
      "user-a",
    );
    expect(res.status).toBe(200);

    const rows = notificationRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.recipientId).toBe("user-b");
    expect(rows[0]!.type).toBe("member");
    expect(rows[0]!.title).toBe("Ti ha rimosso da Cracovia");
    expect(rows[0]!.linkKind).toBe("app");
    expect(rows[0]!.linkAppId).toBe(APP);
    expect(rows[0]!.actorId).toBe("user-a");
  });

  test("presenza: sull'istanza zittisce l'aggiunta; la rimozione (link all'app) non si sopprime", async () => {
    const presence = new PresenceStore();
    presence.beat("user-c", { appId: APP, instanceId: INSTANCE });
    setPresenceCheck(presence.isPresent);
    const app = makeApp();

    await call(app, "POST", `/v1/instances/${INSTANCE}/members`, "user-a", {
      userId: "user-c",
    });
    expect(notificationRows()).toHaveLength(0);

    // Bob è presente proprio su quell'istanza: la rimozione lo avvisa lo stesso.
    presence.beat("user-b", { appId: APP, instanceId: INSTANCE });
    await call(app, "DELETE", `/v1/instances/${INSTANCE}/members/user-b`, "user-a");
    const rows = notificationRows();
    expect(rows.map((row) => row.recipientId)).toEqual(["user-b"]);
  });

  test("preferenza «member» spenta → nessuna riga (né per aggiunta né per rimozione)", async () => {
    turnOff("user-b", "member");
    turnOff("user-c", "member");
    const app = makeApp();

    await call(app, "POST", `/v1/instances/${INSTANCE}/members`, "user-a", {
      userId: "user-c",
    });
    await call(app, "DELETE", `/v1/instances/${INSTANCE}/members/user-b`, "user-a");
    expect(notificationRows()).toHaveLength(0);
  });
});
