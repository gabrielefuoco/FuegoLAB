import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCtx(): ToolContext {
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
  };
}

function createHarness(statePayload: Record<string, unknown>) {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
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
    compileRetryDelaysMs: [0, 0],
  });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return { text, data: JSON.parse(text) as Record<string, unknown>, tool };
  };

  return { run, byName };
}

function buildSospetti(count: number, withSeverity: boolean) {
  const motivi = ["imdb-non-mappato", "id-non-risolto", "kitsu-senza-mappa"];
  return Array.from({ length: count }, (_, i) => {
    const motivo = motivi[i % motivi.length]!;
    const isError = withSeverity && (i === 50 || i === 65);
    return {
      itemId: `movie:${1000 + i}`,
      rawItemId: `tmdb:${1000 + i}`,
      titolo: isError ? `Errore Reale ${i}` : `Titolo ${i}`,
      motivo: isError ? "medium-incoerente" : motivo,
      chiaveSuggerita: isError ? `tv:${1000 + i}` : undefined,
      alternative: [{ itemId: `tv:${2000 + i}`, tmdbId: 2000 + i, medium: "tv", name: `Alt ${i}`, year: "2020" }],
      ignorato: false,
      ...(withSeverity
        ? {
            gravita: isError ? "errore" : "provenienza",
            richiedeIntervento: isError,
          }
        : {}),
    };
  });
}

describe("ticket 07 (v8) — stato leggero e libreriaSospette compatto", () => {
  test("con 67 sospetti senza gravita: niente duplicazioni, perMotivo completo ed esempi <= 3", async () => {
    const sospetti = buildSospetti(67, false);
    const h = createHarness({
      versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 73, loved: 10, liked: 20, watched: 30, libreria: 13 },
      risoluzioniSospette: sospetti,
      righe: [],
      cura: { versione: 1, operazioni: 0, aggiornataIl: null },
      compilata: null,
      segnaliDopo: 0,
    });

    const { data, text } = await h.run("stato");
    expect(data.risoluzioniSospette).toBeUndefined();
    expect(text).not.toContain('"risoluzioniSospette"');
    expect(text).not.toContain('"alternative"');

    const lib = data.libreriaSospette as {
      totale: number;
      errori?: number;
      perMotivo: Record<string, number>;
      esempi: Array<Record<string, unknown>>;
    };
    expect(lib.totale).toBe(67);
    expect(lib.errori).toBeUndefined();
    expect(lib.perMotivo).toEqual({
      "imdb-non-mappato": 23,
      "id-non-risolto": 22,
      "kitsu-senza-mappa": 22,
    });
    expect(lib.esempi).toHaveLength(3);
    expect(lib.esempi[0]).toEqual({
      itemId: "movie:1000",
      rawItemId: "tmdb:1000",
      titolo: "Titolo 0",
      motivo: "imdb-non-mappato",
      ignorato: false,
    });
  });

  test("con 67 sospetti e gravita/richiedeIntervento YACA v8: conta errori e li privilegia negli esempi", async () => {
    const sospetti = buildSospetti(67, true);
    const h = createHarness({
      versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 73, loved: 10, liked: 20, watched: 30, libreria: 13 },
      risoluzioniSospette: sospetti,
      righe: [],
      cura: { versione: 1, operazioni: 0, aggiornataIl: null },
      compilata: null,
      segnaliDopo: 0,
    });

    const { data } = await h.run("stato");
    expect(data.risoluzioniSospette).toBeUndefined();

    const lib = data.libreriaSospette as {
      totale: number;
      errori?: number;
      perMotivo: Record<string, number>;
      esempi: Array<Record<string, unknown>>;
    };
    expect(lib.totale).toBe(67);
    expect(lib.errori).toBe(2);
    expect(lib.perMotivo).toEqual({
      "imdb-non-mappato": 23,
      "id-non-risolto": 22,
      "kitsu-senza-mappa": 20,
      "medium-incoerente": 2,
    });
    expect(lib.esempi).toHaveLength(2);
    expect(lib.esempi.map((e) => e.itemId)).toEqual(["movie:1050", "movie:1065"]);
    expect(lib.esempi[0]).toMatchObject({
      itemId: "movie:1050",
      motivo: "medium-incoerente",
      chiaveSuggerita: "tv:1050",
      gravita: "errore",
      richiedeIntervento: true,
    });
  });

  test("senza risoluzioniSospette restituisce forma compatta vuota", async () => {
    const h = createHarness({
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
    });
    const { data } = await h.run("stato");
    expect(data.libreriaSospette).toEqual({
      totale: 0,
      perMotivo: {},
      esempi: [],
    });
  });

  test("descrizione tool stato e skill curatela documentano perMotivo, errori? e max 3 esempi", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    const h = createHarness({});
    const statoTool = h.byName.get("stato");
    expect(statoTool?.description).toContain("perMotivo");
    expect(statoTool?.description).toContain("errori?");
    expect(statoTool?.description).toContain("3 esempi");
    expect(curatela).toContain("perMotivo");
    expect(curatela).toContain("errori?");
    expect(curatela).toContain("max 3");
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");
  });
});
