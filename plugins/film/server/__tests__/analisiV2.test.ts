/**
 * Ticket v4/05 — `analizza_home` v2: vincoli passati dall'agente, totali annidati e
 * dettagli/generi dei semi per l'audit.
 *
 * Tutti i test sono offline con `fetch` finta: verificano filtro `no anime` ed
 * `escludiSemi` (`esclusiDaVincolo` al posto di `semiScoperti`), totali accanto a
 * troncamento, `dettagliSemi` con cache condivisa/concorrenza limitata/limite 60, e
 * nessuna chiamata meta quando il flag è assente.
 */
import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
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

function makeTitles(ids: number[], medium: "movie" | "series" = "movie") {
  return ids.map((tmdbId) => ({
    key: `${medium === "series" ? "tv" : "movie"}:${tmdbId}`,
    tmdbId,
    medium,
    titolo: `Titolo ${tmdbId}`,
  }));
}

function createHarness(options: {
  rows?: unknown;
  seeds?: unknown;
  meta?: Record<string, { name: string; releaseInfo?: string; genres?: string[]; _isAnime?: boolean; original_language?: string }>;
  metaDelayMs?: number;
}) {
  const calls: RecordedCall[] = [];
  let inFlightMeta = 0;
  let maxInFlightMeta = 0;

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(typeof input === "string" ? input : input.toString());
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
    };
    calls.push(call);

    if (parsed.pathname === "/api/agent/v1/rows") {
      return jsonResponse(
        options.rows ?? { versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" }, righe: [] },
      );
    }
    if (parsed.pathname === "/api/agent/v1/seeds") {
      return jsonResponse(
        options.seeds ?? { versioni: { artefatto: "a1", ricetta: "r1" }, semi: [] },
      );
    }
    if (parsed.pathname === "/api/profilo") {
      return jsonResponse({
        hostUrl: "https://yaca.test",
        userId: "u_test",
        addonUuid: "addon_1",
      });
    }
    const metaMatch = parsed.pathname.match(/^\/[^/]+\/meta\/(movie|series)\/tmdb:(movie|series):(\d+)\.json$/);
    if (metaMatch) {
      const medium = metaMatch[1]!;
      const tmdbId = metaMatch[3]!;
      const key = `${medium === "series" ? "tv" : "movie"}:${tmdbId}`;
      inFlightMeta++;
      maxInFlightMeta = Math.max(maxInFlightMeta, inFlightMeta);
      try {
        if (options.metaDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, options.metaDelayMs));
        }
        const entry = options.meta?.[key];
        if (!entry) return jsonResponse({ error: { code: "non_trovato", message: "Assente" } }, 404);
        return jsonResponse({
          meta: {
            id: `tmdb:${medium}:${tmdbId}`,
            type: medium,
            name: entry.name,
            releaseInfo: entry.releaseInfo ?? null,
            genres: entry.genres ?? [],
            ...(entry._isAnime !== undefined ? { _isAnime: entry._isAnime } : {}),
            ...(entry.original_language !== undefined ? { original_language: entry.original_language } : {}),
          },
        });
      } finally {
        inFlightMeta--;
      }
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-analisi-v2",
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
    metaCalls: () => calls.filter((c) => c.path.includes("/meta/")),
    getMaxInFlightMeta: () => maxInFlightMeta,
    runAnalizza: (params: Record<string, unknown> = {}) => run("analizza_home", params),
    runDettaglio: (params: Record<string, unknown>) => run("dettaglio_titolo", params),
  };
}

describe("plugin film — analizza_home v2 (ticket v4/05)", () => {
  test("skill curatela istruisce l'audit con dettagliSemi e vincoli letti da gusti.md", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("dettagliSemi");
    expect(curatela).toContain("vincoli");
    expect(curatela).toContain("escludiSemi");
    expect(curatela).toContain("esclusiDaVincolo");
    expect(curatela).toMatch(/gusti\.md/);
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");
  });

  test("vincoli ['no anime'] ed escludiSemi spostano i semi esclusi in esclusiDaVincolo", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_main",
            nome: "Sci-fi",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603],
            semiChiavi: ["movie:603"],
            titoli: [
              ...makeTitles([1, 2, 3, 4, 5], "movie"),
              { key: "tv:9999", tmdbId: 9999, medium: "series", titolo: "Anime in riga", anime: true },
            ],
          },
        ],
      },
      seeds: {
        semi: [
          // Anime riconosciuto dal campo `anime: true` di YACA
          { tmdbId: 1001, medium: "series", chiave: "tv:1001", titolo: "Cowboy Bebop", tipo: "loved", peso: 4, anime: true },
          // Anime riconosciuto dal dettaglio (generi contiene "Anime")
          { tmdbId: 1002, medium: "series", chiave: "tv:1002", titolo: "Monster", tipo: "loved", peso: 4 },
          // Animazione occidentale: NON deve essere esclusa come anime
          { tmdbId: 1003, medium: "movie", chiave: "movie:1003", titolo: "Toy Story", tipo: "loved", peso: 4 },
          // Escluso esplicitamente con escludiSemi (solo tv:1420, non movie:1420)
          { tmdbId: 1420, medium: "series", chiave: "tv:1420", titolo: "New Girl", tipo: "loved", peso: 4 },
          { tmdbId: 1420, medium: "movie", chiave: "movie:1420", titolo: "Breakfast on Pluto", tipo: "liked", peso: 3 },
          // Anime già presente in riga titoli con `anime: true`
          { tmdbId: 9999, medium: "series", chiave: "tv:9999", titolo: "Anime in riga", tipo: "loved", peso: 4 },
        ],
      },
      meta: {
        "tv:1002": { name: "Monster", releaseInfo: "2004", genres: ["Anime", "Thriller"] },
        "movie:1003": { name: "Toy Story", releaseInfo: "1995", genres: ["Animation", "Comedy"] },
        "movie:1420": { name: "Breakfast on Pluto", releaseInfo: "2005", genres: ["Drama"] },
      },
    });

    const data = await h.runAnalizza({
      vincoli: ["no anime"],
      escludiSemi: ["tv:1420"],
    });

    // Solo i non-esclusi restano in semiScoperti
    expect(data.sommario.semiScoperti).toBe(2);
    expect(data.sommario.esclusiDaVincolo).toBe(4);
    expect((data.semiScoperti as Array<{ chiave: string }>).map((s) => s.chiave)).toEqual([
      "movie:1003",
      "movie:1420",
    ]);

    const excluded = data.esclusiDaVincolo as Array<{ chiave: string; motivo: string }>;
    expect(excluded.map((e) => ({ chiave: e.chiave, motivo: e.motivo }))).toEqual([
      { chiave: "tv:1001", motivo: "vincolo: no anime" },
      { chiave: "tv:1002", motivo: "vincolo: no anime" },
      { chiave: "tv:1420", motivo: "escludiSemi" },
      { chiave: "tv:9999", motivo: "vincolo: no anime" },
    ]);

    // tv:1001 e tv:9999 hanno anime:true nei metadati locali: nessuna fetch meta per loro!
    const metaPaths = h.metaCalls().map((c) => c.path);
    expect(metaPaths.some((p) => p.includes("1001"))).toBe(false);
    expect(metaPaths.some((p) => p.includes("9999"))).toBe(false);
    expect(metaPaths.some((p) => p.includes("1002"))).toBe(true);
    expect(data.dettagliSemi).toBeUndefined();
  });

  test("totali annidati accanto ai flag di troncamento per esempi e semi condivisi", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_a",
            nome: "A",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [1, 2, 3, 4, 5, 6, 7],
            semiChiavi: ["movie:1", "movie:2", "movie:3", "movie:4", "movie:5", "movie:6", "movie:7"],
            titoli: makeTitles([10, 11, 12, 13, 14, 15], "movie"),
          },
          {
            rowId: "r_b",
            nome: "B",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [1, 2, 3, 4, 5, 6, 7],
            semiChiavi: ["movie:1", "movie:2", "movie:3", "movie:4", "movie:5", "movie:6", "movie:7"],
            titoli: makeTitles([10, 11, 12, 13, 14, 15], "movie"),
          },
        ],
      },
      seeds: { semi: [] },
    });

    const data = await h.runAnalizza();
    expect(data.totali).toEqual({
      righe: 2,
      righeVuote: 0,
      coppieSemiAgente: 1,
      coppieTitoliComuni: 1,
      semiScoperti: 0,
      esclusiDaVincolo: 0,
      violazioniVincolo: 0,
    });
    expect(data.coppieTitoliComuni[0]).toMatchObject({
      titoliComuni: 6,
      esempiTroncati: true,
      esempiTotale: 6,
    });
    expect(data.coppieTitoliComuni[0].esempi).toHaveLength(3);
    expect(data.coppieSemiAgente[0]).toMatchObject({
      semiComuni: 7,
      esempiSemiTroncati: true,
      esempiSemiTotale: 7,
    });
    expect(data.coppieSemiAgente[0].esempiSemi).toHaveLength(5);
  });

  test("nessuna chiamata dettaglio senza dettagliSemi (e nessun campo dettagliSemi)", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_scifi",
            nome: "Sci-fi",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 157336],
            semiChiavi: ["movie:603", "movie:157336"],
            titoli: makeTitles([1, 2, 3, 4, 5]),
          },
        ],
      },
      seeds: { semi: [] },
      meta: {
        "movie:603": { name: "Matrix", releaseInfo: "1999", genres: ["Sci-Fi"] },
        "movie:157336": { name: "Interstellar", releaseInfo: "2014", genres: ["Sci-Fi"] },
      },
    });

    const data = await h.runAnalizza();
    expect(h.metaCalls()).toHaveLength(0);
    expect(data.dettagliSemi).toBeUndefined();
  });

  test("dettagliSemi: true usa metadati di /rows e cache condivisa col dettaglio_titolo", async () => {
    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_1",
            nome: "Sci-fi",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603, 157336, 27205],
            semiChiavi: ["movie:603", "movie:157336", "movie:27205"],
            titoli: makeTitles([1, 2, 3, 4, 5]),
            // 27205 ha già generi e titolo esposti da YACA in /rows
            semiDettagli: [
              { chiave: "movie:27205", tmdbId: 27205, medium: "movie", titolo: "Inception", anno: "2010", generi: ["Sci-Fi", "Action"] },
            ],
          },
          {
            rowId: "r_2",
            nome: "Preferiti",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603],
            semiChiavi: ["movie:603"],
            titoli: makeTitles([6, 7, 8, 9, 10]),
          },
        ],
      },
      seeds: { semi: [] },
      meta: {
        "movie:603": { name: "Matrix", releaseInfo: "1999", genres: ["Action", "Sci-Fi"] },
        "movie:157336": { name: "Interstellar", releaseInfo: "2014", genres: ["Sci-Fi", "Drama"] },
      },
    });

    // Riscalda la cache tramite `dettaglio_titolo` per movie:603
    await h.runDettaglio({ tmdbId: 603, medium: "movie" });
    expect(h.metaCalls()).toHaveLength(1);

    const data = await h.runAnalizza({ dettagliSemi: true });
    // movie:603 dalla cache, movie:27205 da /rows, solo movie:157336 fetchato!
    expect(h.metaCalls()).toHaveLength(2);
    expect(h.metaCalls()[1]!.path).toContain("157336");

    expect(data.dettagliSemi).toEqual({
      totale: 3,
      troncato: false,
      righe: [
        {
          rowId: "r_1",
          nome: "Sci-fi",
          origine: "agente",
          medium: "movie",
          totaleSemi: 3,
          semiTroncati: false,
          semi: [
            { chiave: "movie:603", titolo: "Matrix", anno: "1999", generi: ["Action", "Sci-Fi"], medium: "movie" },
            { chiave: "movie:157336", titolo: "Interstellar", anno: "2014", generi: ["Sci-Fi", "Drama"], medium: "movie" },
            { chiave: "movie:27205", titolo: "Inception", anno: "2010", generi: ["Sci-Fi", "Action"], medium: "movie" },
          ],
        },
        {
          rowId: "r_2",
          nome: "Preferiti",
          origine: "agente",
          medium: "movie",
          totaleSemi: 1,
          semiTroncati: false,
          semi: [
            { chiave: "movie:603", titolo: "Matrix", anno: "1999", generi: ["Action", "Sci-Fi"], medium: "movie" },
          ],
        },
      ],
    });
  });

  test("dettagliSemi: true rispetta il limite di 60 semi unici e la concorrenza limitata", async () => {
    const ids = Array.from({ length: 65 }, (_, i) => 100 + i);
    const meta: Record<string, { name: string; releaseInfo: string; genres: string[] }> = {};
    for (const id of ids) {
      meta[`movie:${id}`] = { name: `Film ${id}`, releaseInfo: "2020", genres: ["Drama"] };
    }

    const h = createHarness({
      rows: {
        righe: [
          {
            rowId: "r_1",
            nome: "Uno",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: ids.slice(0, 35),
            semiChiavi: ids.slice(0, 35).map((id) => `movie:${id}`),
            titoli: makeTitles([1, 2, 3, 4, 5]),
          },
          {
            rowId: "r_2",
            nome: "Due",
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: ids.slice(35),
            semiChiavi: ids.slice(35).map((id) => `movie:${id}`),
            titoli: makeTitles([6, 7, 8, 9, 10]),
          },
        ],
      },
      seeds: { semi: [] },
      meta,
      metaDelayMs: 5,
    });

    const data = await h.runAnalizza({ dettagliSemi: true });
    expect(h.metaCalls()).toHaveLength(60);
    expect(h.getMaxInFlightMeta()).toBeLessThanOrEqual(4);
    expect(h.getMaxInFlightMeta()).toBeGreaterThan(1);
    expect(data.troncato).toBe(true);
    expect(data.dettagliSemi.totale).toBe(65);
    expect(data.dettagliSemi.troncato).toBe(true);
    expect(data.dettagliSemi.righe[0].semi).toHaveLength(35);
    expect(data.dettagliSemi.righe[0].semiTroncati).toBe(false);
    expect(data.dettagliSemi.righe[1].totaleSemi).toBe(30);
    expect(data.dettagliSemi.righe[1].semi).toHaveLength(25);
    expect(data.dettagliSemi.righe[1].semiTroncati).toBe(true);
  });

  test("vincolo no anime riconosce _isAnime e original_language='ja' + Animation dal dettaglio", async () => {
    const h = createHarness({
      rows: { righe: [] },
      seeds: {
        semi: [
          { tmdbId: 1429, medium: "series", chiave: "tv:1429", titolo: "L'attacco dei giganti", tipo: "loved", peso: 4 },
          { tmdbId: 129, medium: "movie", chiave: "movie:129", titolo: "La città incantata", tipo: "loved", peso: 4 },
          { tmdbId: 603, medium: "movie", chiave: "movie:603", titolo: "Matrix", tipo: "loved", peso: 4 },
        ],
      },
      meta: {
        "tv:1429": {
          name: "L'attacco dei giganti",
          releaseInfo: "2013",
          genres: ["Animation", "Sci-Fi & Fantasy"],
          _isAnime: true,
        },
        "movie:129": {
          name: "La città incantata",
          releaseInfo: "2001",
          genres: ["Animation", "Family", "Fantasy"],
          original_language: "ja",
        },
        "movie:603": {
          name: "Matrix",
          releaseInfo: "1999",
          genres: ["Action", "Science Fiction"],
          original_language: "en",
        },
      },
    });

    const data = await h.runAnalizza({ vincoli: ["no anime"] });
    expect(data.esclusiDaVincolo.map((e: any) => e.chiave).sort()).toEqual([
      "movie:129",
      "tv:1429",
    ]);
    expect(data.semiScoperti.map((s: any) => s.chiave)).toEqual(["movie:603"]);
  });
});
