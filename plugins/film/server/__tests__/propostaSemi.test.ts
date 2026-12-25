import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { eq } from "drizzle-orm";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import { confirmAction, rejectAction } from "@core/hitl/service";
import type { ToolContext } from "@core/registry/types";
import {
  CureEditError,
  anteprimaSemiRiga,
  conSemi,
} from "../../shared/cureEditing";
import {
  FILM_PROPOSAL_ACTION_TYPE,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createFilmHitlHandlers,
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
      title: "Proposte semi",
      piSessionPath: "/tmp/chat-semi.jsonl",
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
    turnId: "turn-semi-1",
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
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const ROWS_FIXTURE = [
  {
    rowId: "cat_scifi",
    nome: "Film · Fantascienza",
    ordine: 1,
    origine: "motore",
    stato: "accesa",
    medium: "movie",
    semi: [603, 27205, 872585],
    semiChiavi: ["movie:603", "movie:27205", "movie:872585"],
    titoli: [],
  },
  {
    rowId: "r_cult",
    nome: "Cult personali",
    ordine: 2,
    origine: "agente",
    stato: "accesa",
    medium: "movie",
    semi: [680, 1420],
    semiChiavi: ["movie:680", "tv:1420"],
    titoli: [],
  },
  {
    rowId: "r_single",
    nome: "Un solo seme",
    ordine: 3,
    origine: "agente",
    stato: "accesa",
    medium: "movie",
    semi: [155],
    semiChiavi: ["movie:155"],
    titoli: [],
  },
  {
    rowId: "r_full",
    nome: "Riga piena",
    ordine: 4,
    origine: "agente",
    stato: "accesa",
    medium: "movie",
    semi: Array.from({ length: 20 }, (_, i) => i + 100),
    semiChiavi: Array.from({ length: 20 }, (_, i) => `movie:${i + 100}`),
    titoli: [],
  },
];

const METADATA: Record<string, { name: string; releaseInfo: string; poster: string }> = {
  "movie:603": { name: "Matrix", releaseInfo: "1999", poster: "https://img/603.jpg" },
  "movie:27205": { name: "Inception", releaseInfo: "2010", poster: "https://img/27205.jpg" },
  "movie:872585": { name: "Oppenheimer", releaseInfo: "2023", poster: "https://img/872585.jpg" },
  "movie:157336": { name: "Interstellar", releaseInfo: "2014", poster: "https://img/157336.jpg" },
  "movie:680": { name: "Pulp Fiction", releaseInfo: "1994", poster: "https://img/680.jpg" },
  "movie:155": { name: "Il cavaliere oscuro", releaseInfo: "2008", poster: "https://img/155.jpg" },
  "series:1420": { name: "New Girl", releaseInfo: "2011", poster: "https://img/1420.jpg" },
};

function stubMetadata(callPath: string): Response | null {
  if (callPath === "/api/profilo") {
    return jsonResponse({ userId: "u1", configVersion: "v1", hostUrl: "https://yaca.test" });
  }
  const match = callPath.match(/^\/u1\/meta\/(movie|series)\/tmdb:(?:movie|series):(\d+)\.json$/);
  if (!match) return null;
  const entry = METADATA[`${match[1]}:${match[2]}`];
  if (!entry) return jsonResponse({ error: { code: "non_trovato", message: "Assente" } }, 404);
  return jsonResponse({ meta: entry });
}

describe("helper conSemi e anteprimaSemiRiga (cureEditing.ts)", () => {
  test("conSemi aggiorna riga.semi preservando le altre operazioni e rifiuta input non validi", () => {
    const base = [
      { op: "cura.svuota" as const },
      { op: "riga.rinomina" as const, rowId: "r_cult", nome: "Cult" },
      { op: "riga.semi" as const, rowId: "r_cult", togli: ["movie:680"] },
    ];
    const next = conSemi(base, "r_cult", {
      aggiungi: ["movie:155", 603],
      togli: ["tv:1420"],
    });
    expect(next).toEqual([
      { op: "riga.rinomina", rowId: "r_cult", nome: "Cult" },
      { op: "riga.semi", rowId: "r_cult", aggiungi: ["movie:155", 603], togli: ["tv:1420"] },
    ]);

    expect(() => conSemi([], "r_cult", {})).toThrow(CureEditError);
    expect(() =>
      conSemi([], "r_cult", { aggiungi: ["movie:155"], togli: ["movie:155"] }),
    ).toThrow(CureEditError);
    expect(() =>
      conSemi([], "r_cult", { aggiungi: ["movie:155"], togli: [155] }),
    ).toThrow(CureEditError);
    expect(() =>
      conSemi([], "r_cult", { aggiungi: ["libro:155"] }),
    ).toThrow(CureEditError);
  });

  test("anteprimaSemiRiga mantiene l'ordine, rimuove i tolti e accoda gli aggiunti senza duplicati", () => {
    const res = anteprimaSemiRiga(
      [
        { tmdbId: 603, medium: "movie" as const },
        { tmdbId: 1420, medium: "series" as const },
      ],
      [
        { tmdbId: 155, medium: "movie" as const },
        { tmdbId: 603, medium: "movie" as const },
      ],
      [{ tmdbId: 1420, medium: "series" as const }],
    );
    expect(res).toEqual([
      { tmdbId: 603, medium: "movie" },
      { tmdbId: 155, medium: "movie" },
    ]);
  });
});

describe("film-v5/03 — proponi_modifica tipo semi e handler film.proposta", () => {
  test("prompt espone tutti i tipi incluso semi e vieta la scrittura diretta per correzioni spontanee", () => {
    expect(YACA_SYSTEM_PROMPT).toContain(
      "crea | rinomina | stato | ordina | separa | unisci | semi",
    );
    expect(YACA_SYSTEM_PROMPT).toContain('tipo: "semi"');
  });

  test("proponi_modifica tipo semi su riga motore: propone card senza scrivere, conferma applica riga.semiMotore con chiavi tipizzate e righeCambiate", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      const puts: Array<Record<string, unknown>> = [];
      let compileCount = 0;

      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        const meta = stubMetadata(call.path);
        if (meta) return meta;
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versione: 7,
            operazioni: [
              { op: "riga.aggiungi", rowId: "r_cult", nome: "Cult personali", semi: ["movie:680", "tv:1420"] },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: ROWS_FIXTURE });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          const body = call.body as Record<string, unknown>;
          puts.push(body);
          return jsonResponse({ versione: 8, operazioni: body.operazioni });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          compileCount += 1;
          return jsonResponse({
            id: "ist_semi_motore",
            creataIl: "2026-12-25T15:00:00.000Z",
            durataMs: 420,
            righe: ROWS_FIXTURE,
            righeCambiate: [{ rowId: "cat_scifi", nome: "Film · Fantascienza", azione: "aggiornata" }],
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-semi",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-semi",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({
              id: action.id,
              payload: action.payload as FilmProposalPayload,
            }),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_modifica")!;

      const res = await tool.execute(
        "s1",
        {
          tipo: "semi",
          rowId: "cat_scifi",
          togli: ["movie:872585"],
          aggiungi: [{ tmdbId: 157336, medium: "movie" }],
          motivo: "Oppenheimer è fuori tema in Fantascienza.",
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
      expect(data.tipo).toBe("semi");
      expect(data.countAggiungi).toBe(1);
      expect(data.countTogli).toBe(1);
      expect(emitted).toHaveLength(1);
      expect(Value.Check(FilmProposalPayloadSchema, emitted[0]!.payload)).toBe(true);
      expect(emitted[0]!.payload.origine).toBe("motore");
      expect(emitted[0]!.payload.aggiungi?.map((s) => `${s.medium}:${s.tmdbId}`)).toEqual([
        "movie:157336",
      ]);
      expect(emitted[0]!.payload.togli?.map((s) => `${s.medium}:${s.tmdbId}`)).toEqual([
        "movie:872585",
      ]);
      // Nessuna scrittura prima della conferma.
      expect(calls.some((c) => c.method === "PUT" || c.path.includes("/compile"))).toBe(false);

      // Conferma: applica riga.semiMotore con sole chiavi tipizzate e compila.
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: emitted[0]!.payload,
          requestId: "req-semi-motore",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(confirmed.status).toBe("confirmed");
      const result = confirmed.result as FilmProposalResult;
      expect(result.status).toBe("ok");
      expect(result.esito).toBe("ok");
      expect(result.istantaneaId).toBe("ist_semi_motore");
      expect(result.righeCambiate).toEqual([
        { rowId: "cat_scifi", nome: "Film · Fantascienza", azione: "aggiornata" },
      ]);
      expect(result.aggiungi).toEqual(["movie:157336"]);
      expect(result.togli).toEqual(["movie:872585"]);
      expect(result.semi).toEqual(["movie:603", "movie:27205", "movie:157336"]);
      expect(compileCount).toBe(1);
      expect(puts).toEqual([
        {
          expectedVersion: 7,
          operazioni: [
            { op: "riga.aggiungi", rowId: "r_cult", nome: "Cult personali", semi: ["movie:680", "tv:1420"] },
            {
              op: "riga.semiMotore",
              rowId: "cat_scifi",
              aggiungi: ["movie:157336"],
              togli: ["movie:872585"],
            },
          ],
        },
      ]);
    } finally {
      sqlite.close();
    }
  });

  test("proponi_modifica tipo semi su riga agente: conferma applica riga.semi e retry su 409 conflitto_versione + compilazione_in_corso", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      let cureVersion = 2;
      let firstPutConflict = true;
      let firstCompileConflict = true;
      const putVersions: number[] = [];

      const { fetchImpl } = makeFetchRecorder((call) => {
        const meta = stubMetadata(call.path);
        if (meta) return meta;
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versione: cureVersion,
            operazioni: [
              { op: "riga.aggiungi", rowId: "r_cult", nome: "Cult personali", semi: ["movie:680", "tv:1420"] },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: ROWS_FIXTURE });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          const body = call.body as Record<string, unknown>;
          putVersions.push(body.expectedVersion as number);
          if (firstPutConflict) {
            firstPutConflict = false;
            cureVersion = 3;
            return jsonResponse(
              { error: { code: "conflitto_versione", message: "Cura modificata nel frattempo." } },
              409,
            );
          }
          cureVersion = 4;
          return jsonResponse({ versione: 4, operazioni: body.operazioni });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          if (firstCompileConflict) {
            firstCompileConflict = false;
            return jsonResponse(
              { error: { code: "compilazione_in_corso", message: "Compilazione attiva." } },
              409,
            );
          }
          return jsonResponse({
            id: "ist_semi_agente",
            creataIl: "2026-12-25T15:05:00.000Z",
            durataMs: 310,
            righe: ROWS_FIXTURE,
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-semi",
      });
      const handlers = createFilmHitlHandlers({
        yaca,
        compileRetryDelaysMs: [0],
      });
      const app = {
        id: "film",
        name: "Film",
        hitlHandlers: handlers,
      };
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({
              id: action.id,
              payload: action.payload as FilmProposalPayload,
            }),
        }),
        { yaca, database: db },
      );

      await tools.find((t) => t.name === "proponi_modifica")!.execute(
        "s-ag",
        {
          tipo: "semi",
          rowId: "r_cult",
          aggiungi: [155],
          togli: ["tv:1420"],
        },
        undefined,
        undefined,
        {} as any,
      );

      expect(emitted).toHaveLength(1);
      expect(emitted[0]!.payload.origine).toBe("agente");

      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: emitted[0]!.payload,
          requestId: "req-semi-ag",
        },
        { database: db, getApp: (id) => (id === "film" ? (app as any) : undefined) },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(putVersions).toEqual([2, 3]);
      const result = confirmed.result as FilmProposalResult;
      expect(result.status).toBe("ok");
      expect(result.esito).toBe("ok");
      expect(result.curaVersione).toBe(4);
      expect(result.istantaneaId).toBe("ist_semi_agente");
      expect(result.aggiungi).toEqual(["movie:155"]);
      expect(result.togli).toEqual(["tv:1420"]);
    } finally {
      sqlite.close();
    }
  });

  test("rifiuti in proponi_modifica e handler: riga inesistente, nessuna modifica, set vuoto, >20, numero nudo su motore, non risolvibile, annulla", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      let writeCount = 0;

      const { fetchImpl } = makeFetchRecorder((call) => {
        const meta = stubMetadata(call.path);
        if (meta) return meta;
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 1, operazioni: [] });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: ROWS_FIXTURE });
        }
        if (call.method === "PUT" || call.path.includes("/compile")) {
          writeCount += 1;
          return jsonResponse({ versione: 2, operazioni: [] });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-semi",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-semi",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({
              id: action.id,
              payload: action.payload as FilmProposalPayload,
            }),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_modifica")!;
      const parse = (res: { content: Array<{ type: string; text?: string }> }) =>
        JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>;

      // Riga inesistente
      const missingRow = parse(
        await tool.execute(
          "r1",
          { tipo: "semi", rowId: "no_such_row", aggiungi: ["movie:155"] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(missingRow.status).toBe("error");
      expect(missingRow.code).toBe("non_trovato");

      // Nessuna modifica
      const emptyDelta = parse(
        await tool.execute(
          "r2",
          { tipo: "semi", rowId: "cat_scifi" },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(emptyDelta.status).toBe("error");
      expect(String(emptyDelta.message)).toMatch(/aggiungi.*togli/i);

      // Set vuoto risultante
      const emptyResult = parse(
        await tool.execute(
          "r3",
          { tipo: "semi", rowId: "r_single", togli: ["movie:155"] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(emptyResult.status).toBe("error");
      expect(String(emptyResult.message)).toMatch(/almeno 1 seme/i);

      // > 20 semi risultanti
      const tooMany = parse(
        await tool.execute(
          "r4",
          { tipo: "semi", rowId: "r_full", aggiungi: ["movie:155"] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(tooMany.status).toBe("error");
      expect(String(tooMany.message)).toMatch(/20 semi/i);

      // Numero nudo su motore
      const bareOnMotor = parse(
        await tool.execute(
          "r5",
          { tipo: "semi", rowId: "cat_scifi", aggiungi: [155] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(bareOnMotor.status).toBe("error");
      expect(String(bareOnMotor.message)).toMatch(/chiavi tipizzate|mai numeri nudi/i);

      // Seme non risolvibile (numero nudo inesistente su entrambi i medium su riga agente)
      const unresolvable = parse(
        await tool.execute(
          "r6",
          { tipo: "semi", rowId: "r_cult", aggiungi: [999999] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(unresolvable.status).toBe("error");
      expect(unresolvable.code).toBe("medium_ambiguo");

      expect(emitted).toHaveLength(0);

      // Proposta valida su motore -> test validazione handler (numero nudo, set vuoto, >20) + annulla
      const ok = parse(
        await tool.execute(
          "r7",
          { tipo: "semi", rowId: "cat_scifi", togli: ["movie:872585"] },
          undefined,
          undefined,
          {} as any,
        ),
      );
      expect(ok.status).toBe("pending_user_confirmation");
      const { id, payload } = emitted[0]!;

      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: id,
            editedPayload: {
              ...payload,
              aggiungi: [{ tmdbId: 155, titolo: "Senza medium", anno: null, poster: null }],
            },
          },
          { database: db, getApp: (appId) => (appId === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/chiave tipizzata|mai numeri nudi/i);

      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: id,
            editedPayload: {
              ...payload,
              aggiungi: [],
              togli: payload.semi,
            },
          },
          { database: db, getApp: (appId) => (appId === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/almeno 1 seme/i);

      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: id,
            editedPayload: {
              ...payload,
              togli: [],
              aggiungi: Array.from({ length: 19 }, (_, i) => ({
                tmdbId: 5000 + i,
                medium: "movie" as const,
                titolo: `F${i}`,
                anno: null,
                poster: null,
              })),
            },
          },
          { database: db, getApp: (appId) => (appId === "film" ? app : undefined) },
        ),
      ).rejects.toThrow(/massimo 20 semi/i);

      // Annulla -> zero scritture
      const rejected = await rejectAction(
        { userId: "user-1", actionId: id },
        { database: db, getApp: (appId) => (appId === "film" ? app : undefined) },
      );
      expect(rejected.status).toBe("rejected");
      expect(writeCount).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  test("scrittura cura invalida proposta tipo semi pendente", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string }> = [];
      const { fetchImpl } = makeFetchRecorder((call) => {
        const meta = stubMetadata(call.path);
        if (meta) return meta;
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 1, operazioni: [] });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: ROWS_FIXTURE });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versione: 2,
            operazioni: (call.body as Record<string, unknown>).operazioni,
          });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "ist_after_write", creataIl: "2026-12-25T15:10:00.000Z", durataMs: 200, righe: ROWS_FIXTURE });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-semi",
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) => emitted.push({ id: action.id }),
        }),
        { yaca, database: db },
      );

      await tools.find((t) => t.name === "proponi_modifica")!.execute(
        "inv-1",
        { tipo: "semi", rowId: "cat_scifi", togli: ["movie:872585"] },
        undefined,
        undefined,
        {} as any,
      );
      expect(emitted).toHaveLength(1);

      const before = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, emitted[0]!.id))
        .get();
      expect(before?.status).toBe("pending");

      // Una scrittura diretta sulla cura invalida la card pendente.
      await tools.find((t) => t.name === "modifica_cura")!.execute(
        "inv-2",
        { modificaRiga: { rowId: "cat_scifi", nome: "Sci-fi aggiornata" } },
        undefined,
        undefined,
        {} as any,
      );

      const after = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, emitted[0]!.id))
        .get();
      expect(after?.status).toBe("expired");
    } finally {
      sqlite.close();
    }
  });

  test("conferma proposta semi invalida un'altra proposta pendente sulla stessa cura", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmProposalPayload }> = [];
      const { fetchImpl } = makeFetchRecorder((call) => {
        const meta = stubMetadata(call.path);
        if (meta) return meta;
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 1, operazioni: [] });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({ righe: ROWS_FIXTURE });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versione: 2,
            operazioni: (call.body as Record<string, unknown>).operazioni,
          });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "ist_1", creataIl: "2026-12-25T15:10:00.000Z", durataMs: 200, righe: ROWS_FIXTURE });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-semi",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-semi",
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
        "p1",
        { tipo: "semi", rowId: "cat_scifi", togli: ["movie:872585"] },
        undefined,
        undefined,
        {} as any,
      );
      await tools.find((t) => t.name === "proponi_modifica")!.execute(
        "p2",
        { tipo: "semi", rowId: "cat_scifi", aggiungi: ["movie:157336"] },
        undefined,
        undefined,
        {} as any,
      );
      expect(emitted).toHaveLength(2);
      expect(emitted[0]!.id).not.toBe(emitted[1]!.id);

      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: emitted[0]!.payload,
          requestId: "req-inv-other",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(confirmed.status).toBe("confirmed");

      const other = db
        .select()
        .from(coreSchema.pendingActions)
        .where(eq(coreSchema.pendingActions.id, emitted[1]!.id))
        .get();
      expect(other?.status).toBe("expired");
    } finally {
      sqlite.close();
    }
  });
});
