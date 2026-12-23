/**
 * Le notifiche del Core (ticket 189). Cosa deve restare vero:
 *
 * - **`notify()` scrive la riga giusta** (destinatario, istanza, tipo, titolo, link,
 *   autore, data) e la **zittisce** quando il tipo è spento nelle preferenze o quando il
 *   destinatario è presente (controllo iniettabile: qui il default è «nessuno è presente»);
 * - **`GET /api/notifications`** ritorna solo le proprie notifiche di **oggi**, con il
 *   conteggio delle non lette, e **pota** tutto ciò che non è di oggi — anche in due GET
 *   in parallelo (idempotente);
 * - **letto / non letto**: `:id/read` e `read-all`, idempotenti;
 * - **scope**: la notifica di un altro utente è un `404`, e chi è stato tolto
 *   dall'istanza non la vede più (né in lista, né per id);
 * - **preferenze**: quattro interruttori, default accesi, si leggono e si scrivono.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  NOTIFICATION_TYPES,
  type MarkNotificationReadDto,
  type MarkNotificationsReadDto,
  type NotificationDto,
  type NotificationLink,
  type NotificationPreferencesDto,
  type NotificationsDto,
} from "@fuegolab/shared/notifications";
import { Hono } from "hono";
import type { AppEnv } from "../../auth/types";
import { instanceMembers, notifications } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import {
  createHeaderAuthHono,
  makeFakeSessionUser,
} from "../../testing/fakeApp";
import { eq } from "drizzle-orm";
import { notify, setPresenceCheck } from "../notify";
import { createNotificationRoutes } from "../routes";
import { startOfLocalDay } from "../store";

const cleanups: Array<() => void> = [];

afterEach(() => {
  // La presenza è stato di modulo: ogni test la riporta al default.
  setPresenceCheck(null);
  while (cleanups.length > 0) cleanups.pop()!();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const INST_A = "inst-libri-a";
const INST_A2 = "inst-libri-a2"; // seconda istanza di Alice, per i casi «altro bersaglio»
const INST_B = "inst-libri-b";

interface Harness {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  /** Orologio del server: lo spostano i test per attraversare la mezzanotte. */
  clock: { now: Date };
  setNow: (date: Date) => void;
  get: (userId: string, path: string) => Promise<Response>;
  post: (userId: string, path: string, body?: unknown) => Promise<Response>;
  put: (userId: string, path: string, body?: unknown) => Promise<Response>;
}

function createHarness(): Harness {
  const tdb = track(createTempTestDb());
  tdb.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);

  // Alice è titolare di due istanze, Bob di una; nessuno è membro dell'istanza altrui.
  const now = new Date(2026, 11, 16, 10, 0, 0);
  tdb.sqlite.exec(`
    INSERT INTO instances (id, app_id, name, created_at) VALUES
      ('${INST_A}', 'books', 'La mia libreria', ${now.getTime()}),
      ('${INST_A2}', 'books', 'Prestiti', ${now.getTime()}),
      ('${INST_B}', 'books', 'Libreria di Bob', ${now.getTime()});
    INSERT INTO instance_members (instance_id, user_id, role) VALUES
      ('${INST_A}', 'user-a', 'owner'),
      ('${INST_A2}', 'user-a', 'owner'),
      ('${INST_B}', 'user-b', 'owner');
  `);

  const clock = { now };
  const app = createHeaderAuthHono({
    "user-a": makeFakeSessionUser("user-a", "Alice"),
    "user-b": makeFakeSessionUser("user-b", "Bob"),
  });
  app.route(
    "/api",
    createNotificationRoutes({ db: tdb.db, now: () => clock.now }),
  );

  const headers = (userId: string) => ({ "x-test-user": userId });

  return {
    tdb,
    app,
    clock,
    setNow: (date: Date) => {
      clock.now = date;
    },
    get: async (userId, path) =>
      await app.request(path, { headers: headers(userId) }),
    post: async (userId, path, body) =>
      await app.request(path, {
        method: "POST",
        headers: { ...headers(userId), "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    put: async (userId, path, body) =>
      await app.request(path, {
        method: "PUT",
        headers: { ...headers(userId), "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
  };
}

const CHAT_LINK: NotificationLink = {
  kind: "chat",
  appId: "books",
  chatId: "chat-1",
};

/** Una notifica di oggi per Alice, sull'istanza INST_A. */
function notifyAlice(
  h: Harness,
  overrides: Partial<Parameters<typeof notify>[1]> = {},
  options: Parameters<typeof notify>[2] = {},
): NotificationDto | null {
  return notify(
    h.tdb.db,
    {
      instanceId: INST_A,
      recipientId: "user-a",
      type: "mention",
      title: "Marta ti ha menzionato in «Libri del mese»",
      link: CHAT_LINK,
      actorId: "user-b",
      ...overrides,
    },
    { now: () => h.clock.now, ...options },
  );
}

async function readList(res: Response): Promise<NotificationsDto> {
  expect(res.status).toBe(200);
  return (await res.json()) as NotificationsDto;
}

function countRows(h: Harness): number {
  return h.tdb.db.select().from(notifications).all().length;
}

describe("notify()", () => {
  test("scrive la riga giusta: destinatario, istanza, tipo, titolo, link, autore, data", () => {
    const h = createHarness();
    const created = notifyAlice(h);

    expect(created).not.toBeNull();
    expect(created!.instanceId).toBe(INST_A);
    expect(created!.recipientId).toBe("user-a");
    expect(created!.type).toBe("mention");
    expect(created!.title).toBe("Marta ti ha menzionato in «Libri del mese»");
    expect(created!.link).toEqual(CHAT_LINK);
    expect(created!.actorId).toBe("user-b");
    expect(created!.createdAt).toBe(h.clock.now.toISOString());
    expect(created!.readAt).toBeNull();

    // Una riga sola, davvero in tabella.
    const rows = h.tdb.db.select().from(notifications).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(created!.id);
    expect(rows[0]!.linkKind).toBe("chat");
    expect(rows[0]!.linkAppId).toBe("books");
    expect(rows[0]!.linkChatId).toBe("chat-1");
    expect(rows[0]!.linkArtifactId).toBeNull();
    expect(rows[0]!.readAt).toBeNull();
  });

  test("actorId assente = l'agente (NULL in tabella)", () => {
    const h = createHarness();
    const created = notify(
      h.tdb.db,
      {
        instanceId: INST_A,
        recipientId: "user-a",
        type: "artifact",
        title: "Nuovo artefatto: «Serie in corso»",
        link: { kind: "artifact", appId: "books", artifactId: "art-1" },
      },
      { now: () => h.clock.now },
    );
    expect(created!.actorId).toBeNull();
    const rows = h.tdb.db.select().from(notifications).all();
    expect(rows[0]!.actorId).toBeNull();
    expect(rows[0]!.linkArtifactId).toBe("art-1");
    expect(rows[0]!.linkChatId).toBeNull();
  });

  test("il link fa il giro intero per tutte e quattro le varianti", () => {
    const h = createHarness();
    const links: NotificationLink[] = [
      { kind: "app", appId: "books" },
      { kind: "instance", appId: "books" },
      { kind: "chat", appId: "books", chatId: "chat-9" },
      { kind: "artifact", appId: "books", artifactId: "art-9" },
    ];
    for (const link of links) {
      const created = notifyAlice(h, { link, title: `link ${link.kind}` });
      expect(created!.link).toEqual(link);
    }
    expect(countRows(h)).toBe(links.length);
  });

  test("preferenza spenta per un tipo → nessuna riga (e gli altri tipi restano accesi)", async () => {
    const h = createHarness();
    // Il tipo si spegne dalla rotta, come farà l'utente.
    const off = await h.put("user-a", "/api/notifications/preferences/mention", {
      enabled: false,
    });
    expect(off.status).toBe(200);

    expect(notifyAlice(h)).toBeNull();
    expect(countRows(h)).toBe(0);

    // Un tipo acceso passa ancora.
    expect(notifyAlice(h, { type: "hitl", title: "Proposta da confermare" })).not.toBeNull();
    expect(countRows(h)).toBe(1);
  });

  test("presenza iniettata per chiamata: se è presente, non scrive", () => {
    const h = createHarness();
    const created = notifyAlice(h, {}, { presenceCheck: () => true });
    expect(created).toBeNull();
    expect(countRows(h)).toBe(0);

    // …e il controllo riceve il destinatario, l'istanza e il bersaglio del click.
    const seen: Array<{ recipientId: string; instanceId: string; link: NotificationLink }> = [];
    notifyAlice(
      h,
      {},
      {
        presenceCheck: (target) => {
          seen.push(target);
          return false;
        },
      },
    );
    expect(seen).toEqual([
      { recipientId: "user-a", instanceId: INST_A, link: CHAT_LINK },
    ]);
    expect(countRows(h)).toBe(1);
  });

  test("presenza globale (setPresenceCheck, il gancio del 190) zittisce notify()", () => {
    const h = createHarness();
    setPresenceCheck(() => true);
    expect(notifyAlice(h)).toBeNull();
    expect(countRows(h)).toBe(0);

    setPresenceCheck(null);
    expect(notifyAlice(h)).not.toBeNull();
    expect(countRows(h)).toBe(1);
  });

  test("input malformato → lancia (è un bug di chi chiama, non un fatto da nascondere)", () => {
    const h = createHarness();
    expect(() =>
      notifyAlice(h, { type: "boh" as never }),
    ).toThrow(/tipo di notifica sconosciuto/);
    expect(() =>
      notifyAlice(h, { title: "   " }),
    ).toThrow(/title obbligatorio/);
    expect(() =>
      notifyAlice(h, { link: { kind: "chat", appId: "books" } as never }),
    ).toThrow(/richiede chatId/);
    expect(() =>
      notifyAlice(h, { link: { kind: "app", appId: "" } as never }),
    ).toThrow(/appId obbligatorio/);
    expect(countRows(h)).toBe(0);
  });
});

describe("GET /api/notifications", () => {
  test("ritorna solo le proprie di oggi, con il conteggio delle non lette", async () => {
    const h = createHarness();
    const first = notifyAlice(h)!;
    h.setNow(new Date(h.clock.now.getTime() + 60_000));
    const second = notifyAlice(h, { type: "hitl", title: "Proposta da confermare" })!;
    // Una notifica di Bob non entra nella lista di Alice.
    notify(
      h.tdb.db,
      {
        instanceId: INST_B,
        recipientId: "user-b",
        type: "member",
        title: "Ti hanno aggiunto a «Libreria di Bob»",
        link: { kind: "instance", appId: "books" },
      },
      { now: () => h.clock.now },
    );
    // La prima diventa letta: il conteggio scende a 1.
    await h.post("user-a", `/api/notifications/${first.id}/read`);

    const body = await readList(await h.get("user-a", "/api/notifications"));
    expect(body.notifications.map((n) => n.id)).toEqual([second.id, first.id]);
    expect(body.notifications.every((n) => n.recipientId === "user-a")).toBe(true);
    expect(body.unreadCount).toBe(1);
    expect(body.notifications[1]!.readAt).not.toBeNull();
  });

  test("pota tutto ciò che non è di oggi — letto o no — e la potatura è globale", async () => {
    const h = createHarness();
    const ieri = new Date(2026, 11, 15, 23, 59, 59);
    const oggi = new Date(2026, 11, 16, 0, 0, 1);
    notifyAlice(h, { title: "di ieri, non letta" }, { now: () => ieri });
    notifyAlice(h, { title: "di ieri, letta" }, { now: () => ieri });
    notify(
      h.tdb.db,
      {
        instanceId: INST_B,
        recipientId: "user-b",
        type: "member",
        title: "di ieri, di Bob",
        link: { kind: "instance", appId: "books" },
      },
      { now: () => ieri },
    );
    const rowsIeri = h.tdb.db.select().from(notifications).all();
    const letta = rowsIeri.find((r) => r.title === "di ieri, letta")!;
    h.tdb.db
      .update(notifications)
      .set({ readAt: new Date(2026, 11, 15, 23, 59, 59) })
      .where(eq(notifications.id, letta.id))
      .run();
    const oggiRow = notifyAlice(h, { title: "di oggi" }, { now: () => oggi })!;
    expect(countRows(h)).toBe(4);

    const body = await readList(await h.get("user-a", "/api/notifications"));
    expect(body.notifications.map((n) => n.id)).toEqual([oggiRow.id]);
    expect(body.unreadCount).toBe(1);
    // Le tre di ieri non ci sono più in tabella: anche quella di Bob, anche quella letta.
    expect(countRows(h)).toBe(1);

    // Idempotente: una seconda GET non rompe niente e dà lo stesso risultato.
    const again = await readList(await h.get("user-a", "/api/notifications"));
    expect(again).toEqual(body);
    expect(countRows(h)).toBe(1);
  });

  test("due GET in parallelo: la potatura è idempotente, nessuna delle due fallisce", async () => {
    const h = createHarness();
    const ieri = new Date(2026, 11, 15, 12, 0, 0);
    notifyAlice(h, { title: "di ieri" }, { now: () => ieri });
    const oggiRow = notifyAlice(h, { title: "di oggi" })!;
    expect(countRows(h)).toBe(2);

    const [a, b] = await Promise.all([
      h.get("user-a", "/api/notifications"),
      h.get("user-a", "/api/notifications"),
    ]);
    const [bodyA, bodyB] = [await readList(a), await readList(b)];
    expect(bodyA.notifications.map((n) => n.id)).toEqual([oggiRow.id]);
    expect(bodyB.notifications.map((n) => n.id)).toEqual([oggiRow.id]);
    expect(countRows(h)).toBe(1);
  });

  test("il confine di «oggi» è la mezzanotte locale del server", () => {
    const h = createHarness();
    const now = new Date(2026, 11, 16, 15, 30, 0);
    const since = startOfLocalDay(now);
    expect(since.getTime()).toBe(new Date(2026, 11, 16, 0, 0, 0).getTime());
    expect(h.clock.now.getFullYear()).toBe(2026);
  });
});

describe("membro rimosso", () => {
  test("chi è stato tolto dall'istanza non vede più le sue notifiche (lista e :id/read)", async () => {
    const h = createHarness();
    const created = notifyAlice(h)!;
    // Prima: la vede.
    const before = await readList(await h.get("user-a", "/api/notifications"));
    expect(before.notifications.map((n) => n.id)).toEqual([created.id]);

    // Alice viene tolta dall'istanza INST_A (la notifica resta in tabella).
    h.tdb.db
      .delete(instanceMembers)
      .where(eq(instanceMembers.userId, "user-a"))
      .run();
    expect(countRows(h)).toBe(1);

    const after = await readList(await h.get("user-a", "/api/notifications"));
    expect(after.notifications).toEqual([]);
    expect(after.unreadCount).toBe(0);

    const read = await h.post("user-a", `/api/notifications/${created.id}/read`);
    expect(read.status).toBe(404);
    expect(countRows(h)).toBe(1);
    // E read-all non ripesca la riga invisibile: non l'ha segnata letta.
    const all = await h.post("user-a", "/api/notifications/read-all");
    expect(((await all.json()) as MarkNotificationsReadDto).marked).toBe(0);
  });
});

describe("POST /:id/read e /read-all", () => {
  test(":id/read segna letta, è idempotente e aggiorna unreadCount", async () => {
    const h = createHarness();
    const created = notifyAlice(h)!;

    const res = await h.post("user-a", `/api/notifications/${created.id}/read`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as MarkNotificationReadDto;
    expect(body.notification.id).toBe(created.id);
    expect(body.notification.readAt).toBe(h.clock.now.toISOString());
    expect(body.unreadCount).toBe(0);

    // Seconda volta: stesso esito, `readAt` non si sposta.
    h.setNow(new Date(h.clock.now.getTime() + 5_000));
    const again = (await (
      await h.post("user-a", `/api/notifications/${created.id}/read`)
    ).json()) as MarkNotificationReadDto;
    expect(again.notification.readAt).toBe(body.notification.readAt);
    expect(again.unreadCount).toBe(0);
  });

  test(":id/read di una notifica di un altro utente → 404; id inesistente → 404", async () => {
    const h = createHarness();
    const diAlice = notifyAlice(h)!;

    const altrui = await h.post("user-b", `/api/notifications/${diAlice.id}/read`);
    expect(altrui.status).toBe(404);
    expect(await altrui.json()).toMatchObject({ code: "NOT_FOUND" });

    const inesistente = await h.post("user-a", "/api/notifications/non-esiste/read");
    expect(inesistente.status).toBe(404);

    // La notifica di Alice è ancora non letta.
    const list = await readList(await h.get("user-a", "/api/notifications"));
    expect(list.unreadCount).toBe(1);
  });

  test("read-all segna le proprie (anche tante), non quelle degli altri", async () => {
    const h = createHarness();
    notifyAlice(h, { title: "uno" });
    h.setNow(new Date(h.clock.now.getTime() + 1_000));
    notifyAlice(h, { title: "due" });
    notify(
      h.tdb.db,
      {
        instanceId: INST_B,
        recipientId: "user-b",
        type: "member",
        title: "di Bob",
        link: { kind: "instance", appId: "books" },
      },
      { now: () => h.clock.now },
    );

    const res = await h.post("user-a", "/api/notifications/read-all");
    expect(res.status).toBe(200);
    const body = (await res.json()) as MarkNotificationsReadDto;
    expect(body).toEqual({ marked: 2, unreadCount: 0 });

    const listaAlice = await readList(await h.get("user-a", "/api/notifications"));
    expect(listaAlice.unreadCount).toBe(0);
    expect(listaAlice.notifications.every((n) => n.readAt !== null)).toBe(true);

    // Bob non è stato toccato.
    const listaBob = await readList(await h.get("user-b", "/api/notifications"));
    expect(listaBob.unreadCount).toBe(1);

    // Idempotente: la seconda volta non marca nulla.
    const again = (await (
      await h.post("user-a", "/api/notifications/read-all")
    ).json()) as MarkNotificationsReadDto;
    expect(again).toEqual({ marked: 0, unreadCount: 0 });
  });
});

describe("preferenze per tipo", () => {
  test("le quattro preferenze nascono accese", async () => {
    const h = createHarness();
    const res = await h.get("user-a", "/api/notifications/preferences");
    expect(res.status).toBe(200);
    const body = (await res.json()) as NotificationPreferencesDto;
    expect(body.preferences).toEqual(
      NOTIFICATION_TYPES.map((type) => ({ type, enabled: true })),
    );
  });

  test("PUT accende/spegne un tipo, e spegnerlo zittisce notify()", async () => {
    const h = createHarness();

    const off = await h.put("user-a", "/api/notifications/preferences/mention", {
      enabled: false,
    });
    expect(off.status).toBe(200);
    expect((await off.json()) as NotificationPreferencesDto).toEqual({
      preferences: [
        { type: "mention", enabled: false },
        { type: "artifact", enabled: true },
        { type: "hitl", enabled: true },
        { type: "member", enabled: true },
        { type: "agent", enabled: true },
      ],
    });

    expect(notifyAlice(h, { type: "mention" })).toBeNull();
    expect(notifyAlice(h, { type: "artifact" })).not.toBeNull();
    expect(countRows(h)).toBe(1);

    // La preferenza è di Alice, non di Bob.
    const bobPrefs = (await (
      await h.get("user-b", "/api/notifications/preferences")
    ).json()) as NotificationPreferencesDto;
    expect(bobPrefs.preferences.every((p) => p.enabled)).toBe(true);

    // Riaccendere riscrive la stessa riga (upsert).
    const on = await h.put("user-a", "/api/notifications/preferences/mention", {
      enabled: true,
    });
    expect((await on.json()) as NotificationPreferencesDto).toMatchObject({
      preferences: expect.arrayContaining([{ type: "mention", enabled: true }]),
    });
    expect(notifyAlice(h, { type: "mention" })).not.toBeNull();
  });

  test("tipo sconosciuto o corpo senza booleano → 400 VALIDATION", async () => {
    const h = createHarness();
    const badType = await h.put("user-a", "/api/notifications/preferences/boh", {
      enabled: false,
    });
    expect(badType.status).toBe(400);
    expect(await badType.json()).toMatchObject({ code: "VALIDATION" });

    const noBool = await h.put("user-a", "/api/notifications/preferences/mention", {
      enabled: "no",
    });
    expect(noBool.status).toBe(400);
    expect(await noBool.json()).toMatchObject({ code: "VALIDATION" });

    const noBody = await h.put("user-a", "/api/notifications/preferences/mention");
    expect(noBody.status).toBe(400);

    // Nessuna preferenza è stata scritta.
    const prefs = (await (
      await h.get("user-a", "/api/notifications/preferences")
    ).json()) as NotificationPreferencesDto;
    expect(prefs.preferences.every((p) => p.enabled)).toBe(true);
  });
});
