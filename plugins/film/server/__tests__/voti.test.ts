import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import { confirmAction, rejectAction } from "@core/hitl/service";
import type { ToolContext } from "@core/registry/types";
import {
  defaultRoutineId,
  ensureDefaultRoutine,
} from "@core/routines/defaults";
import { findRoutine, updateRoutine } from "@core/routines/store";
import {
  FILM_DEFAULT_ROUTINE,
  FILM_TOOL_LABELS,
  FILM_VOTES_ACTION_TYPE,
  FILM_VOTES_MAX_ITEMS,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createYacaClient,
  type FilmVotesPayload,
  type FilmVotesResult,
} from "../index";
import { FilmVotesPayloadSchema } from "../hitlHandlers";
import { documentiRoutineSkillFiles } from "../skills";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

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
      title: "Voti",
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

describe("ticket 07 — proponi_voti, handler film.voti e routine settimanale", () => {
  test("proponi_voti seleziona solo watched più recenti, max 5, arricchisce poster/anno con fallback series e degrado pulito", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; actionType: string; payload: FilmVotesPayload }> = [];

      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            semi: [
              // Già votati / non watched: vanno esclusi.
              { tmdbId: 603, titolo: "Matrix", tipo: "loved", at: "2026-12-22T20:00:00.000Z" },
              { tmdbId: 27205, titolo: "Inception", tipo: "liked", at: "2026-12-22T19:00:00.000Z" },
              { tmdbId: 999, titolo: "In lista", tipo: "library", at: "2026-12-22T18:00:00.000Z" },
              { tmdbId: 888, titolo: "Scartato", tipo: "negative", at: "2026-12-22T17:00:00.000Z" },
              // 7 watched in ordine sparso (più un duplicato difensivo).
              { tmdbId: 101, titolo: "Vecchio", tipo: "watched", at: "2026-10-01T10:00:00.000Z" },
              { tmdbId: 102, titolo: "Senza data", tipo: "watched", at: null },
              { tmdbId: 103, titolo: "Recente 1", tipo: "watched", at: "2026-12-20T20:00:00.000Z" },
              { tmdbId: 104, titolo: "Recente 2", tipo: "watched", at: "2026-12-19T20:00:00.000Z" },
              { tmdbId: 103, titolo: "Recente 1 dup", tipo: "watched", at: "2026-12-18T20:00:00.000Z" },
              { tmdbId: 105, titolo: "Serie recente", tipo: "watched", at: "2026-12-17T20:00:00.000Z" },
              { tmdbId: 106, titolo: "Senza meta", tipo: "watched", at: "2026-12-16T20:00:00.000Z" },
              { tmdbId: 107, titolo: "Quinto", tipo: "watched", at: "2026-12-15T20:00:00.000Z" },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.path === "/usr-1/meta/movie/tmdb:movie:103.json") {
          return jsonResponse({
            meta: {
              name: "Recente 1 (Meta)",
              releaseInfo: "2024",
              poster: "/posters/103.jpg",
            },
          });
        }
        if (call.path === "/usr-1/meta/movie/tmdb:movie:104.json") {
          return jsonResponse({
            meta: {
              name: "Recente 2",
              releaseInfo: "2023",
              poster: "https://img.test/104.jpg",
            },
          });
        }
        // 105 è una serie: movie 404 → fallback su series.
        if (call.path === "/usr-1/meta/movie/tmdb:movie:105.json") {
          return jsonResponse({ error: { code: "non_trovato", message: "Assente" } }, 404);
        }
        if (call.path === "/usr-1/meta/series/tmdb:series:105.json") {
          return jsonResponse({
            meta: {
              name: "Serie recente",
              releaseInfo: "2021-2025",
              poster: "https://img.test/105.jpg",
            },
          });
        }
        // 106 fallisce sia su movie sia su series: degrada mantenendo il titolo da /seeds.
        if (call.path.includes("106.json")) {
          return jsonResponse({ error: { code: "motore_giu", message: "Down" } }, 503);
        }
        if (call.path === "/usr-1/meta/movie/tmdb:movie:107.json") {
          return jsonResponse({
            meta: {
              name: "Quinto",
              releaseInfo: "2020",
              poster: null,
            },
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) => {
            emitted.push({
              id: action.id,
              actionType: action.actionType,
              payload: action.payload as FilmVotesPayload,
            });
          },
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_voti")!;

      const res = await tool.execute("call-1", {}, undefined, undefined, {} as any);
      const data = JSON.parse((res.content[0] as { text: string }).text) as Record<
        string,
        unknown
      >;

      expect(data.status).toBe("pending_user_confirmation");
      expect(data.count).toBe(FILM_VOTES_MAX_ITEMS);
      expect(data.deduplicated).toBe(false);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]?.actionType).toBe(FILM_VOTES_ACTION_TYPE);

      const payload = emitted[0]!.payload;
      expect(Value.Check(FilmVotesPayloadSchema, payload)).toBe(true);
      expect(payload.items).toEqual([
        {
          tmdbId: 103,
          medium: "movie",
          titolo: "Recente 1 (Meta)",
          anno: "2024",
          poster: "https://yaca.test/posters/103.jpg",
          choice: "salta",
        },
        {
          tmdbId: 104,
          medium: "movie",
          titolo: "Recente 2",
          anno: "2023",
          poster: "https://img.test/104.jpg",
          choice: "salta",
        },
        {
          tmdbId: 105,
          medium: "series",
          titolo: "Serie recente",
          anno: "2021-2025",
          poster: "https://img.test/105.jpg",
          choice: "salta",
        },
        // 106 non ha schede leggibili: degrado pulito senza medium inventato.
        {
          tmdbId: 106,
          titolo: "Senza meta",
          anno: null,
          poster: null,
          choice: "salta",
        },
        {
          tmdbId: 107,
          medium: "movie",
          titolo: "Quinto",
          anno: "2020",
          poster: null,
          choice: "salta",
        },
      ]);

      // Nessuna scrittura su /signals o /compile durante la proposta.
      expect(
        calls.some((c) => c.path.includes("/signals") || c.path.includes("/compile")),
      ).toBe(false);

      // Deduplica nello stesso turno.
      const resDup = await tool.execute("call-2", {}, undefined, undefined, {} as any);
      const dupData = JSON.parse((resDup.content[0] as { text: string }).text) as Record<
        string,
        unknown
      >;
      expect(dupData.deduplicated).toBe(true);
      expect(emitted).toHaveLength(1);

      // `quanti` rispetta un sottoinsieme più piccolo.
      const resSmall = await tool.execute(
        "call-3",
        { quanti: 2 },
        undefined,
        undefined,
        {} as any,
      );
      const smallData = JSON.parse(
        (resSmall.content[0] as { text: string }).text,
      ) as Record<string, unknown>;
      expect(smallData.count).toBe(2);
      expect(emitted).toHaveLength(2);
      expect(emitted[1]!.payload.items.map((i) => i.tmdbId)).toEqual([103, 104]);
    } finally {
      sqlite.close();
    }
  });

  test("proponi_voti senza titoli watched non crea nessuna card; errore YACA gestito in modo pulito", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      let mode: "empty" | "error" = "empty";
      const emitted: unknown[] = [];

      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.path === "/api/agent/v1/seeds") {
          if (mode === "error") {
            return jsonResponse(
              { error: { code: "motore_giu", message: "YACA non risponde." } },
              503,
            );
          }
          return jsonResponse({
            semi: [
              { tmdbId: 603, titolo: "Matrix", tipo: "loved", at: "2026-12-20T00:00:00.000Z" },
            ],
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) => emitted.push(action),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_voti")!;

      const emptyRes = await tool.execute("call-e", {}, undefined, undefined, {} as any);
      const emptyData = JSON.parse(
        (emptyRes.content[0] as { text: string }).text,
      ) as Record<string, unknown>;
      expect(emptyData.status).toBe("ok");
      expect(emptyData.proposed).toBe(false);
      expect(emptyData.count).toBe(0);
      expect(String(emptyData.message).toLowerCase()).toContain("nessun titolo");
      expect(emitted).toHaveLength(0);

      mode = "error";
      const errRes = await tool.execute("call-err", {}, undefined, undefined, {} as any);
      const errData = JSON.parse(
        (errRes.content[0] as { text: string }).text,
      ) as Record<string, unknown>;
      expect(errData.status).toBe("error");
      expect(errData.code).toBe("motore_giu");
      expect(emitted).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  test("conferma film.voti scrive solo scelte non saltate, legge segnaliDopo, compila la home e resta idempotente", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmVotesPayload }> = [];

      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            semi: [
              // Il medium arriva dal seme (come quando YACA lo esporrà): nessuna verifica.
              { tmdbId: 11, medium: "movie", titolo: "Titolo A", tipo: "watched", at: "2026-12-20T10:00:00.000Z" },
              { tmdbId: 12, medium: "movie", titolo: "Titolo B", tipo: "watched", at: "2026-12-19T10:00:00.000Z" },
              { tmdbId: 13, medium: "movie", titolo: "Titolo C", tipo: "watched", at: "2026-12-18T10:00:00.000Z" },
              { tmdbId: 14, medium: "movie", titolo: "Titolo D", tipo: "watched", at: "2026-12-17T10:00:00.000Z" },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/signals") {
          const body = call.body as { tmdbId: number | string; tipo: string };
          // Con il medium nella card il segnale parte con la chiave tipizzata (`movie:13`).
          if (String(body.tmdbId) === "movie:13") {
            return jsonResponse(
              { error: { code: "non_trovato", message: "Titolo rimosso" } },
              404,
            );
          }
          return jsonResponse({
            profileId: "p_gen",
            tmdbId: body.tmdbId,
            tipo: body.tipo,
            source: "agent",
            at: null,
          });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/state") {
          return jsonResponse({ segnaliDopo: 2 });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "snap-voti-1", durataMs: 420, righe: [] });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-voti",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });

      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_voti")!;

      await tool.execute("call-v", {}, undefined, undefined, {} as any);
      expect(emitted).toHaveLength(1);

      const actionId = emitted[0]!.id;
      const editedPayload: FilmVotesPayload = {
        ...emitted[0]!.payload,
        items: [
          { ...emitted[0]!.payload.items[0]!, choice: "loved" },
          { ...emitted[0]!.payload.items[1]!, choice: "salta" },
          { ...emitted[0]!.payload.items[2]!, choice: "negative" }, // 404 su YACA
          { ...emitted[0]!.payload.items[3]!, choice: "liked" },
        ],
      };

      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId,
          editedPayload,
          requestId: "req-voti-1",
        },
        {
          database: db,
          getApp: (id) => (id === "film" ? app : undefined),
        },
      );

      expect(confirmed.status).toBe("confirmed");
      const result = confirmed.result as FilmVotesResult;
      expect(result.status).toBe("partial");
      expect(result.writtenCount).toBe(2);
      expect(result.segnaliScritti).toBe(2);
      expect(result.skippedCount).toBe(1);
      expect(result.errorCount).toBe(1);
      expect(result.segnaliDopo).toBe(2);
      expect(result.segnaliDopoAumentato).toBe(true);
      expect(result.compilazione).toEqual({
        esito: "ok",
        durataMs: 420,
        tentativi: 1,
      });
      expect(result.message).toContain("2 segnali registrati");
      expect(result.message).toContain("Home ricompilata");
      expect(result.outcomes.map((o) => ({ tmdbId: o.tmdbId, status: o.status, choice: o.choice }))).toEqual([
        { tmdbId: 11, status: "scritto", choice: "loved" },
        { tmdbId: 12, status: "saltato", choice: "salta" },
        { tmdbId: 13, status: "errore", choice: "negative" },
        { tmdbId: 14, status: "scritto", choice: "liked" },
      ]);
      expect(result.outcomes[2]?.message).toContain("non più disponibile");

      const signalCalls = calls.filter(
        (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
      );
      expect(signalCalls.map((c) => ({ tmdbId: (c.body as any).tmdbId, tipo: (c.body as any).tipo }))).toEqual([
        { tmdbId: "movie:11", tipo: "loved" },
        { tmdbId: "movie:13", tipo: "negative" },
        { tmdbId: "movie:14", tipo: "liked" },
      ]);
      // Ogni segnale porta la data del fatto: senza `at` YACA lo salva senza data,
      // `GET /state` tiene `segnaliDopo` a 0 e la routine notturna non ricompila.
      for (const call of signalCalls) {
        const at = (call.body as { at?: unknown }).at;
        expect(typeof at).toBe("string");
        expect(Number.isFinite(Date.parse(String(at)))).toBe(true);
      }
      // Auto-compilazione lanciata una sola volta dopo la scrittura dei segnali.
      expect(
        calls.filter((c) => c.method === "POST" && c.path === "/api/agent/v1/compile"),
      ).toHaveLength(1);

      // Idempotenza: ritentare con la stessa requestId non ripete le chiamate a YACA.
      const replayed = await confirmAction(
        {
          userId: "user-1",
          actionId,
          editedPayload,
          requestId: "req-voti-1",
        },
        {
          database: db,
          getApp: (id) => (id === "film" ? app : undefined),
        },
      );
      expect(replayed.status).toBe("confirmed");
      expect(
        calls.filter((c) => c.method === "POST" && c.path === "/api/agent/v1/signals"),
      ).toHaveLength(3);
      expect(
        calls.filter((c) => c.method === "POST" && c.path === "/api/agent/v1/compile"),
      ).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });

  test("annulla film.voti non scrive nulla; YACA giù e tmdbId duplicati restano robusti", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmVotesPayload }> = [];
      let yacaDown = false;

      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            semi: [
              { tmdbId: 21, medium: "movie", titolo: "Film 21", tipo: "watched", at: "2026-12-20T10:00:00.000Z" },
              { tmdbId: 22, medium: "movie", titolo: "Film 22", tipo: "watched", at: "2026-12-19T10:00:00.000Z" },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({
            userId: "usr-1",
            configVersion: "v1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/signals") {
          if (yacaDown) {
            return jsonResponse(
              { error: { code: "motore_giu", message: "YACA offline" } },
              503,
            );
          }
          return jsonResponse({ ok: true });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-voti",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });

      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
        }),
        { yaca, database: db },
      );
      const tool = tools.find((t) => t.name === "proponi_voti")!;

      // 1) Annulla: zero POST /signals.
      await tool.execute("call-cancel", {}, undefined, undefined, {} as any);
      const cancelId = emitted[0]!.id;
      const rejected = await rejectAction(
        { userId: "user-1", actionId: cancelId },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(rejected.status).toBe("rejected");
      expect(calls.some((c) => c.path.includes("/signals"))).toBe(false);

      // 2) Nuovo turno: tmdbId duplicato nel payload modificato + YACA giù.
      const tools2 = createTools(
        makeCtx({
          turnId: "turn-2",
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
        }),
        { yaca, database: db },
      );
      await tools2.find((t) => t.name === "proponi_voti")!.execute(
        "call-dup",
        {},
        undefined,
        undefined,
        {} as any,
      );
      const second = emitted[1]!;

      yacaDown = true;
      const downRes = await confirmAction(
        {
          userId: "user-1",
          actionId: second.id,
          editedPayload: {
            ...second.payload,
            items: [
              { ...second.payload.items[0]!, choice: "loved" },
              { ...second.payload.items[0]!, choice: "liked" },
            ],
          },
          requestId: "req-down-1",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(downRes.status).toBe("confirmed");
      const downResult = downRes.result as FilmVotesResult;
      expect(downResult.errorCount).toBe(1);
      expect(downResult.skippedCount).toBe(1);
      expect(downResult.writtenCount).toBe(0);
      expect(downResult.segnaliScritti).toBe(0);
      expect(downResult.segnaliDopoAumentato).toBe(false);
      expect(downResult.compilazione).toEqual({ esito: "saltata" });
      expect(downResult.status).toBe("partial");
      expect(calls.some((c) => c.path.includes("/compile"))).toBe(false);
      // Un solo tentativo verso YACA nonostante il duplicato.
      expect(
        calls.filter((c) => c.method === "POST" && c.path === "/api/agent/v1/signals"),
      ).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });

  test("defaultRoutine notturna è valida, registrata idempotentemente dal Core e modificabile/disattivabile", () => {
    const { db, sqlite } = createHitlDb();
    try {
      const app = createFilmBackendApp({ db });
      expect(app.defaultRoutine).toEqual(FILM_DEFAULT_ROUTINE);
      expect(app.defaultRoutine?.agentId).toBe("yaca");
      expect(app.defaultRoutine?.triggerKind).toBe("schedule");
      expect(app.defaultRoutine?.cron).toBe("0 3 * * *");
      expect(app.defaultRoutine?.timezone).toBe("Europe/Rome");
      expect(app.defaultRoutine?.name).toBe("Revisione notturna");

      // Cron giornaliero 03:00 Europe/Rome (CET a dicembre = 02:00 UTC).
      const now = new Date("2026-12-21T10:00:00.000Z");
      const created = ensureDefaultRoutine(db, {
        instanceId: "inst-film-1",
        appId: "film",
        declaration: app.defaultRoutine,
        now,
      });
      expect(created).not.toBeNull();
      expect(created?.id).toBe(defaultRoutineId("inst-film-1"));
      expect(created?.agentId).toBe("yaca");
      expect(created?.paused).toBe(false);
      expect(created?.nextRunAt?.toISOString()).toBe("2026-12-22T02:00:00.000Z");

      // Istruzione della routine: freschezza con compila diretta, mano libera annotata,
      // post dei voti e divieto di card/attese confirm.
      const instruction = app.defaultRoutine?.instruction ?? "";
      expect(instruction).toContain("stato");
      expect(instruction).toMatch(/segnaliDopo/);
      expect(instruction).toContain("compila");
      expect(instruction).toMatch(/mano libera sulla cura/i);
      expect(instruction).toContain("proponi_voti");
      expect(instruction).toMatch(/fino a 5/);
      expect(instruction).toMatch(/scelte\.md/);
      expect(instruction).toMatch(/non chiamare mai `hitl_wait`/i);
      expect(instruction).toMatch(/tutto tranquillo/i);

      // Modifica e pausa dalla UI Routine: ensure successivo non sovrascrive le scelte utente.
      const paused = updateRoutine(db, {
        id: created!.id,
        patch: { paused: true, name: "Controllo film domenicale" },
        now: new Date("2026-12-21T11:00:00.000Z"),
      });
      expect(paused?.paused).toBe(true);

      const ensuredAgain = ensureDefaultRoutine(db, {
        instanceId: "inst-film-1",
        appId: "film",
        declaration: app.defaultRoutine,
        now: new Date("2026-12-21T12:00:00.000Z"),
      });
      expect(ensuredAgain?.id).toBe(created!.id);
      expect(ensuredAgain?.paused).toBe(true);
      expect(ensuredAgain?.name).toBe("Controllo film domenicale");
      expect(findRoutine(db, created!.id)?.paused).toBe(true);

      // Prompt minimale e skill documenti-routine dichiarano `proponi_voti` e la routine notturna.
      const docsSkill = documentiRoutineSkillFiles()["SKILL.md"]!;
      expect(FILM_TOOL_LABELS.proponi_voti).toBeTruthy();
      expect(YACA_SYSTEM_PROMPT).toContain("proponi_voti");
      expect(docsSkill).toMatch(/Routine notturna/i);
      expect(docsSkill).toMatch(/mano libera sulla cura/i);
      expect(docsSkill).toMatch(/azioni autonome della routine/i);
      expect(docsSkill).toMatch(/tutto tranquillo/i);
    } finally {
      sqlite.close();
    }
  });

  test("proponi_voti evita collisioni movie/series sullo stesso tmdbId quando /seeds omette medium", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            semi: [
              {
                tmdbId: 1420,
                titolo: "How I Met Your Mother",
                tipo: "watched",
                peso: 2,
                sorgente: "stremio",
                at: "2026-12-20T10:00:00.000Z",
              },
              {
                tmdbId: 295778,
                titolo: "Scrubs",
                tipo: "watched",
                peso: 2,
                sorgente: "stremio",
                at: "2026-12-19T10:00:00.000Z",
              },
            ],
          });
        }
        if (call.path === "/api/profilo") {
          return jsonResponse({
            userId: "u1",
            hostUrl: "https://yaca.test",
          });
        }
        if (call.path === "/u1/meta/movie/tmdb:movie:1420.json") {
          return jsonResponse({
            meta: {
              name: "Breakfast on Pluto",
              releaseInfo: "2005",
              poster: "https://img.test/wrong-movie.jpg",
            },
          });
        }
        if (call.path === "/u1/meta/series/tmdb:series:1420.json") {
          return jsonResponse({
            meta: {
              name: "How I Met Your Mother",
              releaseInfo: "2005",
              poster: "https://img.test/himym.jpg",
            },
          });
        }
        if (call.path === "/u1/meta/movie/tmdb:movie:295778.json") {
          return jsonResponse({
            meta: {
              name: "WWE: The Best of Raw & Smackdown 2011",
              releaseInfo: "2011",
              poster: "https://img.test/wrong-wwe.jpg",
            },
          });
        }
        if (call.path === "/u1/meta/series/tmdb:series:295778.json") {
          return jsonResponse({
            meta: {
              name: "Scrubs",
              releaseInfo: "2001-2010",
              poster: "https://img.test/scrubs.jpg",
            },
          });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-test",
      });
      const tools = createTools(makeCtx(), { yaca, database: db });
      const proponiVoti = tools.find((t) => t.name === "proponi_voti")!;

      const raw = await proponiVoti.execute("tc-1", { quanti: 5 }, undefined, undefined, {} as any);
      const data = JSON.parse((raw.content[0] as { text: string }).text) as {
        status: string;
        createdActionId: string;
      };
      expect(data.status).toBe("pending_user_confirmation");

      const row = db
        .select()
        .from(coreSchema.pendingActions)
        .all()
        .find((a) => a.id === data.createdActionId);
      const payload = JSON.parse(row!.payloadJson) as FilmVotesPayload;
      expect(payload.items).toHaveLength(2);

      // tmdbId 1420 deve prendere la serie "How I Met Your Mother", non "Breakfast on Pluto".
      expect(payload.items[0]).toEqual({
        tmdbId: 1420,
        medium: "series",
        titolo: "How I Met Your Mother",
        anno: "2005",
        poster: "https://img.test/himym.jpg",
        choice: "salta",
      });
      // tmdbId 295778 deve prendere la serie "Scrubs", non il DVD WWE.
      expect(payload.items[1]).toEqual({
        tmdbId: 295778,
        medium: "series",
        titolo: "Scrubs",
        anno: "2001-2010",
        poster: "https://img.test/scrubs.jpg",
        choice: "salta",
      });
    } finally {
      sqlite.close();
    }
  });

  /**
   * Contratto medium-esplicito di YACA: `/seeds` manda `medium` e `chiave` su ogni seme.
   * Il plugin li usa come fonte autoritativa (niente verifica incrociata sul titolo) e
   * alla conferma scrive il segnale con la chiave tipizzata, così YACA registra la serie.
   */
  test("proponi_voti usa medium/chiave del seme → New Girl (serie) e scrive il segnale con tv:1420", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmVotesPayload }> = [];
      const metaCalls: string[] = [];
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            semi: [
              {
                tmdbId: 1420,
                medium: "series",
                chiave: "tv:1420",
                titolo: "New Girl",
                tipo: "watched",
                sorgente: "agent",
                peso: 2,
                at: "2026-12-20T10:00:00.000Z",
              },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({ userId: "u1", hostUrl: "https://yaca.test" });
        }
        if (call.path.includes("/meta/")) {
          metaCalls.push(call.path);
          // La scheda si legge solo sul medium dichiarato dal seme (series).
          if (call.path === "/u1/meta/series/tmdb:series:1420.json") {
            return jsonResponse({
              meta: {
                name: "New Girl",
                releaseInfo: "2011-2018",
                poster: "https://img.test/new-girl.jpg",
              },
            });
          }
          return jsonResponse({ error: { code: "non_trovato", message: "Assente" } }, 404);
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/signals") {
          return jsonResponse({ profileId: "p_gen", tmdbId: "tv:1420", tipo: "loved", source: "agent" });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-voti",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
        }),
        { yaca, database: db },
      );

      await tools.find((t) => t.name === "proponi_voti")!.execute(
        "call-1420",
        {},
        undefined,
        undefined,
        {} as any,
      );
      expect(emitted).toHaveLength(1);
      expect(emitted[0]!.payload.items).toEqual([
        {
          tmdbId: 1420,
          medium: "series",
          titolo: "New Girl",
          anno: "2011-2018",
          poster: "https://img.test/new-girl.jpg",
          choice: "salta",
        },
      ]);
      // Medium dal seme: nessuna verifica incrociata sul film omonimo.
      expect(metaCalls.every((path) => !path.includes("/movie/"))).toBe(true);

      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: {
            ...emitted[0]!.payload,
            items: [{ ...emitted[0]!.payload.items[0]!, choice: "loved" }],
          },
          requestId: "req-1420",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      expect(confirmed.status).toBe("confirmed");
      const signalPosts = calls.filter(
        (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
      );
      expect(signalPosts).toHaveLength(1);
      expect(signalPosts[0]!.body).toMatchObject({ tmdbId: "tv:1420", tipo: "loved" });
    } finally {
      sqlite.close();
    }
  });

  test("proponi_voti esclude i titoli in post aperti dello stesso profilo, accumula i nuovi fra run e tace senza novità", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const now = new Date();
      db.insert(coreSchema.chatSessions)
        .values({
          id: "chat-2",
          userId: "user-1",
          appId: "film",
          agentId: "yaca",
          instanceId: "inst-film-1",
          title: "Voti precedenti",
          piSessionPath: "/tmp/chat-2.jsonl",
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const insertCard = (opts: {
        id: string;
        chatId: string;
        turnId: string;
        status: "pending" | "confirmed";
        profileId?: string;
        tmdbIds: number[];
      }) => {
        db.insert(coreSchema.pendingActions)
          .values({
            id: opts.id,
            userId: "user-1",
            instanceId: "inst-film-1",
            appId: "film",
            chatId: opts.chatId,
            turnId: opts.turnId,
            actionType: FILM_VOTES_ACTION_TYPE,
            payloadJson: JSON.stringify({
              title: "Vota titoli visti",
              ...(opts.profileId ? { profileId: opts.profileId } : {}),
              items: opts.tmdbIds.map((tmdbId) => ({
                tmdbId,
                medium: "movie",
                titolo: `Titolo ${tmdbId}`,
                anno: null,
                poster: null,
                choice: "salta",
              })),
            }),
            status: opts.status,
            createdAt: now,
            ...(opts.status === "confirmed" ? { resolvedAt: now } : {}),
          })
          .run();
      };

      // Post aperto dello stesso profilo in un'altra chat: 301 e 302 sono già lì.
      insertCard({ id: "act-open", chatId: "chat-2", turnId: "old-turn", status: "pending", profileId: "p_gen", tmdbIds: [301, 302] });
      // Post aperto di un altro profilo: 304 NON va escluso per p_gen.
      insertCard({ id: "act-altro", chatId: "chat-2", turnId: "old-turn-2", status: "pending", profileId: "p_altro", tmdbIds: [304] });
      // Post già risolto dello stesso profilo: 305 NON va escluso.
      insertCard({ id: "act-chiuso", chatId: "chat-2", turnId: "old-turn-3", status: "confirmed", profileId: "p_gen", tmdbIds: [305] });

      let seeds: Array<Record<string, unknown>> = [
        { tmdbId: 301, titolo: "Vecchio 1", medium: "movie", tipo: "watched", at: "2026-12-20T10:00:00.000Z" },
        { tmdbId: 302, titolo: "Vecchio 2", medium: "movie", tipo: "watched", at: "2026-12-19T10:00:00.000Z" },
        { tmdbId: 303, titolo: "Nuovo 3", medium: "movie", tipo: "watched", at: "2026-12-18T10:00:00.000Z" },
        { tmdbId: 304, titolo: "Altro profilo 4", medium: "movie", tipo: "watched", at: "2026-12-17T10:00:00.000Z" },
        { tmdbId: 305, titolo: "Post chiuso 5", medium: "movie", tipo: "watched", at: "2026-12-16T10:00:00.000Z" },
        { tmdbId: 306, titolo: "Nuovo 6", medium: "movie", tipo: "watched", at: "2026-12-15T10:00:00.000Z" },
      ];

      const emitted: Array<{ id: string; payload: FilmVotesPayload }> = [];
      const { fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/seeds")) {
          return jsonResponse({ semi: seeds });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({ userId: "usr-1", hostUrl: "https://yaca.test" });
        }
        return jsonResponse({}, 404);
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const run = async (turnId: string, params: Record<string, unknown> = {}) => {
        const tools = createTools(
          makeCtx({
            turnId,
            emitHitlProposed: (action) =>
              emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
          }),
          { yaca, database: db },
        );
        const res = await tools
          .find((t) => t.name === "proponi_voti")!
          .execute(`call-${turnId}`, { profileId: "p_gen", ...params }, undefined, undefined, {} as never);
        return JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>;
      };

      // Primo giro: esclusi 301/302 (post aperto stesso profilo), restano 303/304/305/306.
      const first = await run("turn-1");
      expect(first.status).toBe("pending_user_confirmation");
      expect(first.count).toBe(4);
      expect(first.excludedCount).toBe(2);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]!.payload.items.map((i) => i.tmdbId)).toEqual([303, 304, 305, 306]);

      // Secondo giro con un titolo nuovo: la card contiene SOLO il nuovo (accumulo fra run).
      seeds = [
        { tmdbId: 307, titolo: "Nuovissimo 7", medium: "movie", tipo: "watched", at: "2026-12-21T10:00:00.000Z" },
        ...seeds,
      ];
      const second = await run("turn-2");
      expect(second.status).toBe("pending_user_confirmation");
      expect(second.count).toBe(1);
      expect(second.excludedCount).toBe(6);
      expect(emitted).toHaveLength(2);
      expect(emitted[1]!.payload.items.map((i) => i.tmdbId)).toEqual([307]);

      // Terzo giro senza titoli nuovi: nessuna card, risposta normale di silenzio.
      const third = await run("turn-3");
      expect(third.status).toBe("ok");
      expect(third.proposed).toBe(false);
      expect(third.count).toBe(0);
      expect(third.excludedCount).toBe(7);
      expect(String(third.message).toLowerCase()).toContain("nessun titolo nuovo da votare");
      expect(emitted).toHaveLength(2);
    } finally {
      sqlite.close();
    }
  });

  test("conferma film.voti con tutti i titoli saltati non chiama compile e restituisce compilazione saltata", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmVotesPayload }> = [];
      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            semi: [
              { tmdbId: 51, medium: "movie", titolo: "Film 51", tipo: "watched", at: "2026-12-20T10:00:00.000Z" },
              { tmdbId: 52, medium: "movie", titolo: "Film 52", tipo: "watched", at: "2026-12-19T10:00:00.000Z" },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({ userId: "usr-1", hostUrl: "https://yaca.test" });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-voti",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
        }),
        { yaca, database: db },
      );

      await tools.find((t) => t.name === "proponi_voti")!.execute(
        "call-skip",
        {},
        undefined,
        undefined,
        {} as any,
      );
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: emitted[0]!.payload, // tutti "salta"
          requestId: "req-skip-1",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );

      expect(confirmed.status).toBe("confirmed");
      const result = confirmed.result as FilmVotesResult;
      expect(result.status).toBe("ok");
      expect(result.writtenCount).toBe(0);
      expect(result.segnaliScritti).toBe(0);
      expect(result.skippedCount).toBe(2);
      expect(result.errorCount).toBe(0);
      expect(result.compilazione).toEqual({ esito: "saltata" });
      expect(calls.some((c) => c.path.includes("/signals"))).toBe(false);
      expect(calls.some((c) => c.path.includes("/state"))).toBe(false);
      expect(calls.some((c) => c.path.includes("/compile"))).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  test("conferma film.voti ritenta su 409 compilazione_in_corso e dichiara errore se la compile fallisce", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const emitted: Array<{ id: string; payload: FilmVotesPayload }> = [];
      let compileMode: "retry_ok" | "fail" = "retry_ok";
      let compileCalls = 0;

      const { calls, fetchImpl } = makeFetchRecorder((call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            semi: [
              { tmdbId: 61, medium: "movie", titolo: "Film 61", tipo: "watched", at: "2026-12-20T10:00:00.000Z" },
            ],
          });
        }
        if (call.method === "GET" && call.path === "/api/profilo") {
          return jsonResponse({ userId: "usr-1", hostUrl: "https://yaca.test" });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/signals") {
          return jsonResponse({ ok: true });
        }
        if (call.method === "GET" && call.path === "/api/agent/v1/state") {
          if (compileMode === "fail") {
            return jsonResponse({ error: { code: "motore_giu", message: "State giù" } }, 503);
          }
          return jsonResponse({ segnaliDopo: 1 });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          compileCalls += 1;
          if (compileMode === "retry_ok" && compileCalls === 1) {
            return jsonResponse(
              { error: { code: "compilazione_in_corso", message: "Già in corso" } },
              409,
            );
          }
          if (compileMode === "fail") {
            return jsonResponse(
              { error: { code: "motore_giu", message: "Motore non disponibile." } },
              503,
            );
          }
          return jsonResponse({ id: "snap-retry-1", durataMs: 310, righe: [] });
        }
        return jsonResponse({}, 404);
      });

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-voti",
        // Il test cambia in-place la risposta del mock `/seeds` tra due chiamate ravvicinate.
        readCacheTtlMs: 0,
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-voti",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });

      // 1) 409 compilazione_in_corso poi 200 → ok con tentativi: 2.
      const tools1 = createTools(
        makeCtx({
          turnId: "turn-retry",
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
        }),
        { yaca, database: db },
      );
      await tools1.find((t) => t.name === "proponi_voti")!.execute(
        "call-retry",
        {},
        undefined,
        undefined,
        {} as any,
      );
      const retryConfirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[0]!.id,
          editedPayload: {
            ...emitted[0]!.payload,
            items: [{ ...emitted[0]!.payload.items[0]!, choice: "loved" }],
          },
          requestId: "req-retry-1",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      const retryResult = retryConfirmed.result as FilmVotesResult;
      expect(retryResult.status).toBe("ok");
      expect(retryResult.writtenCount).toBe(1);
      expect(retryResult.segnaliScritti).toBe(1);
      expect(retryResult.segnaliDopo).toBe(1);
      expect(retryResult.compilazione).toEqual({
        esito: "ok",
        durataMs: 310,
        tentativi: 2,
      });

      // 2) Compile fallita (e /state non leggibile): i voti restano scritti e status è partial.
      compileMode = "fail";
      const tools2 = createTools(
        makeCtx({
          turnId: "turn-fail",
          emitHitlProposed: (action) =>
            emitted.push({ id: action.id, payload: action.payload as FilmVotesPayload }),
        }),
        { yaca, database: db },
      );
      await tools2.find((t) => t.name === "proponi_voti")!.execute(
        "call-fail",
        {},
        undefined,
        undefined,
        {} as any,
      );
      const failConfirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[1]!.id,
          editedPayload: {
            ...emitted[1]!.payload,
            items: [{ ...emitted[1]!.payload.items[0]!, choice: "liked" }],
          },
          requestId: "req-fail-1",
        },
        { database: db, getApp: (id) => (id === "film" ? app : undefined) },
      );
      const failResult = failConfirmed.result as FilmVotesResult;
      expect(failResult.status).toBe("partial");
      expect(failResult.writtenCount).toBe(1);
      expect(failResult.segnaliScritti).toBe(1);
      expect(failResult.segnaliDopo).toBeUndefined();
      expect(failResult.compilazione).toEqual({
        esito: "errore",
        tentativi: 1,
        errore: "Motore non disponibile.",
      });
      expect(failResult.message).toContain("Voti salvati, ma compilazione fallita");
      expect(
        calls.filter((c) => c.method === "POST" && c.path === "/api/agent/v1/signals"),
      ).toHaveLength(2);
    } finally {
      sqlite.close();
    }
  });
});
