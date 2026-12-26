import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import { proposePendingAction } from "@core/hitl/propose";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  FILM_VOTES_ACTION_TYPE,
  YACA_SYSTEM_PROMPT,
  createYacaClient,
} from "../index";
import { slugProfilo } from "../tools";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createMigratedDb() {
  const sqlite = new Database(":memory:");
  const database = drizzle(sqlite, { schema: coreSchema });
  migrate(database, { migrationsFolder: CORE_MIGRATIONS_DIR });
  return { sqlite, database };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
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

function createHarness(options: {
  workspaceDir: string;
  database: ReturnType<typeof createMigratedDb>["database"];
  statePayload?: Record<string, unknown>;
  seedsPayload?: Record<string, unknown>;
  ctx?: Partial<ToolContext>;
}) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const pathname = `${url.pathname}${url.search}`;
    calls.push(pathname);
    if (url.pathname === "/api/agent/v1/state") {
      return jsonResponse(
        options.statePayload ?? {
          profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 0 },
          righe: [],
        },
      );
    }
    if (url.pathname === "/api/agent/v1/seeds") {
      return jsonResponse(options.seedsPayload ?? { semi: [] });
    }
    return jsonResponse({});
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 200,
    fetchImpl,
    getSecret: () => "tok-segreto",
  });

  const tools = createTools(makeCtx(options.ctx), {
    yaca,
    database: options.database,
    workspaceDir: options.workspaceDir,
    compileRetryDelaysMs: [0, 0],
  });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return { text, data: JSON.parse(text) as Record<string, unknown> };
  };

  return { calls, run };
}

describe("slugProfilo", () => {
  test("normalizza maiuscole, accenti, spazi e caratteri speciali", () => {
    expect(slugProfilo("Generale")).toBe("generale");
    expect(slugProfilo("Bambini")).toBe("bambini");
    expect(slugProfilo("Caffè & Più Belle")).toBe("caffe-piu-belle");
    expect(slugProfilo("  Papà   2026  ")).toBe("papa-2026");
    expect(slugProfilo("🎬")).toBe("profilo");
  });
});

describe("stato: documenti e voti", () => {
  test("senza documenti restituisce lista vuota con totale 0 e troncato false", async () => {
    const { sqlite, database } = createMigratedDb();
    try {
      const wsDir = makeTempDir("film-ws-empty-");
      const h = createHarness({
        workspaceDir: wsDir,
        database,
        statePayload: {
          profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
        },
      });

      const { data } = await h.run("stato");
      expect(data.documenti).toEqual({
        slug: "generale",
        file: [],
        totale: 0,
        troncato: false,
      });
      expect(data.voti).toEqual({ vistiSenzaVoto: 0, saltati: 0, esempi: [] });
    } finally {
      sqlite.close();
    }
  });

  test("elenca ricorsivamente file multipli e sottocartelle senza iniettare il contenuto", async () => {
    const { sqlite, database } = createMigratedDb();
    try {
      const wsDir = makeTempDir("film-ws-docs-");
      const profileDir = path.join(wsDir, "persone", "caffe-piu-belle");
      const contestiDir = path.join(profileDir, "contesti");
      const noteDir = path.join(profileDir, "note");
      fs.mkdirSync(contestiDir, { recursive: true });
      fs.mkdirSync(noteDir, { recursive: true });

      const secretMarker = "VINCOLO_SEGRETO_NON_INIETTARE_NO_ANIME";
      fs.writeFileSync(
        path.join(profileDir, "gusti.md"),
        `## Vincoli\n- ${secretMarker}\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(profileDir, "scelte.md"),
        "SCELTA_SEGRETA_NON_INIETTARE\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(contestiDir, "coppia.md"),
        "CONTESTO_SEGRETO_COPPIA\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(noteDir, "idee.md"),
        "NOTA_SEGRETA_IDEE\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(profileDir, "appunti-liberi.md"),
        "APPUNTO_SEGRETO\n",
        "utf8",
      );

      // File di un altro profilo: non deve comparire.
      const otherDir = path.join(wsDir, "persone", "altro-profilo");
      fs.mkdirSync(otherDir, { recursive: true });
      fs.writeFileSync(path.join(otherDir, "gusti.md"), "ALTRO\n", "utf8");

      const h = createHarness({
        workspaceDir: wsDir,
        database,
        statePayload: {
          profilo: {
            id: "p_caf",
            nome: "Caffè & Più Belle",
            tipo: "generale",
            attivo: true,
          },
        },
      });

      const { data, text } = await h.run("stato");
      expect(data.documenti).toEqual({
        slug: "caffe-piu-belle",
        file: [
          { path: "persone/caffe-piu-belle/appunti-liberi.md" },
          { path: "persone/caffe-piu-belle/contesti/coppia.md", kind: "contesto" },
          { path: "persone/caffe-piu-belle/gusti.md", kind: "gusti" },
          { path: "persone/caffe-piu-belle/note/idee.md", kind: "note" },
          { path: "persone/caffe-piu-belle/scelte.md", kind: "scelte" },
        ],
        totale: 5,
        troncato: false,
      });
      expect(text).not.toContain(secretMarker);
      expect(text).not.toContain("SCELTA_SEGRETA_NON_INIETTARE");
      expect(text).not.toContain("CONTESTO_SEGRETO_COPPIA");
      expect(text).not.toContain("NOTA_SEGRETA_IDEE");
      expect(text).not.toContain("APPUNTO_SEGRETO");
      expect(text).not.toContain("altro-profilo");
    } finally {
      sqlite.close();
    }
  });

  test("tronca l'elenco a 20 file riportando totale e troncato: true senza contenuto", async () => {
    const { sqlite, database } = createMigratedDb();
    try {
      const wsDir = makeTempDir("film-ws-truncate-");
      const profileDir = path.join(wsDir, "persone", "serata-film");
      const subDir = path.join(profileDir, "contesti");
      fs.mkdirSync(subDir, { recursive: true });

      for (let i = 1; i <= 25; i++) {
        const name = `doc-${String(i).padStart(2, "0")}.md`;
        const target = i <= 15 ? profileDir : subDir;
        fs.writeFileSync(path.join(target, name), `SEGRETO_${i}\n`, "utf8");
      }

      const h = createHarness({
        workspaceDir: wsDir,
        database,
        statePayload: {
          profilo: { id: "p_sf", nome: "Serata Film", tipo: "generale", attivo: true },
        },
      });

      const { data, text } = await h.run("stato");
      const documenti = data.documenti as {
        slug: string;
        file: Array<{ path: string; kind?: string }>;
        totale: number;
        troncato: boolean;
      };
      expect(documenti.slug).toBe("serata-film");
      expect(documenti.totale).toBe(25);
      expect(documenti.troncato).toBe(true);
      expect(documenti.file).toHaveLength(20);
      expect(documenti.file[0]).toEqual({
        path: "persone/serata-film/contesti/doc-16.md",
        kind: "contesto",
      });
      expect(text).not.toContain("SEGRETO_");
    } finally {
      sqlite.close();
    }
  });

  test("voti conta i visti senza voto escludendo quelli in un post voti aperto", async () => {
    const { sqlite, database } = createMigratedDb();
    try {
      const wsDir = makeTempDir("film-ws-votes-");
      // Post voti aperto in un altro turno sullo stesso profilo: 101 e 102 vanno esclusi.
      proposePendingAction(
        {
          userId: "user-1",
          instanceId: "inst-film-1",
          appId: "film",
          chatId: "chat-altro",
          turnId: "turn-altro",
          actionType: FILM_VOTES_ACTION_TYPE,
          dedupeKey: "votes-open-1",
          payload: {
            title: "Vota 2 titoli visti",
            items: [
              { tmdbId: 101, medium: "movie", titolo: "Già in post 1", anno: 2020, poster: null, choice: "salta" },
              { tmdbId: 102, medium: "movie", titolo: "Già in post 2", anno: 2021, poster: null, choice: "salta" },
            ],
          },
        },
        { database },
      );

      const seeds = [
        { tmdbId: 101, medium: "movie", chiave: "movie:101", titolo: "Già in post 1", tipo: "watched", peso: 2, at: "2026-12-24T10:00:00Z" },
        { tmdbId: 102, medium: "movie", chiave: "movie:102", titolo: "Già in post 2", tipo: "watched", peso: 2, at: "2026-12-23T10:00:00Z" },
        { tmdbId: 201, medium: "movie", chiave: "movie:201", titolo: "Film Più Recente", tipo: "watched", peso: 2, at: "2026-12-22T10:00:00Z" },
        { tmdbId: 202, medium: "series", chiave: "tv:202", titolo: "Serie Recente", tipo: "watched", peso: 2, at: "2026-12-21T10:00:00Z" },
        { tmdbId: 203, medium: "movie", chiave: "movie:203", titolo: "Terzo", tipo: "watched", peso: 2, at: "2026-12-20T10:00:00Z" },
        { tmdbId: 204, medium: "movie", chiave: "movie:204", titolo: "Quarto", tipo: "watched", peso: 2, at: "2026-12-19T10:00:00Z" },
        { tmdbId: 205, medium: "movie", chiave: "movie:205", titolo: "Quinto", tipo: "watched", peso: 2, at: "2026-12-18T10:00:00Z" },
        { tmdbId: 206, medium: "movie", chiave: "movie:206", titolo: "Sesto", tipo: "watched", peso: 2, at: "2026-12-17T10:00:00Z" },
        { tmdbId: 300, medium: "movie", chiave: "movie:300", titolo: "Già Amato", tipo: "loved", peso: 4, at: "2026-12-24T12:00:00Z" },
        { tmdbId: 301, medium: "movie", chiave: "movie:301", titolo: "Già Piaciuto", tipo: "liked", peso: 3, at: "2026-12-24T11:00:00Z" },
      ];

      const h = createHarness({
        workspaceDir: wsDir,
        database,
        seedsPayload: { semi: seeds },
      });

      const { data } = await h.run("stato");
      expect(data.voti).toEqual({
        vistiSenzaVoto: 6,
        saltati: 0,
        esempi: [
          "Film Più Recente",
          "Serie Recente",
          "Terzo",
          "Quarto",
          "Quinto",
        ],
      });
    } finally {
      sqlite.close();
    }
  });
});

describe("YACA_SYSTEM_PROMPT e skill: progressive disclosure documenti e voti", () => {
  test("prompt minimale indica stato.documenti e la skill documenti-routine conserva le convenzioni", async () => {
    const { documentiRoutineSkillFiles } = await import("../skills");
    const docsSkill = documentiRoutineSkillFiles()["SKILL.md"]!;

    expect(YACA_SYSTEM_PROMPT).toContain("Controlla `stato.documenti`");
    expect(YACA_SYSTEM_PROMPT).toContain("persone/<slug>/");
    expect(YACA_SYSTEM_PROMPT).toContain("append_file");
    expect(YACA_SYSTEM_PROMPT).not.toContain("Lettura obbligatoria dei documenti del profilo");
    expect(YACA_SYSTEM_PROMPT).not.toContain("se `gusti.md` manca crealo");

    expect(docsSkill).toContain("## Vincoli");
    expect(docsSkill).toContain("non obbligatori");
    expect(docsSkill).toContain("Progressive disclosure");
    expect(docsSkill).toContain("append_file");
  });

  test("indica il path relativo della skill artefatti e la proposta voti dopo audit/cura", async () => {
    const { profiliVotiSkillFiles } = await import("../skills");
    expect(YACA_SYSTEM_PROMPT).toContain("skills/artefatti/SKILL.md");
    expect(YACA_SYSTEM_PROMPT).toContain("save_artifact");
    expect(YACA_SYSTEM_PROMPT).toContain("proponi_voti");
    expect(profiliVotiSkillFiles()["SKILL.md"]).toContain("voti.vistiSenzaVoto");
  });
});
