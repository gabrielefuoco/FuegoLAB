/**
 * Ticket film-v2/04 — **mappa HITL del plugin `film` e agente diretto**.
 *
 * Cosa deve restare vero, in ordine di rischio:
 * - `film.voti` e `film.proposta` nascono `post` (non bloccano, non aprono attese);
 * - `film.elimina_profilo` e `film.svuota_cura` nascono `confirm` (si propongono e si aspettano);
 * - ogni handler dichiara i topic giusti (`film:cure:<profilo>`, `film:profilo:<id>`), e i
 *   `post` senza topic (i voti) non si toccano;
 * - le azioni dirette (tool e rotte del pannello) invalidano le proposte sulla stessa cura:
 *   un'altra cura resta, i voti restano;
 * - `scrivi_cura` con `cura.svuota` non scrive: apre la card `film.svuota_cura`; alla conferma
 *   la cura è svuotata e la home ricompilata, all'annulla niente;
 * - il prompt dice la mappa: i `post` non si aspettano, le `confirm` sì, il resto è diretto.
 */
import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { hitlNatureOf, hitlTopicsOf } from "@core/hitl/nature";
import { proposePendingAction } from "@core/hitl/propose";
import { confirmAction, rejectAction } from "@core/hitl/service";
import { HITL_WAIT_TOOL, createHitlTools } from "@core/hitl/tools";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE,
  FILM_DELETE_PROFILE_ACTION_TYPE,
  FILM_EMPTY_CURE_ACTION_TYPE,
  FILM_PROPOSAL_ACTION_TYPE,
  FILM_VOTES_ACTION_TYPE,
  FilmEmptyCurePayloadSchema,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createFilmHitlHandlers,
  createFilmTopicInvalidator,
  createTools,
  createYacaClient,
} from "../index";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

interface RecordedCall {
  url: string;
  path: string;
  method: string;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createHitlDb() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema: coreSchema });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
    .values({
      id: "user-1",
      name: "Utente",
      email: "user-1@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(coreSchema.instances)
    .values({
      id: "inst-film-1",
      appId: "film",
      name: "Cinema",
      createdAt: now,
    })
    .run();
  db.insert(coreSchema.instanceMembers)
    .values({ instanceId: "inst-film-1", userId: "user-1", role: "owner" })
    .run();
  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-1",
      userId: "user-1",
      appId: "film",
      agentId: "yaca",
      instanceId: "inst-film-1",
      title: "Mappa HITL",
      piSessionPath: "/tmp/chat-1.jsonl",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return { db, sqlite };
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    userId: "user-1",
    instanceId: "inst-film-1",
    chatInstanceId: "inst-film-1",
    authorId: "user-1",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: () => {},
    ...overrides,
  };
}

function makeFetchRecorder(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

type TestDb = ReturnType<typeof createHitlDb>["db"];

function propose(
  db: TestDb,
  input: { actionType: string; payload: unknown; turnId?: string },
): string {
  const { action } = proposePendingAction(
    {
      userId: "user-1",
      instanceId: "inst-film-1",
      proposedBy: "user-1",
      appId: "film",
      chatId: "chat-1",
      turnId: input.turnId ?? "turn-1",
      actionType: input.actionType,
      payload: input.payload,
      dedupeKey: null,
    },
    { database: db as never },
  );
  return action.id;
}

function statusOf(db: TestDb, actionId: string): string | undefined {
  return db
    .select({ status: coreSchema.pendingActions.status })
    .from(coreSchema.pendingActions)
    .where(eq(coreSchema.pendingActions.id, actionId))
    .get()?.status;
}

function waitRowOf(db: TestDb, actionId: string) {
  return db
    .select()
    .from(coreSchema.hitlWaits)
    .where(eq(coreSchema.hitlWaits.actionId, actionId))
    .get();
}

function propostaPayload(profileId?: string) {
  return {
    title: "Nuova riga \"Thriller\"",
    tipo: "crea",
    nome: "Thriller",
    semi: [{ tmdbId: 603, titolo: "Matrix", anno: "1999", poster: null }],
    ...(profileId ? { profileId } : {}),
  };
}

function votiPayload(profileId?: string) {
  return {
    title: "Vota 1 titolo visto",
    items: [
      {
        tmdbId: 603,
        titolo: "Matrix",
        anno: "1999",
        poster: null,
        choice: "salta",
      },
    ],
    ...(profileId ? { profileId } : {}),
  };
}

const filmGetApp = () => {
  const app = createFilmBackendApp({ getSecret: () => "tok-mappa" });
  return (appId: string) => (appId === "film" ? app : undefined);
};

describe("plugin film — natura e topic degli handler HITL (film-v2/04)", () => {
  test("voti e proposta sono post; elimina_profilo, cambia_tipo_profilo e svuota_cura sono confirm", () => {
    const getApp = filmGetApp();

    expect(hitlNatureOf(getApp, "film", FILM_VOTES_ACTION_TYPE)).toBe("post");
    expect(hitlNatureOf(getApp, "film", FILM_PROPOSAL_ACTION_TYPE)).toBe("post");
    expect(hitlNatureOf(getApp, "film", FILM_DELETE_PROFILE_ACTION_TYPE)).toBe(
      "confirm",
    );
    expect(
      hitlNatureOf(getApp, "film", FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE),
    ).toBe("confirm");
    expect(hitlNatureOf(getApp, "film", FILM_EMPTY_CURE_ACTION_TYPE)).toBe(
      "confirm",
    );
  });

  test("i topic si ricavano dal payload: cura per profilo (o alias active), profilo per id", () => {
    const getApp = filmGetApp();
    const topicsOf = (actionType: string, payload: unknown) =>
      hitlTopicsOf(getApp, "film", actionType, JSON.stringify(payload));

    // Proposta spontanea: cura del profilo esplicito, oppure l'alias `active`.
    expect(
      topicsOf(FILM_PROPOSAL_ACTION_TYPE, propostaPayload("p_gen")),
    ).toEqual(["film:cure:p_gen"]);
    expect(topicsOf(FILM_PROPOSAL_ACTION_TYPE, propostaPayload())).toEqual([
      "film:cure:active",
    ]);

    // Svuotamento: stessa chiave della cura.
    expect(
      topicsOf(FILM_EMPTY_CURE_ACTION_TYPE, { profileId: "p_ani" }),
    ).toEqual(["film:cure:p_ani"]);
    expect(topicsOf(FILM_EMPTY_CURE_ACTION_TYPE, {})).toEqual([
      "film:cure:active",
    ]);

    // Eliminazione profilo: l'anagrafica e anche la sua cura (sparisce con lui).
    expect(
      topicsOf(FILM_DELETE_PROFILE_ACTION_TYPE, {
        profileId: "p_ani",
        name: "Anime",
        losses: ["tutto"],
      }),
    ).toEqual(["film:profilo:p_ani", "film:cure:p_ani"]);

    // Cambio tipo profilo: anagrafica e cura (YACA cancella le istantanee del profilo).
    expect(
      topicsOf(FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE, {
        profileId: "p_ani",
        name: "Anime",
        tipoAttuale: "anime",
        tipoNuovo: "bambini",
      }),
    ).toEqual(["film:profilo:p_ani", "film:cure:p_ani"]);

    // I voti sono un post senza topic: nessuna azione diretta li invalida.
    expect(topicsOf(FILM_VOTES_ACTION_TYPE, votiPayload("p_gen"))).toEqual([]);
  });
});

describe("plugin film — le azioni dirette invalidano le proposte collegate", () => {
  test("scrivi_cura (tool) scade la proposta sulla stessa cura, non quella di un altro profilo né i voti", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const propostaGen = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_gen"),
      });
      const propostaAni = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_ani"),
      });
      // Proposta sul profilo attivo (senza profileId): chiave `film:cure:active`.
      const propostaAttivo = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload(),
      });
      const voti = propose(db, {
        actionType: FILM_VOTES_ACTION_TYPE,
        payload: votiPayload("p_gen"),
      });

      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: [{ rowId: "r_1", nome: "Drama", ordine: 1 }] });
        }
        if (call.method === "PUT" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({
            versione: 5,
            operazioni: [
              { op: "riga.rinomina", rowId: "r_1", nome: "Thriller" },
            ],
          });
        }
        if (call.method === "POST" && call.path.startsWith("/api/agent/v1/compile")) {
          return jsonResponse({ id: "ist_5", righe: [] });
        }
        return jsonResponse({}, 404);
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-mappa",
      });
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const scrivi = tools.find((t) => t.name === "scrivi_cura")!;

      const res = await scrivi.execute(
        "call-1",
        {
          operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Thriller" }],
          expectedVersion: 4,
          profileId: "p_gen",
        },
        undefined,
        undefined,
        {} as never,
      );
      const data = JSON.parse(
        (res.content[0] as { text: string }).text,
      ) as Record<string, unknown>;
      expect(data.status).toBe("ok");
      expect(calls.map((c) => c.method)).toEqual(["GET", "PUT", "POST"]);

      expect(statusOf(db, propostaGen)).toBe("expired");
      // Un altro profilo non c'entra: la sua proposta resta lì.
      expect(statusOf(db, propostaAni)).toBe("pending");
      // Scrivere su `p_gen` non tocca la proposta fatta sul profilo attivo (chiave diversa).
      expect(statusOf(db, propostaAttivo)).toBe("pending");
      // I voti sono un `post` senza topic: non si toccano mai.
      expect(statusOf(db, voti)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  test("PUT /api/film/cure dal pannello invalida la stessa cura e non le altre", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const propostaAttivo = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload(),
      });
      const propostaAltro = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_ani"),
      });
      const voti = propose(db, {
        actionType: FILM_VOTES_ACTION_TYPE,
        payload: votiPayload(),
      });

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: [{ rowId: "r_1", nome: "Vecchio", ordine: 1 }] });
        }
        if (call.method === "PUT" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({
            versione: 5,
            operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "X" }],
          });
        }
        return jsonResponse({}, 404);
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-mappa",
        resolveInstance: () => "inst-film-1",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const api = new Hono<AppEnv>();
      api.use("*", async (c, next) => {
        c.set("user", {
          id: "user-1",
          name: "Utente",
          email: "user-1@example.com",
          emailVerified: true,
          accentColor: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await next();
      });
      app.mountRoutes(api);

      // Senza `profileId`: la rotta scrive la cura del profilo attivo (chiave `active`).
      const res = await api.request("/film/cure", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "X" }],
        }),
      });
      expect(res.status).toBe(200);

      expect(statusOf(db, propostaAttivo)).toBe("expired");
      expect(statusOf(db, propostaAltro)).toBe("pending");
      expect(statusOf(db, voti)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  test("se il primo db non è utilizzabile (scoped db senza hitl_waits) l'invalidatore passa al db vero", () => {
    const { db, sqlite } = createHitlDb();
    try {
      const proposta = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_gen"),
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl: (async () =>
          jsonResponse({})) as unknown as typeof fetch,
        getSecret: () => "tok-mappa",
      });
      // Simula lo scoped db del plugin: `pending_actions` si legge, `hitl_waits` è fuori
      // confine e fa lanciare l'invalidazione → deve scattare il candidato successivo.
      const scopedRotto = {
        select() {
          throw new Error("TableBoundaryError: hitl_waits fuori dal confine");
        },
      } as never;
      const invalidate = createFilmTopicInvalidator({
        databases: [() => scopedRotto, () => db as never],
        hitlHandlers: createFilmHitlHandlers({ yaca }),
      });

      const expired = invalidate({
        userId: "user-1",
        instanceId: "inst-film-1",
        topics: ["film:cure:p_gen"],
      });
      expect(expired).toBe(1);
      expect(statusOf(db, proposta)).toBe("expired");
    } finally {
      sqlite.close();
    }
  });

  test("una scrittura fallita non invalida nulla", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const proposta = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_gen"),
      });
      const { fetchImpl } = makeFetchRecorder(
        () =>
          jsonResponse(
            { error: { code: "conflitto_versione", message: "Cambiata" } },
            409,
          ),
      );
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-mappa",
      });
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const scrivi = tools.find((t) => t.name === "scrivi_cura")!;
      const res = await scrivi.execute(
        "call-1",
        {
          operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Thriller" }],
          expectedVersion: 1,
          profileId: "p_gen",
        },
        undefined,
        undefined,
        {} as never,
      );
      const data = JSON.parse(
        (res.content[0] as { text: string }).text,
      ) as Record<string, unknown>;
      expect(data.status).toBe("error");
      expect(statusOf(db, proposta)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  test("rinomina e eliminazione profilo dal pannello invalidano i topic del profilo", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const propostaAni = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_ani"),
      });
      const eliminaAni = propose(db, {
        actionType: FILM_DELETE_PROFILE_ACTION_TYPE,
        payload: { profileId: "p_ani", name: "Anime", losses: ["tutto"] },
      });
      const eliminaGen = propose(db, {
        actionType: FILM_DELETE_PROFILE_ACTION_TYPE,
        payload: { profileId: "p_gen", name: "Generale", losses: ["tutto"] },
      });

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "PATCH" && call.path.includes("/api/profilo/profili/p_ani")) {
          return jsonResponse({ id: "p_ani", nome: "Bimbi", tipo: "anime" });
        }
        if (call.method === "DELETE" && call.path.includes("/api/profilo/profili/p_gen")) {
          return jsonResponse({
            profiloEliminato: "p_gen",
            profili: [{ id: "p_ani", nome: "Bimbi" }],
            activeProfileId: "p_ani",
            configVersion: "v9",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 404);
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-mappa",
        resolveInstance: () => "inst-film-1",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const api = new Hono<AppEnv>();
      api.use("*", async (c, next) => {
        c.set("user", {
          id: "user-1",
          name: "Utente",
          email: "user-1@example.com",
          emailVerified: true,
          accentColor: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await next();
      });
      app.mountRoutes(api);

      // Rinomina: si invalida la card di eliminazione (nome vecchio), non la cura.
      const renamed = await api.request("/film/profili/p_ani", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nome: "Bimbi" }),
      });
      expect(renamed.status).toBe(200);
      expect(statusOf(db, eliminaAni)).toBe("expired");
      expect(statusOf(db, eliminaGen)).toBe("pending");
      expect(statusOf(db, propostaAni)).toBe("pending");

      // Eliminazione: sparisce il profilo con la sua cura, quindi anche la proposta di riga.
      const deleted = await api.request("/film/profili/p_gen", {
        method: "DELETE",
      });
      expect(deleted.status).toBe(200);
      expect(statusOf(db, eliminaGen)).toBe("expired");
      expect(statusOf(db, propostaAni)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });
});

describe("plugin film — cura.svuota è una card di conferma", () => {
  test("scrivi_cura con cura.svuota non scrive: apre la card film.svuota_cura", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { calls, fetchImpl } = makeFetchRecorder(
        () => jsonResponse({}, 404),
      );
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-mappa",
      });
      const emitted: Array<{ actionType: string; payload: unknown }> = [];
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) => {
            emitted.push({
              actionType: action.actionType,
              payload: action.payload,
            });
          },
        }),
        { yaca, database: db as never },
      );
      const scrivi = tools.find((t) => t.name === "scrivi_cura")!;

      const res = await scrivi.execute(
        "call-1",
        { operazioni: [{ op: "cura.svuota" }], profileId: "p_gen" },
        undefined,
        undefined,
        {} as never,
      );
      const data = JSON.parse(
        (res.content[0] as { text: string }).text,
      ) as Record<string, unknown>;

      // Nessuna chiamata a YACA: la cura non è stata toccata.
      expect(calls).toHaveLength(0);
      expect(data.status).toBe("pending_user_confirmation");
      expect(data.deduplicated).toBe(false);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]?.actionType).toBe(FILM_EMPTY_CURE_ACTION_TYPE);
      expect(Value.Check(FilmEmptyCurePayloadSchema, emitted[0]?.payload)).toBe(
        true,
      );
      expect(emitted[0]?.payload).toMatchObject({
        title: "Svuota la cura",
        profileId: "p_gen",
      });
      const createdId = String(data.createdActionId);
      expect(statusOf(db, createdId)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  test("cura.svuota insieme ad altre operazioni è un errore e non apre card", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { calls, fetchImpl } = makeFetchRecorder(() => jsonResponse({}));
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-mappa",
      });
      const emitted: unknown[] = [];
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) => emitted.push(action),
        }),
        { yaca, database: db as never },
      );
      const scrivi = tools.find((t) => t.name === "scrivi_cura")!;
      const res = await scrivi.execute(
        "call-1",
        {
          operazioni: [
            { op: "cura.svuota" },
            { op: "riga.rinomina", rowId: "r_1", nome: "X" },
          ],
        },
        undefined,
        undefined,
        {} as never,
      );
      const data = JSON.parse(
        (res.content[0] as { text: string }).text,
      ) as Record<string, unknown>;
      expect(data.status).toBe("error");
      expect(data.code).toBe("richiesta_non_valida");
      expect(calls).toHaveLength(0);
      expect(emitted).toHaveLength(0);
      expect(
        db.select().from(coreSchema.pendingActions).all(),
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  test("film.svuota_cura alla conferma svuota la cura e ricompila; all'annulla non fa nulla", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({
            versione: 7,
            operazioni: [{ op: "riga.aggiungi", nome: "Thriller", semi: [603] }],
          });
        }
        if (call.method === "PUT" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({
            versione: 8,
            operazioni: [{ op: "cura.svuota" }],
          });
        }
        if (call.method === "POST" && call.path.startsWith("/api/agent/v1/compile")) {
          return jsonResponse({
            id: "ist_svuota",
            creataIl: "2026-12-24T10:00:00.000Z",
            durataMs: 900,
            righe: [{ rowId: "cat_1", nome: "Automatica" }],
          });
        }
        return jsonResponse({}, 404);
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-mappa",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-mappa",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const scrivi = tools.find((t) => t.name === "scrivi_cura")!;

      // Card 1: annullata → nessuna scrittura.
      const first = await scrivi.execute(
        "call-1",
        { operazioni: [{ op: "cura.svuota" }], profileId: "p_gen" },
        undefined,
        undefined,
        {} as never,
      );
      const firstId = String(
        (
          JSON.parse(
            (first.content[0] as { text: string }).text,
          ) as Record<string, unknown>
        ).createdActionId,
      );
      const rejected = await rejectAction(
        { userId: "user-1", actionId: firstId },
        { database: db as never, getApp },
      );
      expect(rejected.status).toBe("rejected");
      expect(calls).toHaveLength(0);

      // Card 2 (turno nuovo): confermata → PUT cura.svuota con la versione letta adesso, poi compile.
      const toolsTurn2 = createTools(makeCtx({ turnId: "turn-2" }), {
        yaca,
        database: db as never,
      });
      const scrivi2 = toolsTurn2.find((t) => t.name === "scrivi_cura")!;
      const second = await scrivi2.execute(
        "call-2",
        { operazioni: [{ op: "cura.svuota" }], profileId: "p_gen" },
        undefined,
        undefined,
        {} as never,
      );
      const secondId = String(
        (
          JSON.parse(
            (second.content[0] as { text: string }).text,
          ) as Record<string, unknown>
        ).createdActionId,
      );
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: secondId,
          editedPayload: { title: "Svuota la cura", profileId: "p_gen" },
        },
        { database: db as never, getApp },
      );

      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        status: "ok",
        curaVersione: 8,
        istantaneaId: "ist_svuota",
      });
      expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
        "GET /api/agent/v1/cure",
        "PUT /api/agent/v1/cure",
        "POST /api/agent/v1/compile",
      ]);
      expect(calls[1]?.body).toEqual({
        operazioni: [{ op: "cura.svuota" }],
        expectedVersion: 7,
        profileId: "p_gen",
      });
      expect(calls[2]?.body).toEqual({ profileId: "p_gen" });
    } finally {
      sqlite.close();
    }
  });

  /**
   * Regressione del collaudo utente film-v2: svuotare la cura **scrive** la cura, quindi è a
   * tutti gli effetti un'azione diretta riuscita. Senza invalidazione la proposta spontanea
   * sulla stessa cura restava `pending` a parlare di righe che non esistono più.
   */
  test("confermare film.svuota_cura invalida le proposte sulla stessa cura (non i voti né le altre cure)", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const propostaAttivo = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload(),
      });
      const propostaAltro = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_ani"),
      });
      const voti = propose(db, {
        actionType: FILM_VOTES_ACTION_TYPE,
        payload: votiPayload(),
      });

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({ versione: 7, operazioni: [] });
        }
        if (call.method === "PUT" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({ versione: 8, operazioni: [{ op: "cura.svuota" }] });
        }
        if (call.method === "POST" && call.path.startsWith("/api/agent/v1/compile")) {
          return jsonResponse({ id: "ist_svuota", righe: [] });
        }
        return jsonResponse({}, 404);
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-mappa",
      });
      // Il backend vero: handler + invalidatore legati come in produzione.
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-mappa",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);
      const tools = createTools(makeCtx(), { yaca, database: db as never });
      const scrivi = tools.find((t) => t.name === "scrivi_cura")!;

      const card = await scrivi.execute(
        "call-1",
        { operazioni: [{ op: "cura.svuota" }] },
        undefined,
        undefined,
        {} as never,
      );
      const actionId = String(
        (
          JSON.parse(
            (card.content[0] as { text: string }).text,
          ) as Record<string, unknown>
        ).createdActionId,
      );
      const confirmed = await confirmAction(
        { userId: "user-1", actionId, editedPayload: { title: "Svuota la cura" } },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");

      expect(statusOf(db, propostaAttivo)).toBe("expired");
      // Un altro profilo ha un'altra chiave: la sua proposta resta lì.
      expect(statusOf(db, propostaAltro)).toBe("pending");
      // I voti sono un `post` senza topic: non si toccano mai.
      expect(statusOf(db, voti)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  /**
   * Stessa regressione per l'eliminazione di un profilo: `plan` cancella davvero su YACA e
   * la cura di quel profilo sparisce con lui, quindi le proposte che la descrivevano non
   * hanno più nulla su cui essere applicate.
   */
  test("confermare film.elimina_profilo invalida le proposte di quel profilo e della sua cura", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const propostaProfilo = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_gen"),
      });
      const propostaAltro = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_ani"),
      });
      const votiProfilo = propose(db, {
        actionType: FILM_VOTES_ACTION_TYPE,
        payload: votiPayload("p_gen"),
      });

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (
          call.method === "DELETE" &&
          call.path.startsWith("/api/profilo/profili/p_gen")
        ) {
          return jsonResponse({
            profiloEliminato: "p_gen",
            activeProfileId: "p_ani",
            profiles: [{ id: "p_ani", name: "Anime", tipo: "anime" }],
            configVersion: 2,
            manifestChanged: false,
          });
        }
        return jsonResponse({}, 404);
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-mappa",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-mappa",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);

      const deletePayload = {
        profileId: "p_gen",
        name: "Generale",
        losses: ["Cronologia di visione di questo profilo"],
      };
      const actionId = propose(db, {
        actionType: FILM_DELETE_PROFILE_ACTION_TYPE,
        payload: deletePayload,
        turnId: "turn-2",
      });
      const confirmed = await confirmAction(
        { userId: "user-1", actionId, editedPayload: deletePayload },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");

      expect(statusOf(db, propostaProfilo)).toBe("expired");
      expect(statusOf(db, propostaAltro)).toBe("pending");
      expect(statusOf(db, votiProfilo)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  test("confermare film.cambia_tipo_profilo invalida le proposte di quel profilo e della sua cura", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const propostaProfilo = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_gen"),
      });
      const propostaAltro = propose(db, {
        actionType: FILM_PROPOSAL_ACTION_TYPE,
        payload: propostaPayload("p_ani"),
      });
      const votiProfilo = propose(db, {
        actionType: FILM_VOTES_ACTION_TYPE,
        payload: votiPayload("p_gen"),
      });

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (
          call.method === "PATCH" &&
          call.path.startsWith("/api/profilo/profili/p_gen")
        ) {
          return jsonResponse({
            profilo: { id: "p_gen", nome: "Generale", tipo: "anime" },
            activeProfileId: "p_gen",
            profiles: [
              { id: "p_gen", name: "Generale", tipo: "anime" },
              { id: "p_ani", name: "Anime", tipo: "anime" },
            ],
            configVersion: "v3",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 404);
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-mappa",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (appId: string) => (appId === "film" ? app : undefined);

      const changePayload = {
        profileId: "p_gen",
        name: "Generale",
        tipoAttuale: "generale" as const,
        tipoNuovo: "anime" as const,
      };
      const actionId = propose(db, {
        actionType: FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE,
        payload: changePayload,
        turnId: "turn-2",
      });
      const confirmed = await confirmAction(
        { userId: "user-1", actionId, editedPayload: changePayload },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");

      expect(statusOf(db, propostaProfilo)).toBe("expired");
      expect(statusOf(db, propostaAltro)).toBe("pending");
      expect(statusOf(db, votiProfilo)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });
});

describe("plugin film — hitl_wait su un post e prompt della mappa HITL", () => {
  test("hitl_wait su una card film.voti non apre attese e dice che non serve aspettare", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const voti = propose(db, {
        actionType: FILM_VOTES_ACTION_TYPE,
        payload: votiPayload("p_gen"),
      });
      const tools = createHitlTools({
        ctx: makeCtx(),
        database: db as never,
        getApp: filmGetApp(),
      });
      const wait = tools.find((t) => t.name === HITL_WAIT_TOOL)!;
      const res = await wait.execute(
        "call-1",
        { actionId: voti },
        undefined,
        undefined,
        {} as never,
      );
      const text = (res.content as Array<{ text?: string }>)
        .map((p) => p.text ?? "")
        .join("\n");
      expect(text).toMatch(/non serve aspettarl/i);
      expect(waitRowOf(db, voti)).toBeUndefined();
      expect(statusOf(db, voti)).toBe("pending");
    } finally {
      sqlite.close();
    }
  });

  test("il prompt dice la mappa: post non si aspettano, confirm sì, il resto è diretto", () => {
    // Sezione dedicata alle due nature.
    expect(YACA_SYSTEM_PROMPT).toMatch(/Card HITL: due nature/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/`post` — non si aspettano/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/`confirm` — si propongono e si aspettano/i);

    // I post del plugin stanno dalla parte dei post, le confirm dalla loro.
    const postLine = YACA_SYSTEM_PROMPT.split("\n").find((line) =>
      /`post` — non si aspettano/.test(line),
    )!;
    expect(postLine).toContain("proponi_voti");
    expect(postLine).toContain("proponi_modifica");
    expect(postLine).toMatch(/non chiamare `hitl_wait`/i);

    const confirmLine = YACA_SYSTEM_PROMPT.split("\n").find((line) =>
      /`confirm` — si propongono e si aspettano/.test(line),
    )!;
    expect(confirmLine).toContain("elimina_profilo");
    expect(confirmLine).toContain("cambia_tipo_profilo");
    expect(confirmLine).toContain("cura.svuota");
    expect(confirmLine).toMatch(/hitl_wait/);

    // Le altre scritture sono dirette.
    const directLine = YACA_SYSTEM_PROMPT.split("\n").find((line) =>
      /Tutto il resto è azione diretta/.test(line),
    )!;
    expect(directLine).toContain("scrivi_cura");
    expect(directLine).toContain("compila");
    expect(directLine).toContain("attiva_catalogo");
    expect(directLine).toContain("aggiungi_watchlist");
    expect(directLine).toContain("segna_gusto");

    // Niente più «chiedi conferma sempre» (la conferma in chat di `rimuovi_visti` resta:
    // è un'anteprima in due passi, non una card HITL).
    expect(YACA_SYSTEM_PROMPT).not.toMatch(/chiedi (sempre )?conferma sempre/i);
    expect(YACA_SYSTEM_PROMPT).not.toMatch(/chiedi (sempre|prima) conferma prima di/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/conferma:\s*true/);
  });
});
