import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import { confirmAction } from "@core/hitl/service";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_VOTES_ACTION_TYPE,
  createFilmBackendApp,
  createTools,
  createYacaClient,
  filmVotesDedupeKey,
  type FilmVotesPayload,
  type FilmVotesResult,
} from "../index";
import { FilmVotesPayloadSchema } from "../hitlHandlers";
import { coldStartSkillFiles, profiliVotiSkillFiles } from "../skills";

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
      title: "Cold start",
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

function makeHarness(options: {
  db: ReturnType<typeof createHitlDb>["db"];
  handler?: (call: RecordedCall) => Response | Promise<Response>;
}) {
  const calls: RecordedCall[] = [];
  const emitted: Array<{ id: string; actionType: string; payload: FilmVotesPayload }> = [];

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const call: RecordedCall = {
      path: `${url.pathname}${url.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    if (options.handler) return options.handler(call);
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-cold",
    readCacheTtlMs: 0,
  });
  const app = createFilmBackendApp({
    db: options.db,
    getSecret: () => "tok-cold",
    yaca: { baseUrl: "https://yaca.test", fetchImpl, readCacheTtlMs: 0 },
  });

  async function runCli(
    command: string,
    params?: Record<string, unknown>,
    ctxOverrides: Partial<ToolContext> = {},
  ) {
    const tools = createTools(
      makeCtx({
        emitHitlProposed: (action) => {
          emitted.push({
            id: action.id,
            actionType: action.actionType,
            payload: action.payload as FilmVotesPayload,
          });
        },
        ...ctxOverrides,
      }),
      { yaca, database: options.db, compileRetryDelaysMs: [0, 0] },
    );
    const yacaTool = tools[0]!;
    const input = params !== undefined ? { command, params } : { command };
    const raw = await yacaTool.execute("call-cli", input, undefined, undefined, {} as never);
    const text = (raw.content[0] as { text: string }).text;
    return JSON.parse(text) as Record<string, unknown>;
  }

  async function confirmVoteCard(actionId: string, editedPayload: FilmVotesPayload) {
    return confirmAction(
      {
        actionId,
        userId: "user-1",
        requestId: `req-${actionId}-${Math.random().toString(36).slice(2)}`,
        editedPayload,
      },
      {
        database: options.db,
        getApp: (appId) => (appId === "film" ? app : undefined),
      },
    );
  }

  return { calls, emitted, runCli, confirmVoteCard };
}

function defaultMetaHandler(call: RecordedCall): Response {
  if (call.method === "GET" && call.path === "/api/profilo") {
    return jsonResponse({ userId: "usr-1", hostUrl: "https://yaca.test" });
  }
  if (call.path === "/usr-1/meta/movie/tmdb:movie:438631.json") {
    return jsonResponse({
      meta: { name: "Dune", releaseInfo: "2021", poster: "/posters/dune.jpg" },
    });
  }
  if (call.path === "/usr-1/meta/series/tmdb:series:1396.json") {
    return jsonResponse({
      meta: { name: "Breaking Bad", releaseInfo: "2008-2013", poster: "https://img.test/bb.jpg" },
    });
  }
  if (call.path === "/usr-1/meta/movie/tmdb:movie:1420.json") {
    return jsonResponse({
      meta: { name: "Breakfast on Pluto", releaseInfo: "2005", poster: "https://img.test/bop.jpg" },
    });
  }
  if (call.path === "/usr-1/meta/series/tmdb:series:1420.json") {
    return jsonResponse({
      meta: { name: "New Girl", releaseInfo: "2011-2018", poster: "https://img.test/ng.jpg" },
    });
  }
  if (call.path === "/usr-1/meta/movie/tmdb:movie:603.json") {
    return jsonResponse({
      meta: { name: "Matrix", releaseInfo: "1999", poster: "https://img.test/matrix.jpg" },
    });
  }
  if (call.path === "/usr-1/meta/series/tmdb:series:603.json") {
    return jsonResponse({}, 404);
  }
  if (call.path === "/usr-1/meta/movie/tmdb:movie:99999.json") {
    return jsonResponse({}, 404);
  }
  if (call.path === "/usr-1/meta/series/tmdb:series:99999.json") {
    return jsonResponse({}, 404);
  }
  if (call.method === "GET" && call.path === "/api/agent/v1/state") {
    return jsonResponse({ segnaliDopo: 3 });
  }
  if (call.method === "POST" && call.path === "/api/agent/v1/signals") {
    return jsonResponse({ ok: true });
  }
  if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
    return jsonResponse({ id: "snap-cs-1", durataMs: 90 });
  }
  return jsonResponse({}, 404);
}

describe("film v11/02 — proponi_voti --candidati", () => {
  test("help proponi_voti documenta modalità semi e candidati con esempi", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const h = makeHarness({ db });
      const help = await h.runCli("help proponi_voti");
      expect(help.status).toBe("ok");
      expect(help.comando).toBe("proponi_voti");
      expect(String(help.descrizione).toLowerCase()).toContain("candidati");
      expect(String(help.descrizione).toLowerCase()).toContain("semi");
      expect(String(help.esempio)).toContain("--quanti");
      expect(String(help.esempio)).toContain("--candidati");
      const parametri = help.parametri as Array<Record<string, unknown>>;
      expect(parametri.some((p) => p.nome === "candidati")).toBe(true);
      expect(h.calls).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  test("parser CLI accetta --json, --candidati e params; rifiuta >5, lista vuota e chiavi invalide", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const h = makeHarness({ db, handler: defaultMetaHandler });

      // --json con chiavi tipizzate
      const resJson = await h.runCli(
        `proponi_voti --json '{"candidati":["movie:438631","tv:1396"]}'`,
        undefined,
        { turnId: "t-json" },
      );
      expect(resJson.status).toBe("pending_user_confirmation");
      expect(resJson.count).toBe(2);

      // --candidati con forme miste ({ chiave } e { tmdbId, medium })
      const resFlag = await h.runCli(
        `proponi_voti --candidati '[{"chiave":"movie:603"},{"tmdbId":1396,"medium":"series"}]'`,
        undefined,
        { turnId: "t-flag" },
      );
      expect(resFlag.status).toBe("pending_user_confirmation");
      expect(resFlag.count).toBe(2);

      // >5 rifiutato dalla validazione schema senza chiamare YACA
      const callsBeforeErr = h.calls.length;
      const tooMany = await h.runCli("proponi_voti", {
        candidati: [
          "movie:1",
          "movie:2",
          "movie:3",
          "movie:4",
          "movie:5",
          "movie:6",
        ],
      });
      expect(tooMany.status).toBe("error");
      expect(tooMany.code).toBe("invalid_params");

      // Lista vuota rifiutata dallo schema
      const empty = await h.runCli("proponi_voti", { candidati: [] });
      expect(empty.status).toBe("error");
      expect(empty.code).toBe("invalid_params");

      // Chiave non canonica rifiutata dallo schema
      const badKey = await h.runCli("proponi_voti", { candidati: ["series:1396"] });
      expect(badKey.status).toBe("error");
      expect(badKey.code).toBe("invalid_params");

      // Nessuna chiamata HTTP per gli errori di validazione
      expect(h.calls).toHaveLength(callsBeforeErr);
    } finally {
      sqlite.close();
    }
  });

  test("crea card film.voti con payload valido senza chiamare /seeds, /signals o /compile; ignora quanti e medium globale", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const h = makeHarness({ db, handler: defaultMetaHandler });

      const res = await h.runCli("proponi_voti", {
        candidati: ["movie:438631", { tmdbId: 1396, medium: "series" }],
        quanti: 1,
        medium: "movie",
      });
      expect(res.status).toBe("pending_user_confirmation");
      expect(res.count).toBe(2);
      expect(res.excludedCount).toBe(0);
      expect(res.esclusiSaltati).toBe(0);
      expect(res.deduplicated).toBe(false);
      expect(String(res.nota)).toContain("quanti");
      expect(res.items).toEqual([
        { tmdbId: 438631, chiave: "movie:438631", medium: "movie", titolo: "Dune", anno: "2021" },
        { tmdbId: 1396, chiave: "tv:1396", medium: "series", titolo: "Breaking Bad", anno: "2008-2013" },
      ]);

      expect(h.emitted).toHaveLength(1);
      expect(h.emitted[0]!.actionType).toBe(FILM_VOTES_ACTION_TYPE);
      const payload = h.emitted[0]!.payload;
      expect(Value.Check(FilmVotesPayloadSchema, payload)).toBe(true);
      expect(payload.title).toBe("Vota 2 titoli visti");
      expect(payload.items).toEqual([
        {
          tmdbId: 438631,
          medium: "movie",
          titolo: "Dune",
          anno: "2021",
          poster: "https://yaca.test/posters/dune.jpg",
          choice: "salta",
        },
        {
          tmdbId: 1396,
          medium: "series",
          titolo: "Breaking Bad",
          anno: "2008-2013",
          poster: "https://img.test/bb.jpg",
          choice: "salta",
        },
      ]);

      // Nessuna lettura di /seeds né scritture su /signals o /compile alla proposta.
      expect(h.calls.some((c) => c.path.includes("/seeds"))).toBe(false);
      expect(h.calls.some((c) => c.path.includes("/signals"))).toBe(false);
      expect(h.calls.some((c) => c.path.includes("/compile"))).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  test("deduplica candidati canonici (movie:1420 ≠ tv:1420) e card dello stesso turno", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const h = makeHarness({ db, handler: defaultMetaHandler });

      // Stesso titolo in forme diverse -> deduplicato; movie:1420 e tv:1420 -> distinti.
      const res = await h.runCli("proponi_voti", {
        candidati: [
          "movie:1420",
          { tmdbId: 1420, medium: "movie" },
          { chiave: "tv:1420" },
        ],
      });
      expect(res.status).toBe("pending_user_confirmation");
      expect(res.count).toBe(2);
      expect(h.emitted).toHaveLength(1);
      expect(h.emitted[0]!.payload.items.map((i) => `${i.medium}:${i.tmdbId}`)).toEqual([
        "movie:1420",
        "series:1420",
      ]);

      // Riproporre la stessa lista in ordine inverso nello stesso turno -> deduplicated: true.
      const dup = await h.runCli("proponi_voti", {
        candidati: ["tv:1420", "movie:1420"],
      });
      expect(dup.deduplicated).toBe(true);
      expect(h.emitted).toHaveLength(1);

      // filmVotesDedupeKey distingue movie:1420 da tv:1420.
      const keyMovie = filmVotesDedupeKey({
        profileId: "p_gen",
        items: [{ tmdbId: 1420, medium: "movie" }],
      });
      const keySeries = filmVotesDedupeKey({
        profileId: "p_gen",
        items: [{ tmdbId: 1420, medium: "series" }],
      });
      expect(keyMovie).not.toBe(keySeries);

      // Stesso turno: una card solo movie:1420 e una solo tv:1420 non collidono.
      const onlyMovie = await h.runCli(
        "proponi_voti",
        { candidati: ["movie:1420"] },
        { turnId: "t-split" },
      );
      const onlySeries = await h.runCli(
        "proponi_voti",
        { candidati: ["tv:1420"] },
        { turnId: "t-split" },
      );
      expect(onlyMovie.deduplicated).toBe(false);
      expect(onlySeries.deduplicated).toBe(false);
      expect(h.emitted).toHaveLength(3);
    } finally {
      sqlite.close();
    }
  });

  test("medium_ambiguo su candidato senza medium non crea card né scrive nulla", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const h = makeHarness({ db, handler: defaultMetaHandler });

      // 1420 esiste sia come film sia come serie.
      const both = await h.runCli("proponi_voti", {
        candidati: [{ tmdbId: 1420 }],
      });
      expect(both.status).toBe("error");
      expect(both.code).toBe("medium_ambiguo");
      expect(String(both.hint)).toContain("medium");
      expect(h.emitted).toHaveLength(0);

      // 99999 non esiste su nessuno dei due medium.
      const none = await h.runCli("proponi_voti", {
        candidati: [{ tmdbId: 99999 }],
      });
      expect(none.status).toBe("error");
      expect(none.code).toBe("medium_ambiguo");
      expect(h.emitted).toHaveLength(0);

      // 603 esiste solo come film -> risolto univocamente senza errore.
      const unique = await h.runCli("proponi_voti", {
        candidati: [{ tmdbId: 603 }],
      });
      expect(unique.status).toBe("pending_user_confirmation");
      expect(unique.count).toBe(1);
      expect(h.emitted[0]!.payload.items[0]).toMatchObject({
        tmdbId: 603,
        medium: "movie",
        titolo: "Matrix",
      });
      expect(h.calls.some((c) => c.path.includes("/signals"))).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  test("esclude di default i titoli già saltati (movie/tv distinti) e li riammette con ignoraSaltati: false", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const h = makeHarness({ db, handler: defaultMetaHandler });

      // Prima card: salta movie:1420 e vota tv:1396.
      const p1 = await h.runCli(
        "proponi_voti",
        { candidati: ["movie:1420", "tv:1396"] },
        { turnId: "t-1" },
      );
      await h.confirmVoteCard(p1.createdActionId as string, {
        ...h.emitted[0]!.payload,
        items: [
          { ...h.emitted[0]!.payload.items[0]!, choice: "salta" },
          { ...h.emitted[0]!.payload.items[1]!, choice: "loved" },
        ],
      });

      // Solo movie:1420 -> tutti saltati, nessuna card.
      const allSkipped = await h.runCli(
        "proponi_voti",
        { candidati: ["movie:1420"] },
        { turnId: "t-2" },
      );
      expect(allSkipped).toMatchObject({
        status: "ok",
        proposed: false,
        count: 0,
        esclusiSaltati: 1,
      });
      expect(h.emitted).toHaveLength(1);

      // tv:1420 non è stato saltato -> viene proposto anche se movie:1420 è saltato.
      const otherMedium = await h.runCli(
        "proponi_voti",
        { candidati: ["movie:1420", "tv:1420"] },
        { turnId: "t-3" },
      );
      expect(otherMedium.status).toBe("pending_user_confirmation");
      expect(otherMedium.count).toBe(1);
      expect(otherMedium.esclusiSaltati).toBe(1);
      expect(h.emitted[1]!.payload.items[0]).toMatchObject({
        tmdbId: 1420,
        medium: "series",
      });

      // ignoraSaltati: false riammette movie:1420.
      const includeSkipped = await h.runCli(
        "proponi_voti",
        { candidati: ["movie:1420"], ignoraSaltati: false },
        { turnId: "t-4" },
      );
      expect(includeSkipped.status).toBe("pending_user_confirmation");
      expect(includeSkipped.count).toBe(1);
      expect(includeSkipped.esclusiSaltati).toBe(0);
      expect(h.emitted[2]!.payload.items[0]).toMatchObject({
        tmdbId: 1420,
        medium: "movie",
      });

      // Candidato senza medium risolto in modo univoco su chiave già saltata -> escluso post-risoluzione.
      const pSkip603 = await h.runCli(
        "proponi_voti",
        { candidati: ["movie:603"] },
        { turnId: "t-5" },
      );
      await h.confirmVoteCard(pSkip603.createdActionId as string, {
        ...h.emitted[3]!.payload,
        items: [{ ...h.emitted[3]!.payload.items[0]!, choice: "salta" }],
      });
      const untypedSkipped = await h.runCli(
        "proponi_voti",
        { candidati: [{ tmdbId: 603 }] },
        { turnId: "t-6" },
      );
      expect(untypedSkipped).toMatchObject({
        status: "ok",
        proposed: false,
        count: 0,
        esclusiSaltati: 1,
      });
      expect(h.calls.some((c) => c.path.includes("/seeds"))).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  test("conferma card custom scrive segnali con chiave tipizzata anche per titoli assenti da /seeds e compila; salta non scrive", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const h = makeHarness({ db, handler: defaultMetaHandler });

      const prop = await h.runCli("proponi_voti", {
        candidati: ["movie:438631", "tv:1396", "movie:603", "tv:1420"],
      });
      expect(prop.status).toBe("pending_user_confirmation");
      const base = h.emitted[0]!.payload;

      const confirmed = await h.confirmVoteCard(prop.createdActionId as string, {
        ...base,
        items: [
          { ...base.items[0]!, choice: "loved" },
          { ...base.items[1]!, choice: "liked" },
          { ...base.items[2]!, choice: "negative" },
          { ...base.items[3]!, choice: "salta" },
        ],
      });

      expect(confirmed.status).toBe("confirmed");
      const result = confirmed.result as FilmVotesResult;
      expect(result.status).toBe("ok");
      expect(result.writtenCount).toBe(3);
      expect(result.skippedCount).toBe(1);
      expect(result.errorCount).toBe(0);
      expect(result.compilazione.esito).toBe("ok");

      const signalCalls = h.calls.filter(
        (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
      );
      expect(
        signalCalls.map((c) => ({
          tmdbId: (c.body as Record<string, unknown>).tmdbId,
          tipo: (c.body as Record<string, unknown>).tipo,
        })),
      ).toEqual([
        { tmdbId: "movie:438631", tipo: "loved" },
        { tmdbId: "tv:1396", tipo: "liked" },
        { tmdbId: "movie:603", tipo: "negative" },
      ]);
      expect(
        h.calls.filter((c) => c.method === "POST" && c.path === "/api/agent/v1/compile"),
      ).toHaveLength(1);
      expect(h.calls.some((c) => c.path.includes("/seeds"))).toBe(false);
    } finally {
      sqlite.close();
    }
  });

  test("skill profili-voti e cold-start documentano la sintassi reale di --candidati", () => {
    const profili = profiliVotiSkillFiles()["SKILL.md"]!;
    const coldStart = coldStartSkillFiles()["SKILL.md"]!;
    expect(profili).toContain("--candidati");
    expect(profili).toContain("movie:438631");
    expect(coldStart).toContain("proponi_voti --candidati");
    expect(coldStart).not.toContain("estensione prevista per il cold start");
    expect(coldStart).not.toContain("non è disponibile nella versione corrente");
  });
});
