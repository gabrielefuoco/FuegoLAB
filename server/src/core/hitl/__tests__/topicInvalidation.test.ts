/**
 * Ticket film-v2/02 — **invalidazione da azione diretta (topic)**.
 *
 * Cosa deve restare vero, in ordine di rischio:
 *
 * - una card il cui handler dichiara un topic scade (`expired`) quando un'azione diretta
 *   passa **lo stesso topic** al Core, e la sua attesa collegata si chiude `expired` senza
 *   risvegliare nessuno: vale per le `confirm` **e** per i `post` che dichiarano topic
 *   (film-v2/04: la proposta spontanea sulla cura si invalida quando la cura cambia a mano);
 * - un topic diverso non tocca nulla: niente scadenze «a pioggia»;
 * - i `post` **senza** `topics` (i voti) e gli handler **senza** `topics` non si toccano mai;
 * - lo scope è **utente + app** (opzionalmente una istanza): funziona da una rotta di
 *   pannello, dove non esiste una chat;
 * - un'azione diretta **fallita** non invalida: la chiamata la fa il chiamante solo dopo
 *   la scrittura riuscita, e il helper è comunque difensivo (payload illeggibile o
 *   `topics` che lancia = nessun topic, mai un errore);
 * - la chiamata è idempotente: una card già risolta non si tocca.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { Type } from "typebox";
import type { SessionUser } from "../../auth/auth";
import type { AppEnv } from "../../auth/types";
import {
  chatQueue,
  chatSessions,
  hitlWaits,
  instances,
  pendingActions,
} from "../../db/schema";
import { errorHandler } from "../../http/errors";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { defineHitlHandler } from "../handlerTypes";
import { invalidatePendingActionsByTopics } from "../expiry";
import { proposePendingAction } from "../propose";
import { openHitlWait } from "../waits";

const FILM_APP = "film";
const BOOKS_APP = "books";
const INST_A = "inst-film-a";
const INST_B = "inst-film-b";
const INST_BOOKS = "inst-books-a";

/**
 * Handler del plugin finto: la proposta di riga è `confirm` e dichiara il topic della cura
 * (`film:cure:<profilo>`); la variante «multi» ne dichiara due; `voti` è un `post` che —
 * dichiarando il topic della cura — si invalida quando la cura cambia a mano, mentre
 * `voti_senza_topic` è il `post` che, non dichiarando nulla, resta sempre lì.
 */
const PropostaPayload = Type.Object({
  profileId: Type.String(),
  rowId: Type.Optional(Type.String()),
  name: Type.Optional(Type.String()),
});

const ok = () => ({ ok: true });

const filmHandlers = {
  "film.proposta": defineHitlHandler({
    payloadSchema: PropostaPayload,
    topics: (payload) => `film:cure:${payload.profileId}`,
    commit: ok,
  }),
  "film.proposta_multi": defineHitlHandler({
    payloadSchema: PropostaPayload,
    topics: (payload) => [
      `film:cure:${payload.profileId}`,
      ...(payload.rowId ? [`film:riga:${payload.rowId}`] : []),
    ],
    commit: ok,
  }),
  "film.voti": defineHitlHandler({
    nature: "post",
    payloadSchema: PropostaPayload,
    // `post` con topic: non scade mai per tempo/superamento, ma l'azione diretta che tocca
    // lo stesso topic lo invalida (la card non descrive più lo stato reale).
    topics: (payload) => `film:cure:${payload.profileId}`,
    commit: ok,
  }),
  "film.voti_senza_topic": defineHitlHandler({
    nature: "post",
    payloadSchema: PropostaPayload,
    // `post` senza topic: nessuna azione diretta lo tocca.
    commit: ok,
  }),
  "film.senza_topic": defineHitlHandler({
    payloadSchema: PropostaPayload,
    commit: ok,
  }),
  "film.topic_rotto": defineHitlHandler({
    payloadSchema: Type.Any(),
    topics: () => {
      throw new Error("boom");
    },
    commit: ok,
  }),
  "film.topic_nullo": defineHitlHandler({
    payloadSchema: PropostaPayload,
    topics: () => null,
    commit: ok,
  }),
};

const booksHandlers = {
  // Stesso topic del film, ma in un'altra app: non deve mai essere toccato da `film`.
  "books.cura": defineHitlHandler({
    payloadSchema: PropostaPayload,
    topics: (payload) => `film:cure:${payload.profileId}`,
    commit: ok,
  }),
};

const testGetApp = (appId: string) =>
  appId === FILM_APP
    ? { hitlHandlers: filmHandlers }
    : appId === BOOKS_APP
      ? { hitlHandlers: booksHandlers }
      : undefined;

function fakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id === "u1" ? "Alice" : "Bob",
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

interface Harness {
  tdb: TempTestDb;
  app: Hono<AppEnv>;
  propose: (input: {
    actionType: string;
    payload: unknown;
    userId?: string;
    appId?: string;
    chatId?: string;
    instanceId?: string | null;
  }) => string;
  statusOf: (actionId: string) => string | undefined;
  waitOf: (actionId: string) => typeof hitlWaits.$inferSelect | undefined;
  /** La rotta di pannello: `PUT` diretto, senza chat nel mezzo. */
  panelPut: (
    profileId: string,
    opts?: { userId?: string; instanceId?: string; fail?: boolean },
  ) => Promise<Response>;
}

function createHarness(): Harness {
  const tdb = createTempTestDb();
  cleanups.push(tdb.cleanup);
  tdb.seedUsers([
    { id: "u1", name: "Alice", email: "alice@example.com" },
    { id: "u2", name: "Bob", email: "bob@example.com" },
  ]);
  const db = tdb.db;
  const now = new Date();

  db.insert(instances)
    .values([
      { id: INST_A, appId: FILM_APP, name: "Film A", createdAt: now },
      { id: INST_B, appId: FILM_APP, name: "Film B", createdAt: now },
      { id: INST_BOOKS, appId: BOOKS_APP, name: "Libri", createdAt: now },
    ])
    .run();

  const chat = (
    id: string,
    userId: string,
    appId: string,
    instanceId: string,
  ) => {
    db.insert(chatSessions)
      .values({
        id,
        userId,
        appId,
        agentId: "curatore",
        instanceId,
        title: id,
        piSessionPath: `${userId}/${appId}/curatore/${id}.jsonl`,
        archived: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  };
  chat("chat-a", "u1", FILM_APP, INST_A);
  chat("chat-b", "u1", FILM_APP, INST_B);
  chat("chat-u2", "u2", FILM_APP, INST_A);
  chat("chat-books", "u1", BOOKS_APP, INST_BOOKS);

  const chatFor = (userId: string, appId: string, instanceId: string) =>
    appId === BOOKS_APP
      ? "chat-books"
      : userId === "u2"
        ? "chat-u2"
        : instanceId === INST_B
          ? "chat-b"
          : "chat-a";

  const propose: Harness["propose"] = (input) => {
    const userId = input.userId ?? "u1";
    const appId = input.appId ?? FILM_APP;
    const instanceId =
      input.instanceId === undefined ? INST_A : input.instanceId;
    const chatId =
      input.chatId ??
      chatFor(userId, appId, instanceId ?? INST_A);
    const { action } = proposePendingAction(
      {
        userId,
        appId,
        chatId,
        turnId: `turn-${actionIdSeq}`,
        actionType: input.actionType,
        payload: input.payload,
        instanceId,
        proposedBy: userId,
      },
      { database: db as never },
    );
    actionIdSeq += 1;
    return action.id;
  };

  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    c.set("user", fakeUser(c.req.header("x-test-user") ?? "u1"));
    await next();
  });
  // Rotta di pannello finta: la scrittura diretta (qui non c'è chat né sessione), e
  // **solo se riesce** passa i topic al Core.
  app.put("/api/film/cure/:profileId", (c) => {
    if (c.req.query("fail") === "1") {
      return c.json({ error: "scrittura fallita" }, 500);
    }
    const instanceId = c.req.header("x-test-instance") ?? INST_A;
    const expired = invalidatePendingActionsByTopics(
      db as never,
      {
        appId: FILM_APP,
        userId: c.get("user").id,
        instanceId,
        topics: [`film:cure:${c.req.param("profileId")}`],
        getApp: testGetApp,
      },
    );
    return c.json({ ok: true, expired });
  });

  return {
    tdb,
    app,
    propose,
    statusOf: (actionId) =>
      db
        .select({ status: pendingActions.status })
        .from(pendingActions)
        .where(eq(pendingActions.id, actionId))
        .get()?.status,
    waitOf: (actionId) =>
      db
        .select()
        .from(hitlWaits)
        .where(eq(hitlWaits.actionId, actionId))
        .get(),
    panelPut: async (profileId, opts = {}) =>
      app.request(
        `/api/film/cure/${profileId}${opts.fail ? "?fail=1" : ""}`,
        {
          method: "PUT",
          headers: {
            "x-test-user": opts.userId ?? "u1",
            ...(opts.instanceId
              ? { "x-test-instance": opts.instanceId }
              : {}),
          },
        },
      ),
  };
}

let actionIdSeq = 1;

describe("invalidazione HITL per topic", () => {
  test("scade solo le card col topic in intersezione (confirm e post con topic) e chiude le attese collegate senza svegliare", async () => {
    const h = createHarness();
    const now = new Date(Date.now() + 60_000);

    const colpita = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
    });
    const multi = h.propose({
      actionType: "film.proposta_multi",
      payload: { profileId: "p1", rowId: "r_1" },
    });
    const altraCura = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p2" },
    });
    const postConTopic = h.propose({
      actionType: "film.voti",
      payload: { profileId: "p1" },
    });
    const postSenzaTopic = h.propose({
      actionType: "film.voti_senza_topic",
      payload: { profileId: "p1" },
    });
    const senzaTopic = h.propose({
      actionType: "film.senza_topic",
      payload: { profileId: "p1" },
    });
    const topicNullo = h.propose({
      actionType: "film.topic_nullo",
      payload: { profileId: "p1" },
    });

    openHitlWait(h.tdb.hitlDb, {
      id: "wait-colpita",
      userId: "u1",
      appId: FILM_APP,
      agentId: "curatore",
      chatId: "chat-a",
      openedTurnId: "turn-1",
      actionId: colpita,
    });
    openHitlWait(h.tdb.hitlDb, {
      id: "wait-altra",
      userId: "u1",
      appId: FILM_APP,
      agentId: "curatore",
      chatId: "chat-a",
      openedTurnId: "turn-1",
      actionId: altraCura,
    });

    const expired = invalidatePendingActionsByTopics(h.tdb.db as never, {
      appId: FILM_APP,
      userId: "u1",
      instanceId: INST_A,
      topics: ["film:cure:p1"],
      getApp: testGetApp,
      now,
    });

    expect(expired).toBe(3);
    expect(h.statusOf(colpita)).toBe("expired");
    expect(h.statusOf(multi)).toBe("expired");
    // Il `post` che dichiara il topic della cura si invalida come le `confirm`: la card non
    // descrive più la cura reale, anche se per natura non scadrebbe mai da sola.
    expect(h.statusOf(postConTopic)).toBe("expired");
    // Un topic diverso non invalida nulla di estraneo.
    expect(h.statusOf(altraCura)).toBe("pending");
    // I `post` senza topic e gli handler senza topic restano lì.
    expect(h.statusOf(postSenzaTopic)).toBe("pending");
    expect(h.statusOf(senzaTopic)).toBe("pending");
    expect(h.statusOf(topicNullo)).toBe("pending");

    // `resolvedAt` valorizzato con il `now` del chiamante: la riga ha smesso di essere pending.
    const row = h.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, colpita))
      .get()!;
    expect(row.resolvedAt?.getTime()).toBe(now.getTime());

    // L'attesa collegata si chiude `expired`; quella di un'altra card resta aperta.
    expect(h.waitOf(colpita)?.closedReason).toBe("expired");
    expect(h.waitOf(colpita)?.closedAt).not.toBeNull();
    expect(h.waitOf(altraCura)?.closedAt).toBeNull();
    // Nessun risveglio: una scadenza non accoda turni.
    expect(
      h.tdb.db
        .select()
        .from(chatQueue)
        .where(eq(chatQueue.chatId, "chat-a"))
        .all(),
    ).toHaveLength(0);
  });

  test("anche un topic secondario (riga) invalida la card che lo dichiara", () => {
    const h = createHarness();
    const multi = h.propose({
      actionType: "film.proposta_multi",
      payload: { profileId: "p1", rowId: "r_9" },
    });
    const altra = h.propose({
      actionType: "film.proposta_multi",
      payload: { profileId: "p2", rowId: "r_8" },
    });

    const expired = invalidatePendingActionsByTopics(h.tdb.db as never, {
      appId: FILM_APP,
      userId: "u1",
      instanceId: INST_A,
      topics: ["film:riga:r_9"],
      getApp: testGetApp,
    });

    expect(expired).toBe(1);
    expect(h.statusOf(multi)).toBe("expired");
    expect(h.statusOf(altra)).toBe("pending");
  });

  test("scope per utente, app e istanza (e la rotta di pannello invalida davvero)", async () => {
    const h = createHarness();

    // Stessa persona, stessa app, stessa cura, **altra istanza**: non si tocca.
    const altraIstanza = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
      instanceId: INST_B,
    });
    // Stessa istanza ma **altra persona**.
    const altroUtente = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
      userId: "u2",
    });
    // Stessa persona, **altra app**, stesso topic: non è affare di `film`.
    const altraApp = h.propose({
      actionType: "books.cura",
      payload: { profileId: "p1" },
      appId: BOOKS_APP,
      instanceId: INST_BOOKS,
    });
    const mia = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
    });

    // Put dal pannello, senza chat nel mezzo: la chat della card manco la nomina.
    const res = await h.panelPut("p1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, expired: 1 });

    expect(h.statusOf(mia)).toBe("expired");
    expect(h.statusOf(altraIstanza)).toBe("pending");
    expect(h.statusOf(altroUtente)).toBe("pending");
    expect(h.statusOf(altraApp)).toBe("pending");

    // Senza filtro d'istanza si prende tutto quello dell'utente in quell'app (le due istanze
    // di `film` di u1): l'azione diretta "globale" non lascia in giro card superate.
    const expireAll = invalidatePendingActionsByTopics(h.tdb.db as never, {
      appId: FILM_APP,
      userId: "u1",
      topics: ["film:cure:p1"],
      getApp: testGetApp,
    });
    expect(expireAll).toBe(1);
    expect(h.statusOf(altraIstanza)).toBe("expired");
    expect(h.statusOf(altroUtente)).toBe("pending");
    expect(h.statusOf(altraApp)).toBe("pending");
  });

  test("azione diretta fallita: nessuna chiamata, nessuna invalidazione", async () => {
    const h = createHarness();
    const card = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
    });

    const res = await h.panelPut("p1", { fail: true });
    expect(res.status).toBe(500);
    expect(h.statusOf(card)).toBe("pending");
  });

  test("idempotente: una card già risolta non si tocca e la seconda chiamata non fa nulla", () => {
    const h = createHarness();
    const scaduta = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
    });
    const confermata = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
    });
    const rifiutata = h.propose({
      actionType: "film.proposta",
      payload: { profileId: "p1" },
    });
    const when = new Date("2026-01-01T10:00:00Z");
    h.tdb.db
      .update(pendingActions)
      .set({ status: "confirmed", resolvedAt: when, decidedBy: "u1" })
      .where(eq(pendingActions.id, confermata))
      .run();
    h.tdb.db
      .update(pendingActions)
      .set({ status: "rejected", resolvedAt: when, decidedBy: "u1" })
      .where(eq(pendingActions.id, rifiutata))
      .run();

    const params = {
      appId: FILM_APP,
      userId: "u1",
      instanceId: INST_A,
      topics: ["film:cure:p1"],
      getApp: testGetApp,
    };
    expect(
      invalidatePendingActionsByTopics(h.tdb.db as never, params),
    ).toBe(1);
    expect(h.statusOf(scaduta)).toBe("expired");
    expect(h.statusOf(confermata)).toBe("confirmed");
    expect(h.statusOf(rifiutata)).toBe("rejected");

    // Seconda chiamata: nessuna pending in intersezione, nessun effetto.
    expect(
      invalidatePendingActionsByTopics(h.tdb.db as never, params),
    ).toBe(0);
    // E le risolte non hanno cambiato data di decisione.
    const row = h.tdb.db
      .select()
      .from(pendingActions)
      .where(eq(pendingActions.id, confermata))
      .get()!;
    expect(row.resolvedAt?.getTime()).toBe(when.getTime());
  });

  test("difensivo: topics che lancia o payload non oggetto non rompono nulla", () => {
    const h = createHarness();
    const rotto = h.propose({
      actionType: "film.topic_rotto",
      payload: { profileId: "p1" },
    });
    const primitivo = h.propose({
      actionType: "film.proposta",
      payload: "non-un-oggetto",
    });

    // Nessuna eccezione: semplicemente nessun topic.
    expect(
      invalidatePendingActionsByTopics(h.tdb.db as never, {
        appId: FILM_APP,
        userId: "u1",
        instanceId: INST_A,
        topics: ["film:cure:p1", "non-un-oggetto"],
        getApp: testGetApp,
      }),
    ).toBe(0);
    expect(h.statusOf(rotto)).toBe("pending");
    expect(h.statusOf(primitivo)).toBe("pending");

    // Nessun topic richiesto = nessun lavoro, nessuna query di scrittura.
    expect(
      invalidatePendingActionsByTopics(h.tdb.db as never, {
        appId: FILM_APP,
        userId: "u1",
        topics: [],
        getApp: testGetApp,
      }),
    ).toBe(0);
    // Handler non dichiarato per l'app: il helper non lancia, salta la riga.
    expect(
      invalidatePendingActionsByTopics(h.tdb.db as never, {
        appId: "app-inesistente",
        userId: "u1",
        topics: ["film:cure:p1"],
        getApp: testGetApp,
      }),
    ).toBe(0);
  });
});
