/**
 * Ticket 10 — Qualità della curatela: tool `analizza_home` e prompt anti-duplicazione.
 *
 * Tutti i test sono offline con `fetch` finta: verificano calcolo locale di titoli in comune,
 * righe vuote o quasi, semi positivi del profilo scoperti, sovrapposizione semi tra righe
 * dell'agente (distinguendo `movie:<id>` da `tv:<id>`), ordinamento per gravità, compattezza
 * e regole nel prompt.
 */
import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  FILM_TOOL_LABELS,
  YACA_SYSTEM_PROMPT,
  createYacaClient,
} from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

interface RecordedCall {
  path: string;
  method: string;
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
  rows?: unknown;
  seeds?: unknown;
  rowsStatus?: number;
  seedsStatus?: number;
  handler?: (call: RecordedCall) => Response;
}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(typeof input === "string" ? input : input.toString());
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
    };
    calls.push(call);
    if (options.handler) return options.handler(call);
    if (parsed.pathname === "/api/agent/v1/rows") {
      return jsonResponse(
        options.rows ?? { versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" }, righe: [] },
        options.rowsStatus ?? 200,
      );
    }
    if (parsed.pathname === "/api/agent/v1/seeds") {
      return jsonResponse(
        options.seeds ?? { versioni: { artefatto: "a1", ricetta: "r1" }, semi: [] },
        options.seedsStatus ?? 200,
      );
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-analisi",
  });
  const tools = createTools(makeCtx(), { yaca });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (params: Record<string, unknown> = {}) => {
    const tool = byName.get("analizza_home");
    if (!tool) throw new Error("Tool analizza_home mancante");
    const result = await tool.execute("call-analizza", params, undefined, undefined, {} as any);
    return JSON.parse((result.content[0] as { type: "text"; text: string }).text) as Record<
      string,
      any
    >;
  };

  return { calls, run, tool: byName.get("analizza_home") };
}

function makeTitles(ids: number[], medium: "movie" | "series" = "movie", withTitle = true) {
  return ids.map((tmdbId) => ({
    key: `${medium === "series" ? "tv" : "movie"}:${tmdbId}`,
    tmdbId,
    medium,
    ...(withTitle ? { titolo: `Titolo ${tmdbId}` } : {}),
  }));
}

describe("plugin film — analizza_home (ticket 10)", () => {
  test("registra il tool e documenta nella skill curatela le regole anti-duplicazione", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(FILM_TOOL_LABELS.analizza_home).toBeTruthy();
    expect(curatela).toContain("analizza_home");
    expect(curatela).toMatch(/tesi distinta/i);
    expect(curatela).toMatch(/Sitcom.*Sitcom americane/i);
    expect(curatela).toMatch(/Sci-fi.*Fantascienza/i);
    expect(curatela).toMatch(/poche righe ben fatte/i);
    expect(curatela).toMatch(/compila.*analizza_home/is);
    expect(curatela).toMatch(/sogliaTitoliComuni/);
    expect(curatela).toMatch(/includiSpente/);
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");
  });

  test("nessuna sovrapposizione, nessuna riga vuota, tutti i semi positivi coperti (negative esclusi)", async () => {
    const h = createHarness({
      rows: {
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_ok" },
        righe: [
          {
            rowId: "r_scifi",
            nome: "Fantascienza",
            ordine: 1,
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 157336],
            semiChiavi: ["movie:603", "movie:157336"],
            titoli: makeTitles([1, 2, 3, 4, 5, 6], "movie"),
          },
          {
            rowId: "cat_comedy",
            nome: "Commedia",
            ordine: 2,
            origine: "motore",
            stato: "accesa",
            medium: "series",
            semi: [1420],
            semiChiavi: ["tv:1420"],
            titoli: makeTitles([10, 11, 12, 13, 14, 15], "series"),
          },
        ],
      },
      seeds: {
        semi: [
          { tmdbId: 603, medium: "movie", chiave: "movie:603", titolo: "Matrix", tipo: "loved", peso: 4 },
          { tmdbId: 157336, medium: "movie", chiave: "movie:157336", titolo: "Interstellar", tipo: "liked", peso: 3 },
          { tmdbId: 1420, medium: "series", chiave: "tv:1420", titolo: "New Girl", tipo: "watched", peso: 2 },
          { tmdbId: 999, medium: "movie", chiave: "movie:999", titolo: "Scartato", tipo: "negative", peso: 0 },
        ],
      },
    });

    const data = await h.run({ profileId: "p_gen" });

    expect(h.calls).toEqual([
      { path: "/api/agent/v1/rows?profileId=p_gen", method: "GET" },
      { path: "/api/agent/v1/seeds?profileId=p_gen", method: "GET" },
    ]);
    expect(data.versioni).toEqual({ artefatto: "a1", ricetta: "r1" });
    expect(data.sommario).toMatchObject({
      righeAnalizzate: 2,
      righeAgente: 1,
      righeMotore: 1,
      righeSpenteEscluse: 0,
      semiProfilo: 3,
      coppieTitoliComuni: 0,
      righeVuoteOQuasi: 0,
      semiScoperti: 0,
      coppieSemiAgente: 0,
      gravitaMassima: "nessuna",
    });
    expect(data.troncato).toBe(false);
    expect(data.righeVuote).toEqual([]);
    expect(data.coppieSemiAgente).toEqual([]);
    expect(data.coppieTitoliComuni).toEqual([]);
    expect(data.semiScoperti).toEqual([]);
    expect(data.nota).toMatch(/Nessuna sovrapposizione/i);
  });

  test("rileva titoli in comune tra righe, li ordina per gravità e limita gli esempi a 3", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_sitcom",
            nome: "Sitcom",
            origine: "agente",
            stato: "accesa",
            medium: "series",
            semi: [1420],
            semiChiavi: ["tv:1420"],
            titoli: makeTitles([1, 2, 3, 4, 5, 6, 7, 8], "series"),
          },
          {
            rowId: "r_sitcom_us",
            nome: "Sitcom americane",
            origine: "agente",
            stato: "accesa",
            medium: "series",
            semi: [1668],
            semiChiavi: ["tv:1668"],
            // 5 su 6 titoli in comune con r_sitcom -> alta gravità (quotaMin 0.83)
            titoli: makeTitles([1, 2, 3, 4, 5, 99], "series"),
          },
          {
            rowId: "r_drama",
            nome: "Drama",
            origine: "motore",
            stato: "accesa",
            medium: "series",
            semi: [1396],
            semiChiavi: ["tv:1396"],
            // 3 su 8 titoli in comune con r_sitcom (e 0 con r_sitcom_us) -> media (quotaMin 0.38)
            titoli: makeTitles([6, 7, 8, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29], "series"),
          },
          {
            rowId: "r_movie_same_id",
            nome: "Film vari",
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [10],
            semiChiavi: ["movie:10"],
            // Stessi tmdbId delle serie ma medium movie: non devono risultare in comune.
            titoli: makeTitles([1, 2, 3, 4, 5, 6], "movie"),
          },
        ],
      },
      seeds: { semi: [] },
    });

    const data = await h.run();
    const pairs = data.coppieTitoliComuni as Array<Record<string, any>>;

    expect(pairs).toHaveLength(2);
    expect(pairs[0]).toMatchObject({
      rigaA: { rowId: "r_sitcom", nome: "Sitcom", origine: "agente", titoli: 8 },
      rigaB: { rowId: "r_sitcom_us", nome: "Sitcom americane", origine: "agente", titoli: 6 },
      titoliComuni: 5,
      quotaMin: 0.83,
      gravita: "alta",
    });
    expect(pairs[0]!.esempi).toHaveLength(3);
    expect(pairs[0]!.esempi[0]).toEqual({ chiave: "tv:1", titolo: "Titolo 1" });

    expect(pairs[1]).toMatchObject({
      rigaA: { rowId: "r_sitcom", nome: "Sitcom" },
      rigaB: { rowId: "r_drama", nome: "Drama" },
      titoliComuni: 3,
      gravita: "media",
    });
    expect(data.sommario.gravitaMassima).toBe("alta");

    // Con soglia più alta sparisce la coppia minore.
    const strict = await h.run({ sogliaTitoliComuni: 5 });
    expect(strict.coppieTitoliComuni).toHaveLength(1);
  });

  test("rileva righe vuote e quasi vuote ed esclude le spente salvo includiSpente=true", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_empty",
            nome: "Vuota",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603],
            semiChiavi: ["movie:603"],
            titoli: [],
          },
          {
            rowId: "r_small",
            nome: "Quasi vuota",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [604],
            semiChiavi: ["movie:604"],
            // Duplicato interno: deve valere 3 titoli unici, non 4.
            titoli: [...makeTitles([1, 2, 3]), { key: "movie:1", tmdbId: 1, medium: "movie" }],
          },
          {
            rowId: "r_off",
            nome: "Spenta vuota",
            origine: "motore",
            stato: "spenta",
            medium: "movie",
            semi: [],
            semiChiavi: [],
            titoli: [],
          },
          {
            rowId: "r_ok",
            nome: "Piena",
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [605],
            semiChiavi: ["movie:605"],
            titoli: makeTitles([10, 11, 12, 13, 14]),
          },
        ],
      },
      seeds: { semi: [] },
    });

    const normal = await h.run();
    expect(normal.sommario.righeSpenteEscluse).toBe(1);
    expect(normal.righeVuote).toEqual([
      {
        rowId: "r_empty",
        nome: "Vuota",
        origine: "agente",
        stato: "accesa",
        medium: "movie",
        totaleTitoli: 0,
        tipo: "vuota",
        gravita: "alta",
      },
      {
        rowId: "r_small",
        nome: "Quasi vuota",
        origine: "agente",
        stato: "accesa",
        medium: "movie",
        totaleTitoli: 3,
        tipo: "quasi_vuota",
        gravita: "media",
      },
    ]);

    const withOff = await h.run({ includiSpente: true, sogliaQuasiVuota: 5 });
    expect(withOff.sommario.righeSpenteEscluse).toBe(0);
    expect((withOff.righeVuote as Array<{ rowId: string }>).map((r) => r.rowId)).toEqual([
      "r_empty",
      "r_off",
      "r_small",
      "r_ok",
    ]);
  });

  test("rileva semi scoperti distinguendo movie:1420 da tv:1420 e li ordina per gravità", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_movies",
            nome: "Film",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [1420],
            semiChiavi: ["movie:1420"],
            titoli: makeTitles([1, 2, 3, 4, 5]),
          },
        ],
      },
      seeds: {
        semi: [
          {
            tmdbId: 1420,
            medium: "movie",
            chiave: "movie:1420",
            titolo: "Breakfast on Pluto",
            tipo: "loved",
            peso: 4,
          },
          {
            tmdbId: 1420,
            medium: "series",
            chiave: "tv:1420",
            titolo: "New Girl",
            tipo: "loved",
            peso: 4,
            at: "2026-12-20T10:00:00.000Z",
          },
          {
            tmdbId: 603,
            medium: "movie",
            chiave: "movie:603",
            titolo: "Matrix",
            tipo: "liked",
            peso: 3,
          },
          {
            tmdbId: 27205,
            medium: "movie",
            chiave: "movie:27205",
            titolo: "Inception",
            tipo: "watched",
            peso: 2,
          },
          {
            tmdbId: 500,
            medium: "movie",
            chiave: "movie:500",
            titolo: "Non piaciuto",
            tipo: "negative",
            peso: 0,
          },
        ],
      },
    });

    const data = await h.run();
    expect(data.sommario.semiProfilo).toBe(4);
    expect(data.sommario.semiScoperti).toBe(3);
    expect(data.semiScoperti).toEqual([
      {
        tmdbId: 1420,
        chiave: "tv:1420",
        medium: "series",
        titolo: "New Girl",
        tipo: "loved",
        peso: 4,
        gravita: "alta",
      },
      {
        tmdbId: 603,
        chiave: "movie:603",
        medium: "movie",
        titolo: "Matrix",
        tipo: "liked",
        peso: 3,
        gravita: "media",
      },
      {
        tmdbId: 27205,
        chiave: "movie:27205",
        medium: "movie",
        titolo: "Inception",
        tipo: "watched",
        peso: 2,
        gravita: "bassa",
      },
    ]);
  });

  test("rileva righe dell'agente con semi identici, sottoinsiemi e sovrapposizione (ignorando motore e medium diversi)", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_a",
            nome: "Sci-fi",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 157336],
            semiChiavi: ["movie:603", "movie:157336"],
            titoli: makeTitles([1, 2, 3, 4, 5]),
          },
          {
            rowId: "r_b",
            nome: "Fantascienza",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [157336, 603],
            semiChiavi: ["movie:157336", "movie:603"],
            titoli: makeTitles([11, 12, 13, 14, 15]),
          },
          {
            rowId: "r_c",
            nome: "Sci-fi plus",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 157336, 27205],
            semiChiavi: ["movie:603", "movie:157336", "movie:27205"],
            titoli: makeTitles([21, 22, 23, 24, 25]),
          },
          {
            rowId: "r_d",
            nome: "Mindbender",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 27205, 550],
            semiChiavi: ["movie:603", "movie:27205", "movie:550"],
            titoli: makeTitles([31, 32, 33, 34, 35]),
          },
          {
            rowId: "r_series_1420",
            nome: "Serie 1420",
            origine: "agente",
            stato: "accesa",
            medium: "series",
            semi: [1420],
            semiChiavi: ["tv:1420"],
            titoli: makeTitles([41, 42, 43, 44, 45], "series"),
          },
          {
            rowId: "r_movie_1420",
            nome: "Film 1420",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [1420],
            semiChiavi: ["movie:1420"],
            titoli: makeTitles([51, 52, 53, 54, 55], "movie"),
          },
          {
            rowId: "cat_motore",
            nome: "Motore identica",
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [603, 157336],
            semiChiavi: ["movie:603", "movie:157336"],
            titoli: makeTitles([61, 62, 63, 64, 65]),
          },
        ],
      },
      seeds: { semi: [] },
    });

    const data = await h.run();
    const pairs = data.coppieSemiAgente as Array<Record<string, any>>;

    // r_a == r_b (identici, alta), r_a⊂r_c (sottoinsieme, alta), r_b⊂r_c (sottoinsieme, alta),
    // r_c ∩ r_d (jaccard 2/4 = 0.5, media). Nessuna coppia per 1420 (medium diversi) o motore.
    expect(pairs).toHaveLength(4);
    expect(pairs[0]).toMatchObject({
      rigaA: { rowId: "r_a" },
      rigaB: { rowId: "r_b" },
      identici: true,
      motivo: "semi_identici",
      gravita: "alta",
      jaccard: 1,
    });
    expect(pairs[1]).toMatchObject({ motivo: "sottoinsieme", gravita: "alta", quotaMin: 1 });
    expect(pairs[2]).toMatchObject({ motivo: "sottoinsieme", gravita: "alta", quotaMin: 1 });
    expect(pairs[3]).toMatchObject({
      rigaA: { rowId: "r_c" },
      rigaB: { rowId: "r_d" },
      semiComuni: 2,
      jaccard: 0.5,
      motivo: "sovrapposizione_semi",
      gravita: "media",
    });

    // Alzare la soglia Jaccard esclude la coppia 0.5 ma lascia identici e sottoinsiemi.
    const stricter = await h.run({ sogliaSovrapposizioneSemi: 0.7 });
    expect(stricter.coppieSemiAgente).toHaveLength(3);
  });

  test("tronca liste troppo lunghe e usa esempi da /seeds quando /rows non porta il titolo", async () => {
    const manyRows = Array.from({ length: 8 }, (_, idx) => ({
      rowId: `r_${idx}`,
      nome: `Riga ${idx}`,
      origine: "agente",
      stato: "accesa",
      medium: "movie",
      semi: [100 + idx],
      semiChiavi: [`movie:${100 + idx}`],
      // Stessi 4 titoli senza campo `titolo`: si deve ricavare da /seeds se presente.
      titoli: makeTitles([1, 2, 3, 4, 5 + idx], "movie", false),
    }));
    const manySeeds = Array.from({ length: 25 }, (_, idx) => ({
      tmdbId: 500 + idx,
      medium: "movie",
      chiave: `movie:${500 + idx}`,
      titolo: `Scoperto ${idx}`,
      tipo: "liked",
      peso: 3,
    }));

    const h = createHarness({
      rows: { righe: manyRows },
      seeds: {
        semi: [
          { tmdbId: 1, medium: "movie", chiave: "movie:1", titolo: "Titolo Dal Seme", tipo: "watched", peso: 2 },
          ...manySeeds,
        ],
      },
    });

    const data = await h.run();
    // 8 righe -> 28 coppie totali, troncate a 15.
    expect(data.sommario.coppieTitoliComuni).toBe(28);
    expect(data.coppieTitoliComuni).toHaveLength(15);
    expect(data.coppieTitoliComuni[0].esempi[0]).toEqual({
      chiave: "movie:1",
      titolo: "Titolo Dal Seme",
    });
    // 25 semi liked + 1 watched scoperti -> troncati a 20.
    expect(data.sommario.semiScoperti).toBe(26);
    expect(data.semiScoperti).toHaveLength(20);
    expect(data.troncato).toBe(true);
  });

  test("gestisce errori YACA senza lanciare eccezioni", async () => {
    const h = createHarness({
      rowsStatus: 503,
      rows: { error: { code: "motore_giu", message: "YACA offline" } },
    });
    const data = await h.run();
    expect(data.status).toBe("error");
    expect(data.code).toBe("motore_giu");
    expect(data.message).toBe("YACA offline");
  });
});
