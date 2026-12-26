import { describe, expect, test } from "bun:test";
import type { ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
import { calcolaMetricheQualitaCatalogo } from "../tools";
import { normalizzaIdCard } from "../yacaClient";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

const BASE_URL = "https://yaca.test";

interface RecordedCall {
  method: string;
  path: string;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return {
    userId: "user-1",
    instanceId: "inst-film-v8-02",
    chatInstanceId: "inst-film-v8-02",
    authorId: "user-1",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: () => {},
  };
}

function createHarness(options: {
  handler: (call: RecordedCall, index: number) => Response | Promise<Response>;
}) {
  const calls: RecordedCall[] = [];
  const yaca = createYacaClient({
    baseUrl: BASE_URL,
    getSecret: () => "tok-secret-never-leak",
    readRetryDelaysMs: [1, 1],
    readCacheTtlMs: 0,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const body =
        typeof init?.body === "string" && init.body.trim()
          ? JSON.parse(init.body)
          : undefined;
      const call: RecordedCall = {
        method: (init?.method ?? "GET").toUpperCase(),
        path: `${url.pathname}${url.search}`,
        body,
      };
      calls.push(call);
      return options.handler(call, calls.length - 1);
    }) as unknown as typeof fetch,
  });

  const tools = createTools(makeCtx(), { yaca });
  const byName = new Map(tools.map((t) => [t.name, t]));

  return {
    calls,
    async run(name: string, params: Record<string, unknown> = {}) {
      const tool = byName.get(name);
      if (!tool) throw new Error(`Tool non trovato: ${name}`);
      const res = await tool.execute(
        `tc-${name}`,
        params,
        undefined,
        undefined,
        undefined as never,
      );
      const textPart = res.content.find(
        (c): c is { type: "text"; text: string } => c.type === "text",
      );
      const text = textPart?.text ?? "{}";
      return { raw: res, text, data: JSON.parse(text) as Record<string, unknown> };
    },
  };
}

describe("normalizzaIdCard", () => {
  test("normalizza gli id doppi tmdb:tv/tmdb:movie/tmdb:series nella forma canonica", () => {
    expect(normalizzaIdCard("tmdb:tv:79788")).toBe("tv:79788");
    expect(normalizzaIdCard("tmdb:movie:603")).toBe("movie:603");
    expect(normalizzaIdCard("tmdb:series:1420")).toBe("tv:1420");
    expect(normalizzaIdCard("  TMDB:MOVIE:550  ")).toBe("movie:550");
    expect(normalizzaIdCard("tv:79788")).toBe("tv:79788");
    expect(normalizzaIdCard("movie:603")).toBe("movie:603");
    expect(normalizzaIdCard("tt0133093")).toBe("tt0133093");
    expect(normalizzaIdCard("")).toBe("");
    expect(normalizzaIdCard(null)).toBe("");
  });
});

describe("calcolaMetricheQualitaCatalogo", () => {
  test("calcola votoMedio, quotaSotto7, quotaAnime, esempi e sovrapposizione ignorando i voti mancanti o 0", () => {
    const cards = [
      { id: "tv:1", titolo: "A", anno: "2020", poster: null, type: "series" as const, voto: 8.5, anime: true },
      { id: "tv:2", titolo: "B", anno: "2021", poster: null, type: "series" as const, voto: 6.5, anime: false },
      { id: "tv:3", titolo: "C", anno: "2022", poster: null, type: "series" as const, voto: 0, anime: true },
      { id: "tv:4", titolo: "D", anno: "2023", poster: null, type: "series" as const, voto: 6.0, anime: false },
      { id: "tv:5", titolo: "E", anno: "2024", poster: null, type: "series" as const, anime: false },
      { id: "tv:6", titolo: "F", anno: "2025", poster: null, type: "series" as const, voto: 9.0, anime: true },
    ];
    const liveIds = new Set(["tv:2", "tv:99"]);

    const metrics = calcolaMetricheQualitaCatalogo(cards, 4, liveIds);
    // Campione = primi 4: voti validi [8.5, 6.5, 6.0] -> media 7.0, sotto 7 = 2/3 = 0.67
    expect(metrics.votoMedio).toBe(7);
    expect(metrics.quotaSotto7).toBe(0.67);
    // Anime nei primi 4: A e C -> 2/4 = 0.5
    expect(metrics.quotaAnime).toBe(0.5);
    expect(metrics.sovrapposizioneConRighe).toBe(1);
    expect(metrics.esempi).toEqual([
      { titolo: "A", anno: "2020", voto: 8.5 },
      { titolo: "B", anno: "2021", voto: 6.5 },
      { titolo: "C", anno: "2022", voto: null },
      { titolo: "D", anno: "2023", voto: 6.0 },
    ]);
  });
});

describe("anteprima — deduzione type, batch ids e normalizzazione card id", () => {
  test("deduce type da /api/profilo/cataloghi per watchlist/preset/creazione e normalizza gli id card", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path.startsWith("/api/profilo/cataloghi")) {
          return jsonResponse({
            profiloId: "p1",
            tipo: "generale",
            gruppi: {
              watchlist: [
                { id: "wl_serie", nome: "Watchlist Serie", tipo: "serie", media: "series", fonte: "watchlist", attivo: false },
              ],
              creazioni: [
                { id: "creazione_42", nome: "Classici Sci-Fi", tipo: "film", media: "movie", fonte: "creazione", attivo: true },
              ],
              tutti: [
                { id: "preset_thriller", nome: "Thriller", tipo: "film", media: "movie", fonte: "preset", attivo: false },
              ],
            },
          });
        }
        if (call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: [] });
        }
        if (call.path === "/api/configurazione/anteprima") {
          const body = call.body as { id?: string; type?: string };
          if (body.id === "wl_serie" && body.type === "series") {
            return jsonResponse({
              name: "Watchlist Serie",
              type: "series",
              total: 1,
              cards: [
                { id: "tmdb:tv:79788", titolo: "Severance", anno: "2022", voto: 8.7, type: "series" },
              ],
            });
          }
          if (body.id === "creazione_42" && body.type === "movie") {
            return jsonResponse({
              name: "Classici Sci-Fi",
              type: "movie",
              total: 1,
              cards: [
                { id: "tmdb:movie:603", titolo: "Matrix", anno: "1999", voto: 8.2, type: "movie" },
              ],
            });
          }
          return jsonResponse({ error: { code: "type_incoerente", message: "Tipo incoerente" } }, 400);
        }
        return jsonResponse({}, 404);
      },
    });

    const wl = await h.run("anteprima", { id: "wl_serie" });
    expect(wl.data.status).toBeUndefined();
    expect(wl.data.type).toBe("series");
    expect((wl.data.cards as Array<{ id: string }>)[0]?.id).toBe("tv:79788");

    const cr = await h.run("anteprima", { id: "creazione_42" });
    expect(cr.data.status).toBeUndefined();
    expect(cr.data.type).toBe("movie");
    expect((cr.data.cards as Array<{ id: string }>)[0]?.id).toBe("movie:603");

    // Se l'utente passa un type sbagliato, errore esplicito con suggerimento del type atteso
    const bad = await h.run("anteprima", { id: "wl_serie", type: "movie" });
    expect(bad.data.status).toBe("error");
    expect(bad.data.code).toBe("type_incoerente");
    expect(String(bad.data.hint)).toContain("series");
  });

  test("id non deducibile che ritorna 0 card suggerisce movie/series nell'errore", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path.startsWith("/api/profilo/cataloghi")) {
          return jsonResponse({ profiloId: "p1", tipo: "generale", gruppi: {} });
        }
        if (call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: [] });
        }
        if (call.path === "/api/configurazione/anteprima") {
          return jsonResponse({ cards: [], total: 0 });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("anteprima", { id: "cat_sconosciuto_1" });
    expect(res.data.status).toBe("error");
    expect(res.data.code).toBe("non_trovato");
    expect(String(res.data.hint)).toMatch(/movie.*series/i);
  });

  test("batch ids rispetta il limite, ritenta su 503 transitorio e isola gli errori", async () => {
    let transientHits = 0;
    const h = createHarness({
      handler: (call) => {
        if (call.path.startsWith("/api/profilo/cataloghi")) {
          return jsonResponse({
            profiloId: "p1",
            tipo: "generale",
            gruppi: {
              suggerimenti: [
                { id: "cat_ok", nome: "Ok", tipo: "film", media: "movie", fonte: "grafo", attivo: false },
                { id: "cat_retry", nome: "Retry", tipo: "serie", media: "series", fonte: "grafo", attivo: false },
                { id: "cat_fail", nome: "Fail", tipo: "film", media: "movie", fonte: "grafo", attivo: false },
              ],
            },
          });
        }
        if (call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: [] });
        }
        if (call.path === "/api/configurazione/anteprima") {
          const body = call.body as { id?: string; type?: string };
          if (body.id === "cat_ok") {
            return jsonResponse({
              name: "Ok",
              type: "movie",
              total: 1,
              cards: [{ id: "tmdb:movie:10", titolo: "Film Ok", anno: "2020", voto: 8.1, type: "movie" }],
            });
          }
          if (body.id === "cat_retry") {
            transientHits++;
            if (transientHits === 1) {
              return jsonResponse({ error: { code: "temporaneo", message: "Busy" } }, 503);
            }
            return jsonResponse({
              name: "Retry",
              type: "series",
              total: 1,
              cards: [{ id: "tmdb:tv:20", titolo: "Serie Retry", anno: "2023", voto: 7.9, type: "series" }],
            });
          }
          return jsonResponse({ error: { code: "non_trovato", message: "Catalogo assente" } }, 404);
        }
        return jsonResponse({}, 404);
      },
    });

    const mixed = await h.run("anteprima", { id: "cat_ok", ids: ["cat_ok"] });
    expect(mixed.data.status).toBe("error");
    expect(mixed.data.code).toBe("richiesta_non_valida");

    const batch = await h.run("anteprima", { ids: ["cat_ok", "cat_retry", "cat_fail", "cat_ok"] });
    expect(batch.data.totale).toBe(3);
    expect(batch.data.ok).toBe(2);
    expect(batch.data.errori).toBe(1);
    expect(transientHits).toBe(2);
    expect(typeof batch.data.tentativi).toBe("number");

    const risultati = batch.data.risultati as Array<Record<string, unknown>>;
    expect(risultati[0]?.id).toBe("cat_ok");
    expect(((risultati[0]?.cards as Array<{ id: string }>)[0]?.id)).toBe("movie:10");
    expect(risultati[1]?.id).toBe("cat_retry");
    expect(typeof risultati[1]?.tentativi).toBe("number");
    expect(((risultati[1]?.cards as Array<{ id: string }>)[0]?.id)).toBe("tv:20");
    expect(risultati[2]?.status).toBe("error");
    expect(risultati[2]?.id).toBe("cat_fail");
  });
});

describe("valuta_cataloghi", () => {
  test("valuta i gruppi di default (escludendo tutti) con metriche qualità, esempi e sovrapposizione", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path.startsWith("/api/profilo/cataloghi")) {
          return jsonResponse({
            profiloId: "p1",
            tipo: "generale",
            gruppi: {
              suggerimenti: [
                { id: "sug_1", nome: "Scelti Anime Mix", tipo: "serie", media: "series", fonte: "grafo", attivo: false },
              ],
              creazioni: [
                { id: "crea_err", nome: "Creazione Rotta", tipo: "film", media: "movie", fonte: "creazione", attivo: false },
              ],
              tutti: [
                { id: "preset_ignorato", nome: "Preset Tutti", tipo: "film", media: "movie", fonte: "preset", attivo: false },
              ],
            },
          });
        }
        if (call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({
            righe: [
              {
                rowId: "r_attiva",
                stato: "accesa",
                medium: "series",
                card: [{ id: "tmdb:tv:102" }],
              },
            ],
          });
        }
        if (call.path === "/api/configurazione/anteprima") {
          const body = call.body as { id?: string; type?: string };
          if (body.id === "sug_1") {
            expect(body.type).toBe("series");
            return jsonResponse({
              name: "Scelti Anime Mix",
              type: "series",
              total: 12,
              cards: [
                { id: "tmdb:tv:101", titolo: "Uno", anno: "2021", voto: 8.0, anime: true, poster: "https://img.test/1.jpg" },
                { id: "tmdb:tv:102", titolo: "Due", anno: "2022", voto: 6.0, anime: false, poster: "https://img.test/2.jpg" },
                { id: "tmdb:tv:103", titolo: "Tre", anno: "2023", voto: 7.0, anime: true, poster: "https://img.test/3.jpg" },
                { id: "tmdb:tv:104", titolo: "Quattro", anno: "2024", voto: 0, anime: false, poster: "https://img.test/4.jpg" },
              ],
            });
          }
          return jsonResponse({ error: { code: "vuoto", message: "Nessun titolo" } }, 404);
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("valuta_cataloghi", { campione: 10 });
    expect(res.data.totale).toBe(2);
    expect(res.data.ok).toBe(1);
    expect(res.data.errori).toBe(1);
    expect(res.text).not.toContain("tok-secret-never-leak");
    expect(res.text).not.toContain("https://img.test/");

    const cataloghi = res.data.cataloghi as Array<Record<string, unknown>>;
    expect(cataloghi[0]).toEqual({
      id: "sug_1",
      nome: "Scelti Anime Mix",
      totale: 12,
      votoMedio: 7,
      quotaSotto7: 0.33,
      quotaAnime: 0.5,
      esempi: [
        { titolo: "Uno", anno: "2021", voto: 8 },
        { titolo: "Due", anno: "2022", voto: 6 },
        { titolo: "Tre", anno: "2023", voto: 7 },
        { titolo: "Quattro", anno: "2024", voto: null },
      ],
      sovrapposizioneConRighe: 1,
    });
    expect(cataloghi[1]?.id).toBe("crea_err");
    expect(String(cataloghi[1]?.errore)).toContain("vuoto");
  });

  test("skill prescrivono valuta_cataloghi/anteprima prima di attivare e qualità Esplora nell'audit", async () => {
    const { cataloghiSkillFiles, curatelaSkillFiles } = await import("../skills");
    const cataloghi = cataloghiSkillFiles()["SKILL.md"]!;
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(cataloghi).toContain("valuta_cataloghi");
    expect(cataloghi).toMatch(/prima di attivare un catalogo Esplora/i);
    expect(curatela).toMatch(/qualità Esplora/i);
    expect(YACA_SYSTEM_PROMPT).toContain("cataloghi");
  });
});
