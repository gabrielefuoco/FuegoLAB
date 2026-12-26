import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { eq } from "drizzle-orm";
import * as coreSchema from "@core/db/schema";
import { confirmAction, rejectAction } from "@core/hitl/service";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_TOOL_LABELS,
  FILM_VOTES_ACTION_TYPE,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createYacaClient,
  type FilmVotesPayload,
} from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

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
    .values([
      { id: "inst-film-1", appId: "film", name: "Cinema", createdAt: now },
      { id: "inst-film-2", appId: "film", name: "Altro", createdAt: now },
    ])
    .run();
  db.insert(coreSchema.instanceMembers)
    .values([
      { instanceId: "inst-film-1", userId: "user-1", role: "owner" },
      { instanceId: "inst-film-2", userId: "user-1", role: "owner" },
    ])
    .run();
  db.insert(coreSchema.chatSessions)
    .values([
      {
        id: "chat-1",
        userId: "user-1",
        appId: "film",
        agentId: "yaca",
        instanceId: "inst-film-1",
        title: "Voti 1",
        piSessionPath: "/tmp/chat-1.jsonl",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chat-2",
        userId: "user-1",
        appId: "film",
        agentId: "yaca",
        instanceId: "inst-film-2",
        title: "Voti 2",
        piSessionPath: "/tmp/chat-2.jsonl",
        createdAt: now,
        updatedAt: now,
      },
    ])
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

function makeHarness(params: {
  db: ReturnType<typeof createHitlDb>["db"];
  seeds: Array<Record<string, unknown>>;
  state?: Record<string, unknown>;
}) {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    if (url.pathname === "/api/agent/v1/seeds") {
      return jsonResponse({ semi: params.seeds, totale: params.seeds.length });
    }
    if (url.pathname === "/api/agent/v1/state") {
      return jsonResponse(
        params.state ?? {
          profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
          segnaliDopo: 0,
        },
      );
    }
    if (url.pathname === "/api/agent/v1/signals") {
      return jsonResponse({ ok: true });
    }
    if (url.pathname === "/api/agent/v1/compile") {
      return jsonResponse({ ok: true, durataMs: 50 });
    }
    return jsonResponse({ ok: true });
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "http://yaca.test",
    getSecret: () => "tok-test",
    fetchImpl,
    readCacheTtlMs: 0,
  });
  const app = createFilmBackendApp({
    db: params.db,
    getSecret: () => "tok-test",
    yaca: { baseUrl: "http://yaca.test", fetchImpl, readCacheTtlMs: 0 },
  });

  async function runTool(
    name: string,
    args: Record<string, unknown> = {},
    ctxOverrides: Partial<ToolContext> = {},
  ) {
    const tools = createTools(makeCtx(ctxOverrides), {
      yaca,
      database: params.db,
    });
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`Tool non trovato: ${name}`);
    const result = await tool.execute("call-1", args, undefined, undefined, {} as never);
    const text = (result.content[0] as { text: string }).text;
    return JSON.parse(text) as Record<string, unknown>;
  }

  async function confirmVoteCard(
    actionId: string,
    editedPayload: FilmVotesPayload,
  ) {
    return confirmAction(
      {
        actionId,
        userId: "user-1",
        requestId: `req-${actionId}-${Math.random().toString(36).slice(2)}`,
        editedPayload,
      },
      {
        database: params.db,
        getApp: (appId) => (appId === "film" ? app : undefined),
      },
    );
  }

  async function rejectVoteCard(actionId: string) {
    return rejectAction(
      { actionId, userId: "user-1" },
      {
        database: params.db,
        getApp: (appId) => (appId === "film" ? app : undefined),
      },
    );
  }

  return { runTool, confirmVoteCard, rejectVoteCard, app };
}

describe("ticket 06 — voti saltati persistenti e visti_non_votati", () => {
  test("titolo saltato sparisce da proponi_voti, stato.voti e visti_non_votati; riappare con ignoraSaltati: false", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const seeds = [
        {
          tmdbId: 101,
          medium: "movie",
          chiave: "movie:101",
          titolo: "Blade Runner",
          anno: "1982",
          tipo: "watched",
          at: "2026-12-20T20:00:00.000Z",
        },
        {
          tmdbId: 102,
          medium: "series",
          chiave: "tv:102",
          titolo: "Severance",
          anno: "2022",
          tipo: "watched",
          at: "2026-12-19T20:00:00.000Z",
        },
        {
          tmdbId: 103,
          medium: "movie",
          chiave: "movie:103",
          titolo: "Dune",
          tipo: "loved",
          at: "2026-12-18T20:00:00.000Z",
        },
      ];
      const h = makeHarness({ db, seeds });

      // Prima del salto: entrambi presenti.
      const beforeList = await h.runTool("visti_non_votati");
      expect(beforeList.totale).toBe(2);
      expect(beforeList.esclusiSaltati).toBe(0);
      expect(beforeList.ignoraSaltati).toBe(true);
      expect(beforeList.titoli).toEqual([
        {
          chiave: "movie:101",
          tmdbId: 101,
          medium: "movie",
          titolo: "Blade Runner",
          anno: "1982",
        },
        {
          chiave: "tv:102",
          tmdbId: 102,
          medium: "series",
          titolo: "Severance",
          anno: "2022",
        },
      ]);

      const beforeStato = await h.runTool("stato");
      expect(beforeStato.voti).toEqual({
        vistiSenzaVoto: 2,
        saltati: 0,
        esempi: ["Blade Runner", "Severance"],
      });

      // Propone 1 titolo (Blade Runner) e l'utente lo salta.
      const prop1 = await h.runTool("proponi_voti", { quanti: 1 }, { turnId: "t-1" });
      expect(prop1.count).toBe(1);
      await h.confirmVoteCard(prop1.createdActionId as string, {
        title: "Vota 1 titolo visto",
        items: [
          {
            tmdbId: 101,
            medium: "movie",
            titolo: "Blade Runner",
            anno: "1982",
            poster: null,
            choice: "salta",
          },
        ],
      });

      // Dopo il salto: proponi_voti esclude Blade Runner e propone solo Severance.
      const prop2 = await h.runTool("proponi_voti", {}, { turnId: "t-2" });
      expect(prop2.esclusiSaltati).toBe(1);
      expect((prop2.items as Array<{ tmdbId: number }>).map((i) => i.tmdbId)).toEqual([102]);

      // stato.voti conta solo i non saltati (Severance è in un post aperto, Blade Runner è saltato).
      const afterStato = await h.runTool("stato", {}, { turnId: "t-3" });
      expect(afterStato.voti).toEqual({
        vistiSenzaVoto: 0,
        saltati: 1,
        esempi: [],
      });

      // visti_non_votati default ignoraSaltati: true esclude Blade Runner.
      const listDefault = await h.runTool("visti_non_votati");
      expect(listDefault.totale).toBe(1);
      expect(listDefault.esclusiSaltati).toBe(1);
      expect((listDefault.titoli as Array<{ chiave: string }>).map((t) => t.chiave)).toEqual([
        "tv:102",
      ]);

      // visti_non_votati con ignoraSaltati: false include Blade Runner marcato saltato: true.
      const listWithSkipped = await h.runTool("visti_non_votati", { ignoraSaltati: false });
      expect(listWithSkipped.totale).toBe(2);
      expect(listWithSkipped.esclusiSaltati).toBe(0);
      expect(listWithSkipped.titoli).toEqual([
        {
          chiave: "movie:101",
          tmdbId: 101,
          medium: "movie",
          titolo: "Blade Runner",
          anno: "1982",
          saltato: true,
        },
        {
          chiave: "tv:102",
          tmdbId: 102,
          medium: "series",
          titolo: "Severance",
          anno: "2022",
        },
      ]);

      // proponi_voti con ignoraSaltati: false ripropone anche il titolo saltato.
      const propIncludeSkipped = await h.runTool(
        "proponi_voti",
        { ignoraSaltati: false },
        { turnId: "t-4" },
      );
      expect(propIncludeSkipped.esclusiSaltati).toBe(0);
      expect(
        (propIncludeSkipped.items as Array<{ tmdbId: number }>).map((i) => i.tmdbId),
      ).toEqual([101]);
    } finally {
      sqlite.close();
    }
  });

  test("il salto è permanente (nessuna finestra temporale) e sopravvive ad altri voti", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const seeds = [
        {
          tmdbId: 201,
          medium: "movie",
          chiave: "movie:201",
          titolo: "Titolo Vecchio Saltato",
          tipo: "watched",
          at: "2024-01-01T10:00:00.000Z",
        },
        {
          tmdbId: 202,
          medium: "movie",
          chiave: "movie:202",
          titolo: "Titolo Nuovo",
          tipo: "watched",
          at: "2026-12-20T10:00:00.000Z",
        },
      ];
      const h = makeHarness({ db, seeds });

      const prop1 = await h.runTool("proponi_voti", {}, { turnId: "t-1" });
      await h.confirmVoteCard(prop1.createdActionId as string, {
        title: "Vota 2 titoli visti",
        items: [
          { tmdbId: 201, medium: "movie", titolo: "Titolo Vecchio Saltato", anno: null, poster: null, choice: "salta" },
          { tmdbId: 202, medium: "movie", titolo: "Titolo Nuovo", anno: null, poster: null, choice: "loved" },
        ],
      });

      // Dopo il voto "loved", YACA promuove 202 da watched a loved.
      seeds[1]!.tipo = "loved";

      // Retrodata la risoluzione di oltre un anno.
      db.update(coreSchema.pendingActions)
        .set({ resolvedAt: new Date("2024-02-01T00:00:00.000Z") })
        .where(eq(coreSchema.pendingActions.id, prop1.createdActionId as string))
        .run();

      // Il titolo 201 resta comunque escluso sia da proponi_voti che da visti_non_votati.
      const prop2 = await h.runTool("proponi_voti", {}, { turnId: "t-2" });
      expect(prop2.proposed).toBe(false);
      expect(prop2.esclusiSaltati).toBe(1);

      const list = await h.runTool("visti_non_votati");
      expect(list.esclusiSaltati).toBe(1);
      expect(list.totale).toBe(0);
      expect(list.titoli).toEqual([]);
    } finally {
      sqlite.close();
    }
  });

  test("rispetta identità canonica (movie vs tv), profilo, istanza e ignora card annullate", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const seeds = [
        {
          tmdbId: 1420,
          medium: "movie",
          chiave: "movie:1420",
          titolo: "Omonimo Film",
          tipo: "watched",
          at: "2026-12-20T10:00:00.000Z",
        },
        {
          tmdbId: 1420,
          medium: "series",
          chiave: "tv:1420",
          titolo: "Omonimo Serie",
          tipo: "watched",
          at: "2026-12-19T10:00:00.000Z",
        },
      ];
      const h = makeHarness({ db, seeds });

      // Salta SOLO tv:1420 sul profilo attivo di inst-film-1.
      const prop = await h.runTool("proponi_voti", {}, { turnId: "t-1" });
      await h.confirmVoteCard(prop.createdActionId as string, {
        title: "Vota 2 titoli visti",
        items: [
          { tmdbId: 1420, medium: "movie", titolo: "Omonimo Film", anno: null, poster: null, choice: "liked" },
          { tmdbId: 1420, medium: "series", titolo: "Omonimo Serie", anno: null, poster: null, choice: "salta" },
        ],
      });

      // movie:1420 resta visibile, tv:1420 è escluso.
      const activeList = await h.runTool("visti_non_votati");
      expect((activeList.titoli as Array<{ chiave: string }>).map((t) => t.chiave)).toEqual([
        "movie:1420",
      ]);
      expect(activeList.esclusiSaltati).toBe(1);

      // Su un altro profilo o un'altra istanza tv:1420 non è saltato.
      const otherProfileList = await h.runTool("visti_non_votati", { profileId: "p_kids" });
      expect(otherProfileList.totale).toBe(2);
      expect(otherProfileList.esclusiSaltati).toBe(0);

      const otherInstanceList = await h.runTool(
        "visti_non_votati",
        {},
        { instanceId: "inst-film-2", chatInstanceId: "inst-film-2", chatId: "chat-2" },
      );
      expect(otherInstanceList.totale).toBe(2);
      expect(otherInstanceList.esclusiSaltati).toBe(0);

      // Card annullata su p_kids non marca nulla come saltato.
      const rejectedProp = await h.runTool(
        "proponi_voti",
        { profileId: "p_kids" },
        { turnId: "t-rej" },
      );
      await h.rejectVoteCard(rejectedProp.createdActionId as string);

      const afterReject = await h.runTool("visti_non_votati", { profileId: "p_kids" });
      expect(afterReject.totale).toBe(2);
      expect(afterReject.esclusiSaltati).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  test("visti_non_votati supporta limit e troncato", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const seeds = [1, 2, 3, 4].map((n) => ({
        tmdbId: 500 + n,
        medium: "movie",
        chiave: `movie:${500 + n}`,
        titolo: `Film ${n}`,
        tipo: "watched",
        at: `2026-12-1${n}T10:00:00.000Z`,
      }));
      const h = makeHarness({ db, seeds });

      const page = await h.runTool("visti_non_votati", { limit: 2 });
      expect(page.totale).toBe(4);
      expect(page.limit).toBe(2);
      expect(page.troncato).toBe(true);
      expect((page.titoli as Array<{ tmdbId: number }>).length).toBe(2);
    } finally {
      sqlite.close();
    }
  });

  test("non tratta uno skip tecnico per duplicato nella stessa card come Salta dell'utente", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const now = new Date();
      db.insert(coreSchema.pendingActions)
        .values({
          id: "pa-dup",
          userId: "user-1",
          instanceId: "inst-film-1",
          proposedBy: "user-1",
          appId: "film",
          chatId: "chat-1",
          turnId: "turn-dup",
          actionType: FILM_VOTES_ACTION_TYPE,
          payloadJson: JSON.stringify({
            title: "Duplicato",
            items: [
              { tmdbId: 777, medium: "movie", titolo: "Dup", anno: null, poster: null, choice: "loved" },
              { tmdbId: 777, medium: "movie", titolo: "Dup", anno: null, poster: null, choice: "loved" },
            ],
          }),
          resultJson: JSON.stringify({
            status: "ok",
            outcomes: [
              { tmdbId: 777, titolo: "Dup", choice: "loved", status: "scritto", message: "ok" },
              { tmdbId: 777, titolo: "Dup", choice: "loved", status: "saltato", message: "duplicato" },
            ],
          }),
          status: "confirmed",
          createdAt: now,
          resolvedAt: now,
        })
        .run();

      const h = makeHarness({
        db,
        seeds: [
          {
            tmdbId: 777,
            medium: "movie",
            chiave: "movie:777",
            titolo: "Dup",
            tipo: "watched",
            at: "2026-12-20T10:00:00.000Z",
          },
        ],
      });

      const list = await h.runTool("visti_non_votati");
      expect(list.totale).toBe(1);
      expect(list.esclusiSaltati).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  test("skill profili-voti e label documentano visti_non_votati e ignoraSaltati", async () => {
    const { profiliVotiSkillFiles } = await import("../skills");
    const profili = profiliVotiSkillFiles()["SKILL.md"]!;
    expect(FILM_TOOL_LABELS.visti_non_votati).toBeTruthy();
    expect(profili).toContain("visti_non_votati");
    expect(profili).toContain("ignoraSaltati");
    expect(profili).toContain("voti.saltati");
    expect(YACA_SYSTEM_PROMPT).toContain("profili-voti");
  });
});
