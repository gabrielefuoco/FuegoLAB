import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { confirmAction, rejectAction } from "@core/hitl/service";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_PROPOSAL_ACTION_TYPE,
  createFilmBackendApp,
  createTools,
  createYacaClient,
  type FilmProposalPayload,
  type FilmProposalResult,
} from "../index";
import { FilmProposalPayloadSchema } from "../hitlHandlers";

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
    .values({
      instanceId: "inst-film-1",
      userId: "user-1",
      role: "owner",
    })
    .run();
  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-1",
      userId: "user-1",
      appId: "film",
      agentId: "yaca",
      instanceId: "inst-film-1",
      title: "Proposte",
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

const BASE_ROWS = [
  {
    rowId: "cat_scifi",
    nome: "Sci-fi",
    ordine: 1,
    origine: "motore",
    stato: "accesa",
    medium: "movie",
    semi: [603, 27205],
    titoli: [],
  },
  {
    rowId: "r_natale1",
    nome: "Classici",
    ordine: 2,
    origine: "agente",
    stato: "accesa",
    medium: "movie",
    semi: [771, 680],
    titoli: [],
  },
];

describe("ticket 08 — proponi_modifica, handler film.proposta e rotta /api/film/ricerca", () => {
  test("proponi_modifica (crea) non scrive nulla su YACA, arricchisce semi con poster e deduplica", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; actionType: string; payload: FilmProposalPayload }> = [];
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 2, operazioni: [] });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: BASE_ROWS });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.path === "/usr-1/meta/movie/tmdb:movie:603.json") {
          return jsonResponse({
            meta: {
              name: "Matrix",
              releaseInfo: "1999",
              poster: "/posters/603.jpg",
            },
          });
        }
        if (call.path === "/usr-1/meta/movie/tmdb:movie:1399.json") {
          return jsonResponse({ error: { code: "non_trovato", message: "Assente" } }, 404);
        }
        if (call.path === "/usr-1/meta/series/tmdb:series:1399.json") {
          return jsonResponse({
            meta: {
              name: "Game of Thrones",
              releaseInfo: "2011",
              poster: "https://img.test/1399.jpg",
            },
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-prop",
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({
              id: action.id,
              actionType: action.actionType,
              payload: action.payload as FilmProposalPayload,
            }),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_modifica")!;

      const res = await tool.execute(
        "call-crea",
        {
          tipo: "crea",
          nome: "Thriller notturni",
          semi: [603, 1399],
          posizione: 1,
          motivo: "Ti sono piaciuti diversi titoli cupi.",
        },
        undefined,
        undefined,
        {} as any,
      );
      const data = JSON.parse((res.content[0] as { text: string }).text) as Record<
        string,
        unknown
      >;
      expect(data.status).toBe("pending_user_confirmation");
      expect(data.deduplicated).toBe(false);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]!.actionType).toBe(FILM_PROPOSAL_ACTION_TYPE);
      expect(Value.Check(FilmProposalPayloadSchema, emitted[0]!.payload)).toBe(true);
      expect(emitted[0]!.payload.title).toBe('Nuova riga "Thriller notturni"');
      // 603 esiste solo come film, 1399 solo come serie: il medium è dedotto per unicità.
      expect(emitted[0]!.payload.semi).toEqual([
        {
          tmdbId: 603,
          medium: "movie",
          titolo: "Matrix",
          anno: "1999",
          poster: "https://yaca.test/posters/603.jpg",
        },
        {
          tmdbId: 1399,
          medium: "series",
          titolo: "Game of Thrones",
          anno: "2011",
          poster: "https://img.test/1399.jpg",
        },
      ]);
      expect(emitted[0]!.payload.ordineCorrente).toEqual(["cat_scifi", "r_natale1"]);
      // Mai PUT /cure o POST /compile durante la proposta.
      expect(
        calls.some(
          (c) =>
            (c.method === "PUT" && c.path.includes("/cure")) ||
            c.path.includes("/compile"),
        ),
      ).toBe(false);

      // Deduplica nello stesso turno.
      const dup = await tool.execute(
        "call-crea-2",
        {
          tipo: "crea",
          nome: "Thriller notturni",
          semi: [1399, 603],
          posizione: 1,
        },
        undefined,
        undefined,
        {} as any,
      );
      expect(
        JSON.parse((dup.content[0] as { text: string }).text).deduplicated,
      ).toBe(true);
      expect(emitted).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });

  test("proponi_modifica rifiuta crea senza semi, duplicati, nome>32 e rowId sconosciuto", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: unknown[] = [];
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 1, operazioni: [] });
        }
        if (call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: BASE_ROWS });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-prop",
      });
      const tools = createTools(
        makeCtx({ emitHitlProposed: (action) => emitted.push(action) }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_modifica")!;

      const parse = (res: { content: Array<{ type: string; text?: string }> }) =>
        JSON.parse((res.content[0] as { text: string }).text) as Record<
          string,
          unknown
        >;

      const noSeeds = parse(
        await tool.execute(
          "c1",
          { tipo: "crea", nome: "Vuota" },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(noSeeds.status).toBe("error");
      expect(String(noSeeds.message)).toMatch(/1 a 20 semi/i);

      const dupSeeds = parse(
        await tool.execute(
          "c2",
          { tipo: "crea", nome: "Dup", semi: [603, 603] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(dupSeeds.status).toBe("error");
      expect(String(dupSeeds.message)).toMatch(/duplicato/i);

      const longName = parse(
        await tool.execute(
          "c3",
          { tipo: "crea", nome: "A".repeat(35), semi: [603] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(longName.status).toBe("error");
      expect(String(longName.message)).toMatch(/32/);

      const unknownRow = parse(
        await tool.execute(
          "c4",
          { tipo: "rinomina", rowId: "inesistente", nome: "Nuovo" },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(unknownRow.status).toBe("error");
      expect(unknownRow.code).toBe("non_trovato");

      expect(emitted).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  test("proponi_modifica su riga viva (rinomina/stato/ordina) carica i semi dalla riga viva", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: FilmProposalPayload[] = [];
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 1, operazioni: [] });
        }
        if (call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: BASE_ROWS });
        }
        if (call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.path.includes("603.json")) {
          return jsonResponse({ meta: { name: "Matrix", releaseInfo: "1999", poster: "https://img/603.jpg" } });
        }
        if (call.path.includes("27205.json")) {
          return jsonResponse({ meta: { name: "Inception", releaseInfo: "2010", poster: "https://img/27205.jpg" } });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-prop",
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push(action.payload as FilmProposalPayload),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_modifica")!;

      await tool.execute(
        "c-ren",
        { tipo: "rinomina", rowId: "cat_scifi", nome: "Fantascienza" },
        undefined,
        undefined,
        {} as any,
      );
      await tool.execute(
        "c-st",
        { tipo: "stato", rowId: "cat_scifi", acceso: false },
        undefined,
        undefined,
        {} as any,
      );
      await tool.execute(
        "c-ord",
        { tipo: "ordina", rowId: "cat_scifi", posizione: 2 },
        undefined,
        undefined,
        {} as any,
      );

      expect(emitted).toHaveLength(3);
      expect(emitted[0]?.semi.map((s) => s.tmdbId)).toEqual([603, 27205]);
      expect(emitted[0]?.origine).toBe("motore");
      expect(emitted[1]?.acceso).toBe(false);
      expect(emitted[2]?.posizione).toBe(2);
      expect(calls.some((c) => c.method === "PUT" || c.path.includes("/compile"))).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  test("conferma film.proposta applica valori MODIFICATI (nome, semi, posizione), preserva la cura e compila", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      let putBody: unknown = null;
      let compileCount = 0;

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versione: 4,
            operazioni: [
              { op: "riga.aggiungi", rowId: "r_natale1", nome: "Classici", semi: [771, 680] },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: BASE_ROWS });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          const body = call.body as Record<string, unknown>;
          putBody = body;
          return jsonResponse({
            versione: 5,
            operazioni: body.operazioni,
          });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          compileCount += 1;
          return jsonResponse({
            id: "ist_nuova",
            creataIl: "2026-12-23T22:00:00.000Z",
            durataMs: 900,
            righe: BASE_ROWS,
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-prop",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-prop",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
        }),
        { yaca, database: db },
      );

      await tools.find((t) => t.name === "proponi_modifica")!.execute(
        "c-prop",
        {
          tipo: "crea",
          rowId: "r_natale2",
          nome: "Natale",
          // Medium esplicito per seme: qui non c'è una riga viva da cui leggerlo.
          semi: [
            { tmdbId: 603, medium: "movie" },
            { tmdbId: 27205, medium: "movie" },
          ],
          posizione: 2,
        },
        undefined,
        undefined,
        {} as any,
      );

      // L'utente modifica nome, rimuove 27205, aggiunge 155 e sposta in posizione 1.
      const editedPayload: FilmProposalPayload = {
        ...emitted[0]!.payload,
        nome: "Noir di Natale",
        posizione: 1,
        semi: [
          { tmdbId: 603, titolo: "Matrix", anno: "1999", poster: null },
          { tmdbId: 155, titolo: "Il cavaliere oscuro", anno: "2008", poster: null },
        ],
      };

      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload,
          requestId: "req-prop-1",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );

      expect(confirmed.status).toBe("confirmed");
      const result = confirmed.result as FilmProposalResult;
      expect(result.status).toBe("ok");
      expect(result.nome).toBe("Noir di Natale");
      expect(result.semi).toEqual([603, 155]);
      expect(result.posizione).toBe(1);
      expect(result.curaVersione).toBe(5);
      expect(result.istantaneaId).toBe("ist_nuova");
      expect(compileCount).toBe(1);

      expect(putBody).toEqual({
        expectedVersion: 4,
        operazioni: [
          { op: "riga.aggiungi", rowId: "r_natale1", nome: "Classici", semi: [771, 680] },
          { op: "riga.aggiungi", rowId: "r_natale2", nome: "Noir di Natale", semi: [603, 155] },
          { op: "riga.ordina", ids: ["r_natale2", "cat_scifi", "r_natale1"] },
        ],
      });
    } finally {
      sqlite.close();
    }
  });

  test("conferma film.proposta gestisce rinomina (agente & motore), stato e ordina", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      const puts: Array<Record<string, unknown>> = [];

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versione: 3,
            operazioni: [
              { op: "riga.aggiungi", rowId: "r_natale1", nome: "Classici", semi: [771, 680] },
              { op: "riga.rinomina", rowId: "r_natale1", nome: "Vecchio alias" },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: BASE_ROWS });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          const body = call.body as Record<string, unknown>;
          puts.push(body);
          return jsonResponse({ versione: 4, operazioni: body.operazioni });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "ist_ok", creataIl: "2026-12-23T22:00:00.000Z", durataMs: 500, righe: [] });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-prop",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-prop",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });

      const proposeAndConfirm = async (
        turnId: string,
        params: Record<string, unknown>,
        edit?: (p: FilmProposalPayload) => FilmProposalPayload,
      ) => {
        const tools = createTools(
          makeCtx({
            turnId,
            emitHitlProposed: (action) =>
              emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
          }),
          { yaca, database: db },
        );
        await tools.find((t) => t.name === "proponi_modifica")!.execute(
          `c-${turnId}`,
          params,
          undefined,
          undefined,
          {} as any,
        );
        const item = emitted[emitted.length - 1]!;
        const finalPayload = edit ? edit(item.payload) : item.payload;
        return await confirmAction(
          {
            userId: "user-1",
            actionId: item.id,
            editedPayload: finalPayload,
            requestId: `req-${turnId}`,
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        );
      };

      // 1) Rinomina riga agente + modifica semi: aggiorna riga.aggiungi e toglie il vecchio riga.rinomina.
      await proposeAndConfirm(
        "t-ag",
        { tipo: "rinomina", rowId: "r_natale1", nome: "Cult" },
        (p) => ({
          ...p,
          nome: "Cult 90",
          semi: [{ tmdbId: 680, titolo: "Pulp Fiction", anno: "1994", poster: null }],
        }),
      );
      expect(puts[0]?.operazioni).toEqual([
        { op: "riga.aggiungi", rowId: "r_natale1", nome: "Cult 90", semi: [680] },
        { op: "riga.ordina", ids: ["cat_scifi", "r_natale1"] },
      ]);

      // 2) Stato (spegni) su riga motore.
      await proposeAndConfirm("t-st", {
        tipo: "stato",
        rowId: "cat_scifi",
        acceso: false,
      });
      expect(puts[1]?.operazioni).toContainEqual({
        op: "riga.stato",
        rowId: "cat_scifi",
        acceso: false,
      });

      // 3) Ordina riga motore al posto 2.
      await proposeAndConfirm("t-ord", {
        tipo: "ordina",
        rowId: "cat_scifi",
        posizione: 2,
      });
      expect(puts[2]?.operazioni).toContainEqual({
        op: "riga.ordina",
        ids: ["r_natale1", "cat_scifi"],
      });
    } finally {
      sqlite.close();
    }
  });

  test("validazione lato handler (nome>32, semi>20, duplicati, 0 semi), errori 400/409/503, compilazione parziale e annulla", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      let putMode: "ok" | "400" | "409" | "503" = "ok";
      let compileMode: "ok" | "503" = "ok";
      const writeCalls: RecordedCall[] = [];

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 1, operazioni: [] });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: BASE_ROWS });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          writeCalls.push(call);
          if (putMode === "400") {
            return jsonResponse(
              { error: { code: "richiesta_non_valida", message: "Seme 999999 inesistente nell'indice." } },
              400,
            );
          }
          if (putMode === "409") {
            return jsonResponse(
              { error: { code: "conflitto_versione", message: "Versione cura superata." } },
              409,
            );
          }
          if (putMode === "503") {
            return jsonResponse(
              { error: { code: "motore_giu", message: "YACA non risponde." } },
              503,
            );
          }
          return jsonResponse({ versione: 2, operazioni: (call.body as Record<string, unknown>).operazioni });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          writeCalls.push(call);
          if (compileMode === "503") {
            return jsonResponse(
              { error: { code: "motore_giu", message: "Motore offline." } },
              503,
            );
          }
          return jsonResponse({ id: "ist_1", creataIl: "2026-12-23T22:00:00.000Z", durataMs: 400, righe: [] });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-prop",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-prop",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
        }),
        { yaca, database: db },
      );

      await tools.find((t) => t.name === "proponi_modifica")!.execute(
        "c-err",
        { tipo: "crea", nome: "Noir", semi: [{ tmdbId: 603, medium: "movie" }] },
        undefined,
        undefined,
        {} as any,
      );
      const actionId = emitted[0]!.id;
      const base = emitted[0]!.payload;

      // Nome > 32
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId,
            editedPayload: { ...base, nome: "X".repeat(33) },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/32 caratteri/i);

      // 0 semi
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId,
            editedPayload: { ...base, semi: [] },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/almeno 1 seme/i);

      // > 20 semi
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId,
            editedPayload: {
              ...base,
              semi: Array.from({ length: 21 }, (_, i) => ({
                tmdbId: i + 1,
                titolo: `F${i + 1}`,
                anno: null,
                poster: null,
              })),
            },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/massimo 20 semi/i);

      // Semi duplicati
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId,
            editedPayload: {
              ...base,
              semi: [base.semi[0]!, base.semi[0]!],
            },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/duplicato/i);

      // Nessun PUT/compile è stato fatto fin qui.
      expect(writeCalls).toHaveLength(0);

      // 400 da YACA (seme inesistente): nessuna applicazione parziale, proposta resta pending.
      putMode = "400";
      await expect(
        confirmAction(
          { userId: "user-1", actionId, editedPayload: base },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/Proposta non applicata.*999999/i);

      // 409 conflitto_versione
      putMode = "409";
      await expect(
        confirmAction(
          { userId: "user-1", actionId, editedPayload: base },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/Proposta non applicata/i);

      // 503 YACA irraggiungibile
      putMode = "503";
      await expect(
        confirmAction(
          { userId: "user-1", actionId, editedPayload: base },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/Proposta non applicata/i);

      // Mai compile quando PUT fallisce.
      expect(writeCalls.some((c) => c.path.includes("/compile"))).toBe(false);

      // PUT riuscito ma compilazione fallita -> esito partial dichiarato.
      putMode = "ok";
      compileMode = "503";
      const partialRes = await confirmAction(
        {
          userId: "user-1",
          actionId,
          editedPayload: base,
          requestId: "req-partial",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(partialRes.status).toBe("confirmed");
      const partial = partialRes.result as FilmProposalResult;
      expect(partial.status).toBe("partial");
      expect(partial.compilazione.esito).toBe("errore");
      expect(partial.compilazione.code).toBe("motore_giu");
      expect(partial.message).toContain("Cura salvata, compilazione fallita");

      // Annulla: zero nuove scritture.
      const beforeReject = writeCalls.length;
      const tools2 = createTools(
        makeCtx({
          turnId: "t-reject",
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
        }),
        { yaca, database: db },
      );
      await tools2.find((t) => t.name === "proponi_modifica")!.execute(
        "c-rej",
        { tipo: "crea", nome: "Scartata", semi: [{ tmdbId: 603, medium: "movie" }] },
        undefined,
        undefined,
        {} as any,
      );
      const rejected = await rejectAction(
        { userId: "user-1", actionId: emitted[1]!.id },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(rejected.status).toBe("rejected");
      expect(writeCalls).toHaveLength(beforeReject);
    } finally {
      sqlite.close();
    }
  });

  test("GET /api/film/ricerca normalizza i titoli e rifiuta query vuota", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.path.startsWith("/api/ricerca")) {
          return jsonResponse({
            results: [
              { tmdbId: 603, titolo: "Matrix", anno: "1999-03-31", poster: "https://img/603.jpg" },
              { id: "27205", title: "Inception", year: 2010, poster: null },
              { id: "non-valido", title: "Ignorato" },
            ],
          });
        }
        return jsonResponse({}, 404);
      });

      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-search",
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

      const bad = await api.request("/film/ricerca?q=");
      expect(bad.status).toBe(400);

      const ok = await api.request("/film/ricerca?q=matrix&limit=5");
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        results: [
          { tmdbId: 603, titolo: "Matrix", anno: "1999", poster: "https://img/603.jpg" },
          { tmdbId: 27205, titolo: "Inception", anno: "2010", poster: null },
        ],
      });
    } finally {
      sqlite.close();
    }
  });

  test("proponi_modifica (separa) valida sottoinsieme, arricchisce semiRiga e applica riga.separa + compile", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const writeCalls: RecordedCall[] = [];
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({ versione: 2, operazioni: [] });
        }
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({
            righe: [
              {
                rowId: "cat_scifi",
                nome: "Sci-fi",
                ordine: 1,
                origine: "motore",
                medium: "movie",
                semi: [603, 27205, 155],
              },
            ],
          });
        }
        if (call.method === "PUT" && call.path.startsWith("/api/agent/v1/cure")) {
          writeCalls.push(call);
          return jsonResponse({
            versione: 3,
            operazioni: (call.body as { operazioni: unknown[] }).operazioni,
          });
        }
        if (call.method === "GET" && call.path.startsWith("/api/profilo")) {
          return jsonResponse({ userHandle: "u_sep" });
        }
        if (call.method === "GET" && call.path.includes("/meta/")) {
          if (call.path.includes("603")) {
            return jsonResponse({
              meta: { name: "Matrix", year: "1999", poster: "https://img/603.jpg" },
            });
          }
          if (call.path.includes("27205")) {
            return jsonResponse({
              meta: { name: "Inception", year: "2010", poster: "https://img/27205.jpg" },
            });
          }
          if (call.path.includes("155")) {
            return jsonResponse({
              meta: { name: "Il cavaliere oscuro", year: "2008", poster: "https://img/155.jpg" },
            });
          }
        }
        if (call.method === "POST" && call.path.startsWith("/api/agent/v1/compile")) {
          writeCalls.push(call);
          return jsonResponse({
            id: "ist_sep_1",
            creataIl: "2026-12-24T09:00:00.000Z",
            durataMs: 1200,
            righe: [{ rowId: "cat_scifi" }, { rowId: "r_s1234567890" }],
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        getSecret: () => "tok-sep",
        fetchImpl,
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-sep",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });

      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      const tools = createTools(
        makeCtx({
          turnId: "t-sep-1",
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_modifica")!;
      const parseJson = (res: { content: Array<{ type: string; text?: string }> }) => {
        const first = res.content[0];
        if (!first || first.type !== "text" || typeof first.text !== "string") {
          throw new Error("Atteso output testuale del tool");
        }
        return JSON.parse(first.text) as Record<string, unknown>;
      };

      // Errori di validazione nel tool: tutti i semi estratti, seme estraneo, nome > 32
      const errAll = parseJson(
        await tool.execute(
          "s1",
          {
            tipo: "separa",
            rowId: "cat_scifi",
            nome: "Tutto",
            semi: [603, 27205, 155],
          },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(errAll.status).toBe("error");
      expect(String(errAll.message)).toMatch(/almeno 1 seme/i);

      const errForeign = parseJson(
        await tool.execute(
          "s2",
          {
            tipo: "separa",
            rowId: "cat_scifi",
            nome: "Estraneo",
            semi: [999],
          },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(errForeign.status).toBe("error");
      expect(String(errForeign.message)).toMatch(/non appartiene/i);

      const errLongName = parseJson(
        await tool.execute(
          "s3",
          {
            tipo: "separa",
            rowId: "cat_scifi",
            nome: "A".repeat(33),
            semi: [603],
          },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(errLongName.status).toBe("error");
      expect(String(errLongName.message)).toMatch(/32/);

      // Caso valido: propone di estrarre Matrix da Sci-fi
      const ok = parseJson(
        await tool.execute(
          "s4",
          {
            tipo: "separa",
            rowId: "cat_scifi",
            nome: "Cyberpunk",
            semi: [603],
            motivo: "Matrix sta meglio in una riga dedicata.",
          },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(ok.status).toBe("pending_user_confirmation");
      expect(writeCalls).toHaveLength(0);
      expect(emitted).toHaveLength(1);
      const payload = emitted[0]!.payload;
      expect(payload.tipo).toBe("separa");
      expect(payload.origine).toBe("motore");
      expect(payload.semi.map((s) => s.tmdbId)).toEqual([603]);
      expect(payload.semiRiga?.map((s) => s.tmdbId)).toEqual([603, 27205, 155]);

      // Conferma con modifica nella card: aggiunge anche Inception e cambia nome
      const edited: FilmProposalPayload = {
        ...payload,
        nome: "Sci-fi mentale",
        semi: payload.semiRiga!.filter((s) => s.tmdbId === 603 || s.tmdbId === 27205),
      };

      // Se l'utente prova a confermare TUTTI i semi, il handler rifiuta prima di PUT
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: emitted[0]!.id,
            editedPayload: { ...payload, semi: payload.semiRiga! },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/almeno 1 seme/i);
      expect(writeCalls).toHaveLength(0);

      // Conferma valida -> PUT riga.separa + compile
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: edited,
          requestId: "req-sep-ok",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(writeCalls).toHaveLength(2);
      // I semi escono con la chiave tipizzata: la riga viva dichiara medium movie, quindi
      // YACA non deve risolvere l'id numerico (e non può sbagliare medium).
      expect(writeCalls[0]!.body).toEqual({
        operazioni: [
          {
            op: "riga.separa",
            rowId: "cat_scifi",
            nome: "Sci-fi mentale",
            semi: ["movie:603", "movie:27205"],
          },
        ],
        expectedVersion: 2,
      });
      expect(writeCalls[1]!.path).toBe("/api/agent/v1/compile");
    } finally {
      sqlite.close();
    }
  });

  /**
   * Contratto medium-esplicito di YACA: `righe[].semiChiavi` porta il medium di ogni seme
   * (una riga `movie` può contenere la serie 1420), e `PUT /cure` accetta le chiavi
   * tipizzate `movie:<id>` / `tv:<id>`; `proponi_modifica` accetta anche la chiave come
   * stringa nei suoi argomenti e la card mostra il medium esatto («Serie · New Girl»).
   */
  test("proponi_modifica usa semiChiavi/chiavi tipizzate in crea e separa e scrive la cura con movie:/tv:", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const puts: Array<Record<string, unknown>> = [];
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 2, operazioni: [] });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({
            righe: [
              {
                rowId: "r_mix",
                nome: "Misto",
                ordine: 1,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [1420, 603],
                semiChiavi: ["tv:1420", "movie:603"],
                titoli: [],
              },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({ userId: "u1", configVersion: "v1", hostUrl: "https://yaca.test" });
        }
        if (call.path === "/u1/meta/series/tmdb:series:1420.json") {
          return jsonResponse({
            meta: {
              name: "New Girl",
              releaseInfo: "2011-2018",
              poster: "https://img.test/new-girl.jpg",
            },
          });
        }
        if (call.path === "/u1/meta/movie/tmdb:movie:603.json") {
          return jsonResponse({
            meta: { name: "Matrix", releaseInfo: "1999", poster: "https://img.test/matrix.jpg" },
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          const body = call.body as Record<string, unknown>;
          puts.push(body);
          return jsonResponse({ versione: 3, operazioni: body.operazioni });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "ist_mix", creataIl: "2026-12-24T10:00:00.000Z", durataMs: 300, righe: [] });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-prop",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-prop",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });

      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      const proposeAndConfirm = async (
        turnId: string,
        params: Record<string, unknown>,
      ) => {
        const tools = createTools(
          makeCtx({
            turnId,
            emitHitlProposed: (action) =>
              emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
          }),
          { yaca, database: db },
        );
        const res = await tools.find((t) => t.name === "proponi_modifica")!.execute(
          `c-${turnId}`,
          params,
          undefined,
          undefined,
          {} as any,
        );
        const data = JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>;
        const item = emitted[emitted.length - 1]!;
        const confirmed = await confirmAction(
          {
            userId: "user-1",
            actionId: item.id,
            editedPayload: item.payload,
            requestId: `req-${turnId}`,
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        );
        return { data, payload: item.payload, confirmed };
      };

      // 1) Crea con chiavi tipizzate come stringhe: la card porta il medium esatto.
      const crea = await proposeAndConfirm("t-crea", {
        tipo: "crea",
        rowId: "r_serie1",
        nome: "Sitcom",
        semi: ["tv:1420", "movie:603"],
      });
      expect(crea.data.status).toBe("pending_user_confirmation");
      expect(crea.payload.semi).toEqual([
        {
          tmdbId: 1420,
          medium: "series",
          titolo: "New Girl",
          anno: "2011-2018",
          poster: "https://img.test/new-girl.jpg",
        },
        {
          tmdbId: 603,
          medium: "movie",
          titolo: "Matrix",
          anno: "1999",
          poster: "https://img.test/matrix.jpg",
        },
      ]);
      expect(puts[0]?.operazioni).toEqual([
        {
          op: "riga.aggiungi",
          rowId: "r_serie1",
          nome: "Sitcom",
          semi: ["tv:1420", "movie:603"],
        },
      ]);

      // 2) Separa: i semi vengono da `semiChiavi`, quindi 1420 resta la serie anche se
      //    la riga viva è dichiarata `medium: movie`.
      const separa = await proposeAndConfirm("t-separa", {
        tipo: "separa",
        rowId: "r_mix",
        nome: "Solo New Girl",
        semi: ["tv:1420"],
      });
      expect(separa.data.status).toBe("pending_user_confirmation");
      expect(separa.payload.semiRiga?.map((s) => s.medium)).toEqual(["series", "movie"]);
      expect(separa.payload.semi).toEqual([
        {
          tmdbId: 1420,
          medium: "series",
          titolo: "New Girl",
          anno: "2011-2018",
          poster: "https://img.test/new-girl.jpg",
        },
      ]);
      expect(puts[1]?.operazioni).toEqual([
        {
          op: "riga.separa",
          rowId: "r_mix",
          nome: "Solo New Girl",
          semi: ["tv:1420"],
        },
      ]);
    } finally {
      sqlite.close();
    }
  });

  test("proponi_modifica (unisci) arricchisce i semi di entrambe le righe, valida errori, applica riga.unisci + compile e gestisce annulla", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const writeCalls: RecordedCall[] = [];
      let putMode: "ok" | "400" = "ok";
      const rows = [
        {
          rowId: "cat_scifi",
          nome: "Sci-fi",
          ordine: 1,
          origine: "motore",
          stato: "accesa",
          medium: "movie",
          semi: [603, 27205],
          semiChiavi: ["movie:603", "movie:27205"],
          titoli: [],
        },
        {
          rowId: "r_classici",
          nome: "Classici",
          ordine: 2,
          origine: "agente",
          stato: "accesa",
          medium: "movie",
          semi: [603, 1420],
          semiChiavi: ["movie:603", "tv:1420"],
          titoli: [],
        },
        {
          rowId: "r_piena",
          nome: "Piena",
          ordine: 3,
          origine: "agente",
          stato: "accesa",
          medium: "movie",
          semi: Array.from({ length: 19 }, (_, i) => i + 100),
          titoli: [],
        },
      ];

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/cure")) {
          return jsonResponse({
            versione: 3,
            operazioni: [
              { op: "riga.aggiungi", rowId: "r_classici", nome: "Classici", semi: ["movie:603", "tv:1420"] },
            ],
          });
        }
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: rows });
        }
        if (call.method === "GET" && call.path.startsWith("/api/profilo")) {
          return jsonResponse({ userId: "u_uni", configVersion: "v1", hostUrl: "https://yaca.test" });
        }
        if (call.path.includes("603.json")) {
          return jsonResponse({ meta: { name: "Matrix", releaseInfo: "1999", poster: "https://img/603.jpg" } });
        }
        if (call.path.includes("27205.json")) {
          return jsonResponse({ meta: { name: "Inception", releaseInfo: "2010", poster: "https://img/27205.jpg" } });
        }
        if (call.path.includes("series/tmdb:series:1420.json")) {
          return jsonResponse({ meta: { name: "New Girl", releaseInfo: "2011", poster: "https://img/1420.jpg" } });
        }
        if (call.method === "PUT" && call.path.startsWith("/api/agent/v1/cure")) {
          writeCalls.push(call);
          if (putMode === "400") {
            return jsonResponse(
              { error: { code: "richiesta_non_valida", message: "Riga sconosciuta per riga.unisci: r_classici." } },
              400,
            );
          }
          return jsonResponse({
            versione: 4,
            operazioni: (call.body as { operazioni: unknown[] }).operazioni,
          });
        }
        if (call.method === "POST" && call.path.startsWith("/api/agent/v1/compile")) {
          writeCalls.push(call);
          return jsonResponse({
            id: "ist_uni_1",
            creataIl: "2026-12-24T12:00:00.000Z",
            durataMs: 850,
            righe: [{ rowId: "cat_scifi" }],
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        getSecret: () => "tok-uni",
        fetchImpl,
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-uni",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      const tools = createTools(
        makeCtx({
          turnId: "t-uni-1",
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_modifica")!;
      const parseJson = (res: { content: Array<{ type: string; text?: string }> }) =>
        JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>;

      // Errori di validazione nel tool: righe uguali, inesistente, nome > 32, > 20 semi combinati
      const errSame = parseJson(
        await tool.execute(
          "u1",
          { tipo: "unisci", righe: ["cat_scifi", "cat_scifi"], nome: "Uguali" },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(errSame.status).toBe("error");
      expect(String(errSame.message)).toMatch(/diverse/i);

      const errMissing = parseJson(
        await tool.execute(
          "u2",
          { tipo: "unisci", righe: ["cat_scifi", "inesistente"], nome: "Manca" },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(errMissing.status).toBe("error");
      expect(errMissing.code).toBe("non_trovato");

      const errLong = parseJson(
        await tool.execute(
          "u3",
          { tipo: "unisci", righe: ["cat_scifi", "r_classici"], nome: "A".repeat(33) },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(errLong.status).toBe("error");
      expect(String(errLong.message)).toMatch(/32/);

      const errTooManySeeds = parseJson(
        await tool.execute(
          "u4",
          { tipo: "unisci", righe: ["cat_scifi", "r_piena"], nome: "Troppi" },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(errTooManySeeds.status).toBe("error");
      expect(String(errTooManySeeds.message)).toMatch(/20 semi/i);

      expect(emitted).toHaveLength(0);
      expect(writeCalls).toHaveLength(0);

      // Caso valido: propone fusione di cat_scifi + r_classici (603 deduplicato, tv:1420 preservato)
      const ok = parseJson(
        await tool.execute(
          "u5",
          {
            tipo: "unisci",
            righe: ["cat_scifi", "r_classici"],
            nome: "Preferiti sera",
            motivo: "Le due righe condividono Matrix.",
          },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(ok.status).toBe("pending_user_confirmation");
      expect(ok.deduplicated).toBe(false);
      expect(writeCalls).toHaveLength(0);
      expect(emitted).toHaveLength(1);
      const payload = emitted[0]!.payload;
      expect(Value.Check(FilmProposalPayloadSchema, payload)).toBe(true);
      expect(payload.tipo).toBe("unisci");
      expect(payload.righe).toEqual(["cat_scifi", "r_classici"]);
      expect(payload.nomiRighe).toEqual(["Sci-fi", "Classici"]);
      expect(payload.semi.map((s) => `${s.medium}:${s.tmdbId}`)).toEqual([
        "movie:603",
        "movie:27205",
        "series:1420",
      ]);

      // Validazioni lato handler alla conferma: nome > 32, righe uguali
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: emitted[0]!.id,
            editedPayload: { ...payload, nome: "B".repeat(33) },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/32 caratteri/i);

      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: emitted[0]!.id,
            editedPayload: { ...payload, righe: ["cat_scifi", "cat_scifi"] },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/diverse/i);

      // Riga scomparsa lato YACA -> errore 400 leggibile
      putMode = "400";
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: emitted[0]!.id,
            editedPayload: { ...payload, nome: "Cult unificati" },
          },
          { database: db, getApp: (id) => (id === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/Proposta non applicata.*r_classici/i);

      // Conferma valida con nome modificato -> PUT riga.unisci + compile
      putMode = "ok";
      writeCalls.length = 0;
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: { ...payload, nome: "Cult unificati" },
          requestId: "req-uni-ok",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(confirmed.status).toBe("confirmed");
      const result = confirmed.result as FilmProposalResult;
      expect(result.status).toBe("ok");
      expect(result.tipo).toBe("unisci");
      expect(result.nome).toBe("Cult unificati");
      expect(result.istantaneaId).toBe("ist_uni_1");
      expect(result.message).toMatch(/Righe unite in "Cult unificati"/);
      expect(writeCalls).toHaveLength(2);
      expect(writeCalls[0]!.body).toEqual({
        operazioni: [
          { op: "riga.aggiungi", rowId: "r_classici", nome: "Classici", semi: ["movie:603", "tv:1420"] },
          { op: "riga.unisci", righe: ["cat_scifi", "r_classici"], nome: "Cult unificati" },
        ],
        expectedVersion: 3,
      });
      expect(writeCalls[1]!.path).toBe("/api/agent/v1/compile");

      // Annulla: zero nuove scritture
      const tools2 = createTools(
        makeCtx({
          turnId: "t-uni-rej",
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmProposalPayload }),
        }),
        { yaca, database: db },
      );
      await tools2.find((t) => t.name === "proponi_modifica")!.execute(
        "u-rej",
        { tipo: "unisci", righe: ["cat_scifi", "r_classici"], nome: "Scartata" },
        undefined,
        undefined,
        {} as any,
      );
      const rejected = await rejectAction(
        { userId: "user-1", actionId: emitted[1]!.id },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(rejected.status).toBe("rejected");
      expect(writeCalls).toHaveLength(2);
    } finally {
      sqlite.close();
    }
  });
});
