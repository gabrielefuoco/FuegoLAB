import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { createYacaClient } from "../index";
import { coldStartSkillFiles } from "../skills";
import { createYacaCliTool } from "../yacaCli";
import { createYacaCommands } from "../tools";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

/**
 * Test dedicati al ticket film-v11/01:
 * - calcolo deterministico di `stato.coldStart` senza chiamate extra a YACA;
 * - conteggio di `votiEspliciti` solo su `loved`/`liked`/`negative` (mai `watched`/`libreria`);
 * - normalizzazione di `righe` (array o conteggio numerico) e fail-safe sui file locali;
 * - immunità al troncamento di `stato.documenti` (oltre 20 file);
 * - contenuto minimo e trigger della skill `cold-start` e documentazione in `yaca help stato`.
 */

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return {
    userId: "user-cs-1",
    instanceId: "inst-film-cs-1",
    chatInstanceId: "inst-film-cs-1",
    authorId: "user-cs-1",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-cs-1",
    turnId: "turn-cs-1",
    emitHitlProposed: () => {},
  };
}

function createHarness(workspaceDir: string, statePayload: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === "/api/agent/v1/state") {
      return jsonResponse(statePayload);
    }
    if (url.pathname === "/api/agent/v1/seeds") {
      return jsonResponse({ semi: [] });
    }
    return jsonResponse({});
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 200,
    fetchImpl,
    getSecret: () => "tok-segreto",
  });

  const tools = createTools(makeCtx(), {
    yaca,
    workspaceDir,
    compileRetryDelaysMs: [0, 0],
  });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as never);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return { text, data: JSON.parse(text) as Record<string, unknown> };
  };

  return { calls, run, byName };
}

describe("film v11/01 — stato.coldStart", () => {
  test("profilo vuoto senza documenti: profiloVuoto=true e documentiMancanti=true, zero chiamate extra", async () => {
    const wsDir = makeTempDir("film-cs-empty-");
    const h = createHarness(wsDir, {
      profilo: { id: "p_new", nome: "Nuovo Profilo", tipo: "generale", attivo: true },
      semi: { totale: 0 },
      righe: [],
    });

    const { data } = await h.run("stato");
    expect(data.coldStart).toEqual({
      profiloVuoto: true,
      semi: 0,
      votiEspliciti: 0,
      righe: 0,
      haGusti: false,
      haScelte: false,
      documentiMancanti: true,
    });
    expect(h.calls).toEqual(["/api/agent/v1/state", "/api/agent/v1/seeds"]);
  });

  test("profilo vuoto con campo semi assente e profilo.nome assente (fail-safe)", async () => {
    const wsDir = makeTempDir("film-cs-noprofile-");
    const h = createHarness(wsDir, {});

    const { data } = await h.run("stato");
    expect(data.coldStart).toEqual({
      profiloVuoto: true,
      semi: 0,
      votiEspliciti: 0,
      righe: 0,
      haGusti: false,
      haScelte: false,
      documentiMancanti: true,
    });
  });

  test("profilo ricco con gusti.md e scelte.md non vuoti: profiloVuoto=false e documentiMancanti=false", async () => {
    const wsDir = makeTempDir("film-cs-rich-");
    const profileDir = path.join(wsDir, "persone", "generale");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "gusti.md"), "## Vincoli\n- No horror\n", "utf8");
    fs.writeFileSync(path.join(profileDir, "scelte.md"), "- 2026-12-26: setup iniziale\n", "utf8");

    const h = createHarness(wsDir, {
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 25, loved: 4, liked: 6, negative: 2, watched: 10, libreria: 3 },
      righe: [{ rowId: "r_1" }, { rowId: "r_2" }, { rowId: "r_3" }],
    });

    const { data } = await h.run("stato");
    expect(data.coldStart).toEqual({
      profiloVuoto: false,
      semi: 25,
      votiEspliciti: 12,
      righe: 3,
      haGusti: true,
      haScelte: true,
      documentiMancanti: false,
    });
    expect(h.calls).toEqual(["/api/agent/v1/state", "/api/agent/v1/seeds"]);
  });

  test("semi presenti ma documenti assenti o parziali: documentiMancanti=true", async () => {
    const wsDir = makeTempDir("film-cs-nodocs-");
    const h = createHarness(wsDir, {
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 8, loved: 2, liked: 1, watched: 5 },
      righe: 4,
    });

    const first = await h.run("stato");
    expect(first.data.coldStart).toEqual({
      profiloVuoto: false,
      semi: 8,
      votiEspliciti: 3,
      righe: 4,
      haGusti: false,
      haScelte: false,
      documentiMancanti: true,
    });

    // Solo gusti.md pieno: documentiMancanti resta true finché manca scelte.md.
    const profileDir = path.join(wsDir, "persone", "generale");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "gusti.md"), "Ama sci-fi\n", "utf8");

    const second = await h.run("stato");
    expect(second.data.coldStart).toMatchObject({
      haGusti: true,
      haScelte: false,
      documentiMancanti: true,
    });
  });

  test("gusti.md vuoto o di soli spazi: haGusti=false e documentiMancanti=true", async () => {
    const wsDir = makeTempDir("film-cs-blank-");
    const profileDir = path.join(wsDir, "persone", "generale");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "gusti.md"), "   \n\t\n", "utf8");
    fs.writeFileSync(path.join(profileDir, "scelte.md"), "Ok\n", "utf8");

    const h = createHarness(wsDir, {
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 5, watched: 5 },
      righe: [],
    });

    const { data } = await h.run("stato");
    expect(data.coldStart).toEqual({
      profiloVuoto: false,
      semi: 5,
      votiEspliciti: 0,
      righe: 0,
      haGusti: false,
      haScelte: true,
      documentiMancanti: true,
    });
  });

  test("votiEspliciti esclude watched/libreria e somma negative solo se esposto", async () => {
    const wsDir = makeTempDir("film-cs-votes-");
    const hNoNeg = createHarness(wsDir, {
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 40, loved: 3, liked: 5, watched: 20, libreria: 12 },
      righe: [],
    });
    const noNeg = await hNoNeg.run("stato");
    expect(noNeg.data.coldStart).toMatchObject({
      semi: 40,
      votiEspliciti: 8,
    });

    const hWithNeg = createHarness(wsDir, {
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 43, loved: 3, liked: 5, negative: 3, watched: 20, libreria: 12 },
      righe: [],
    });
    const withNeg = await hWithNeg.run("stato");
    expect(withNeg.data.coldStart).toMatchObject({
      semi: 43,
      votiEspliciti: 11,
    });
  });

  test("non risente del troncamento di stato.documenti (>20 file) ed evita directory al posto dei file", async () => {
    const wsDir = makeTempDir("film-cs-manyfiles-");
    const profileDir = path.join(wsDir, "persone", "generale");
    fs.mkdirSync(profileDir, { recursive: true });
    for (let i = 1; i <= 25; i++) {
      fs.writeFileSync(path.join(profileDir, `aaa-${String(i).padStart(2, "0")}.md`), "x\n", "utf8");
    }
    fs.writeFileSync(path.join(profileDir, "gusti.md"), "Ama thriller\n", "utf8");
    // scelte.md creato come directory: deve fallire in sicurezza con haScelte=false.
    fs.mkdirSync(path.join(profileDir, "scelte.md"));

    const h = createHarness(wsDir, {
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 10, loved: 5, liked: 5 },
      righe: [],
    });

    const { data } = await h.run("stato");
    const documenti = data.documenti as { troncato: boolean };
    expect(documenti.troncato).toBe(true);
    expect(data.coldStart).toMatchObject({
      haGusti: true,
      haScelte: false,
      documentiMancanti: true,
    });
  });
});

describe("film v11/01 — documentazione help e skill cold-start", () => {
  test("yaca help stato documenta coldStart e la skill contiene tutte le fasi chiave", async () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok-test",
    });
    const commands = createYacaCommands(makeCtx(), { yaca });
    const cliTool = createYacaCliTool(commands);
    const helpRaw = await cliTool.execute(
      "tc-help-stato",
      { command: "help stato" },
      undefined,
      undefined,
      {} as never,
    );
    const helpText = (helpRaw.content[0] as { type: "text"; text: string }).text;
    expect(helpText).toContain("coldStart");
    expect(helpText).toContain("documentiMancanti");
    expect(helpText).toContain("votiEspliciti");

    const skillMd = coldStartSkillFiles()["SKILL.md"] ?? "";
    expect(skillMd).toContain("name: cold-start");
    expect(skillMd).toContain("stato.coldStart");
    expect(skillMd).toContain("proponi_voti --candidati");
    expect(skillMd).toContain("segna_gusto --tmdbId <chiave> --tipo loved|liked|negative");
    expect(skillMd).toContain("skills/artefatti/SKILL.md");
    expect(skillMd).toContain("analizza_home --dettagliSemi");
    expect(skillMd).toContain("valuta_cataloghi");
    expect(skillMd).toContain("aggiorna_yaca --azione installa");
  });
});
