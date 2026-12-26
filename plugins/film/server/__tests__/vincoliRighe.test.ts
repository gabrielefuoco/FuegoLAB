/**
 * Ticket v5/02 — `analizza_home` controlla i vincoli dentro le righe (`violazioniVincolo`)
 * e `righe` espone `dettagliSemi` (`?dettagli=1` + fallback batch `POST /semi/dettagli`),
 * conteggio `anime` e `titoliMax` 0..60.
 */
import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

interface RecordedCall {
  path: string;
  method: string;
  body?: unknown;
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

function makeTitles(count: number, medium: "movie" | "series" = "movie") {
  return Array.from({ length: count }, (_, idx) => {
    const tmdbId = 5000 + idx;
    return {
      key: `${medium === "series" ? "tv" : "movie"}:${tmdbId}`,
      tmdbId,
      medium,
      titolo: `Titolo ${tmdbId}`,
    };
  });
}

function createHarness(options: {
  rows?: unknown;
  seeds?: unknown;
  batchDetails?: Record<
    string,
    {
      tmdbId: number;
      medium: "movie" | "series";
      titolo: string;
      generi: string[];
      anno: number | string | null;
      voto?: number | null;
      anime: boolean;
    }
  >;
}) {
  const calls: RecordedCall[] = [];

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(typeof input === "string" ? input : input.toString());
    let body: unknown;
    if (typeof init?.body === "string" && init.body.trim()) {
      body = JSON.parse(init.body) as unknown;
    }
    calls.push({
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body,
    });

    if (parsed.pathname === "/api/agent/v1/rows") {
      return jsonResponse(
        options.rows ?? {
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          righe: [],
        },
      );
    }
    if (parsed.pathname === "/api/agent/v1/seeds") {
      return jsonResponse(
        options.seeds ?? {
          versioni: { artefatto: "a1", ricetta: "r1" },
          semi: [],
        },
      );
    }
    if (parsed.pathname === "/api/agent/v1/semi/dettagli" && init?.method === "POST") {
      const chiavi = Array.isArray((body as { chiavi?: unknown })?.chiavi)
        ? ((body as { chiavi: string[] }).chiavi ?? [])
        : [];
      const dettagli = chiavi
        .map((chiave) => {
          const item = options.batchDetails?.[chiave];
          if (!item) return null;
          return {
            chiave,
            tmdbId: item.tmdbId,
            medium: item.medium,
            titolo: item.titolo,
            generi: item.generi,
            anno: item.anno,
            voto: item.voto ?? null,
            anime: item.anime,
            trovato: true,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      return jsonResponse({ dettagli });
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-vincoli-v5",
  });
  const tools = createTools(makeCtx(), { yaca });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    return JSON.parse((result.content[0] as { type: "text"; text: string }).text) as Record<
      string,
      any
    >;
  };

  return {
    calls,
    batchCalls: () => calls.filter((c) => c.path === "/api/agent/v1/semi/dettagli"),
    rowCalls: () => calls.filter((c) => c.path.startsWith("/api/agent/v1/rows")),
    runAnalizza: (params: Record<string, unknown> = {}) => run("analizza_home", params),
    runRighe: (params: Record<string, unknown> = {}) => run("righe", params),
  };
}

describe("plugin film — vincoli dentro le righe e righe con dettagli (ticket v5/02)", () => {
  test("skill curatela menziona violazioniVincolo e righe con dettagliSemi", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("violazioniVincolo");
    expect(curatela).toMatch(/righe.*dettagliSemi/);
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");
  });

  test("analizza_home segnala violazioniVincolo su righe accese e su spente solo con includiSpente", async () => {
    const h = createHarness({
      rows: {
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        righe: [
          {
            rowId: "r_accesa",
            nome: "Sci-fi",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 129],
            semiChiavi: ["movie:603", "movie:129"],
            titoli: makeTitles(6, "movie"),
          },
          {
            rowId: "r_spenta",
            nome: "Vecchia",
            origine: "motore",
            stato: "spenta",
            medium: "series",
            semi: [1429],
            semiChiavi: ["tv:1429"],
            titoli: makeTitles(6, "series"),
          },
        ],
      },
      seeds: {
        semi: [
          { tmdbId: 603, medium: "movie", chiave: "movie:603", titolo: "Matrix", tipo: "loved", peso: 4 },
          { tmdbId: 129, medium: "movie", chiave: "movie:129", titolo: "La città incantata", tipo: "loved", peso: 4 },
          { tmdbId: 1429, medium: "series", chiave: "tv:1429", titolo: "L'attacco dei giganti", tipo: "liked", peso: 3 },
          { tmdbId: 1001, medium: "series", chiave: "tv:1001", titolo: "Cowboy Bebop", tipo: "loved", peso: 4 },
        ],
      },
      batchDetails: {
        "movie:603": { tmdbId: 603, medium: "movie", titolo: "Matrix", generi: ["Fantascienza"], anno: 1999, anime: false },
        "movie:129": { tmdbId: 129, medium: "movie", titolo: "La città incantata", generi: ["Animazione", "Fantasy"], anno: 2001, anime: true },
        "tv:1429": { tmdbId: 1429, medium: "series", titolo: "L'attacco dei giganti", generi: ["Animazione", "Azione"], anno: 2013, anime: true },
        "tv:1001": { tmdbId: 1001, medium: "series", titolo: "Cowboy Bebop", generi: ["Anime", "Sci-Fi"], anno: 1998, anime: true },
      },
    });

    // Default: solo righe accese
    const resAccese = await h.runAnalizza({ vincoli: ["no anime"] });
    expect(resAccese.violazioniVincolo).toEqual([
      {
        rowId: "r_accesa",
        nome: "Sci-fi",
        stato: "accesa",
        titoli: [{ chiave: "movie:129", titolo: "La città incantata", motivo: "vincolo: no anime" }],
      },
    ]);
    expect(resAccese.totali.violazioniVincolo).toBe(1);
    expect(resAccese.sommario.violazioniVincolo).toBe(1);
    expect(resAccese.sommario.gravitaMassima).toBe("alta");
    // Nessun duplicato in semiScoperti
    expect(resAccese.semiScoperti).toEqual([]);
    expect(resAccese.esclusiDaVincolo.map((e: any) => e.chiave).sort()).toEqual(["tv:1001", "tv:1429"]);
    expect(h.batchCalls()).toHaveLength(1);

    // Con includiSpente: true anche la riga spenta entra in violazioniVincolo
    const resTutte = await h.runAnalizza({ vincoli: ["no anime"], includiSpente: true });
    expect(resTutte.violazioniVincolo).toEqual([
      {
        rowId: "r_accesa",
        nome: "Sci-fi",
        stato: "accesa",
        titoli: [{ chiave: "movie:129", titolo: "La città incantata", motivo: "vincolo: no anime" }],
      },
      {
        rowId: "r_spenta",
        nome: "Vecchia",
        stato: "spenta",
        titoli: [{ chiave: "tv:1429", titolo: "L'attacco dei giganti", motivo: "vincolo: no anime" }],
      },
    ]);
    expect(resTutte.totali.violazioniVincolo).toBe(2);
    expect(resTutte.semiScoperti).toEqual([]);
    expect(resTutte.esclusiDaVincolo.map((e: any) => e.chiave)).toEqual(["tv:1001"]);
  });

  test("analizza_home segnala escludiSemi dentro le righe senza chiamare /semi/dettagli", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_sitcom",
            nome: "Sitcom",
            origine: "agente",
            stato: "accesa",
            medium: "series",
            semi: [1420, 1668],
            semiChiavi: ["tv:1420", "tv:1668"],
            titoli: makeTitles(5, "series"),
          },
        ],
      },
      seeds: {
        semi: [
          { tmdbId: 1420, medium: "series", chiave: "tv:1420", titolo: "New Girl", tipo: "loved", peso: 4 },
        ],
      },
    });

    const data = await h.runAnalizza({ escludiSemi: ["tv:1420"] });
    expect(h.batchCalls()).toHaveLength(0);
    expect(data.violazioniVincolo).toEqual([
      {
        rowId: "r_sitcom",
        nome: "Sitcom",
        stato: "accesa",
        titoli: [{ chiave: "tv:1420", titolo: "New Girl", motivo: "escludiSemi" }],
      },
    ]);
    expect(data.totali.violazioniVincolo).toBe(1);
    expect(data.semiScoperti).toEqual([]);
  });

  test("righe con dettagliSemi: true passa ?dettagli=1 e riporta anime e semiDettagli compatti", async () => {
    const h = createHarness({
      rows: {
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        righe: [
          {
            rowId: "r_mix",
            nome: "Mix",
            ordine: 1,
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 129],
            semiChiavi: ["movie:603", "movie:129"],
            semiDettagli: [
              { chiave: "movie:603", tmdbId: 603, medium: "movie", titolo: "Matrix", generi: ["Azione", "Sci-Fi"], anno: 1999, voto: 8.2, anime: false },
              { chiave: "movie:129", tmdbId: 129, medium: "movie", titolo: "La città incantata", generi: ["Animazione"], anno: 2001, voto: 8.5, anime: true },
            ],
            titoli: makeTitles(5, "movie"),
          },
        ],
      },
    });

    const data = await h.runRighe({ dettagliSemi: true });
    expect(h.rowCalls()[0]!.path).toBe("/api/agent/v1/rows?dettagli=1");
    expect(h.batchCalls()).toHaveLength(0);
    expect(data.righe[0].anime).toBe(1);
    expect(data.righe[0].semiDettagli).toEqual([
      { chiave: "movie:603", titolo: "Matrix", generi: ["Azione", "Sci-Fi"], anno: "1999", anime: false },
      { chiave: "movie:129", titolo: "La città incantata", generi: ["Animazione"], anno: "2001", anime: true },
    ]);
  });

  test("righe con dettagli: true usa fallback batch POST /semi/dettagli se semiDettagli manca", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_old",
            nome: "Senza dettagli inline",
            ordine: 1,
            origine: "motore",
            stato: "accesa",
            medium: "series",
            semi: [1429, 1399],
            semiChiavi: ["tv:1429", "tv:1399"],
            titoli: makeTitles(3, "series"),
          },
        ],
      },
      batchDetails: {
        "tv:1429": { tmdbId: 1429, medium: "series", titolo: "L'attacco dei giganti", generi: ["Animazione"], anno: 2013, anime: true },
        "tv:1399": { tmdbId: 1399, medium: "series", titolo: "Il trono di spade", generi: ["Drama"], anno: 2011, anime: false },
      },
    });

    const data = await h.runRighe({ dettagli: true });
    expect(h.rowCalls()[0]!.path).toBe("/api/agent/v1/rows?dettagli=1");
    expect(h.batchCalls()).toHaveLength(1);
    expect(data.righe[0].anime).toBe(1);
    expect(data.righe[0].semiDettagli).toEqual([
      { chiave: "tv:1429", titolo: "L'attacco dei giganti", generi: ["Animazione"], anno: "2013", anime: true },
      { chiave: "tv:1399", titolo: "Il trono di spade", generi: ["Drama"], anno: "2011", anime: false },
    ]);
  });

  test("righe gestisce correttamente titoliMax: 0 (solo conteggi) e titoliMax: 60 (pieni, non troncati)", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_60",
            nome: "Catalogo pieno",
            ordine: 1,
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [603],
            semiChiavi: ["movie:603"],
            titoli: makeTitles(60, "movie"),
          },
        ],
      },
    });

    const zero = await h.runRighe({ titoliMax: 0 });
    expect(zero.righe[0].totaleTitoli).toBe(60);
    expect(zero.righe[0].titoliTroncati).toBe(true);
    expect(zero.righe[0].titoli).toEqual([]);

    const pieno = await h.runRighe({ titoliMax: 60 });
    expect(pieno.righe[0].totaleTitoli).toBe(60);
    expect(pieno.righe[0].titoliTroncati).toBe(false);
    expect(pieno.righe[0].titoli).toHaveLength(60);
  });
});
