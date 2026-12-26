import { describe, expect, test } from "bun:test";
import type { ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
import { isWriteInvalidatingRequest } from "../readCache";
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
    instanceId: "inst-film-v8-03",
    chatInstanceId: "inst-film-v8-03",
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

  const tools = createTools(makeCtx(), {
    yaca,
    compileRetryDelaysMs: [0, 0],
  });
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

describe("YACA v8 §4.18 — cataloghi fissi, orfani, descrizione e attivi coerenti", () => {
  test("cataloghi espone attivi, fissi, orfani e descrizione sui preset", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path.startsWith("/api/profilo/cataloghi")) {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            configVersion: "cfg-v8-1",
            attivi: ["preset_big_sagas", "wl_movie"],
            fissi: [
              { id: "yaca_search_standard", type: "movie", nome: "Ricerca film" },
              { id: "yaca_search_standard", type: "series", nome: "Ricerca serie" },
            ],
            orfani: [{ id: "yaca_old_row_1", motivo: "non-servibile" }],
            gruppi: {
              watchlist: [
                {
                  id: "wl_movie",
                  nome: "Watchlist Film",
                  tipo: "film",
                  media: "movie",
                  fonte: "watchlist",
                  attivo: true,
                  ordine: 1,
                },
              ],
              tutti: [
                {
                  id: "preset_big_sagas",
                  nome: "Le grandi saghe",
                  descrizione: "Franchise d'avventura senza Marvel/DC, voto >= 6.8.",
                  tipo: "film",
                  media: "movie",
                  fonte: "preset",
                  attivo: true,
                  ordine: 0,
                },
              ],
            },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("cataloghi");
    expect(res.data.attivi).toEqual(["preset_big_sagas", "wl_movie"]);
    expect(res.data.fissi).toEqual([
      { id: "yaca_search_standard", type: "movie", nome: "Ricerca film" },
      { id: "yaca_search_standard", type: "series", nome: "Ricerca serie" },
    ]);
    expect(res.data.orfani).toEqual([
      { id: "yaca_old_row_1", motivo: "non-servibile" },
    ]);
    const tutti = (res.data.gruppi as Record<string, Array<Record<string, unknown>>>).tutti;
    expect(tutti?.[0]?.descrizione).toBe(
      "Franchise d'avventura senza Marvel/DC, voto >= 6.8.",
    );

    // Anche il filtro testuale q intercetta la descrizione del preset
    const filtered = await h.run("cataloghi", { q: "franchise" });
    const filteredTutti = (filtered.data.gruppi as Record<string, Array<Record<string, unknown>>>).tutti;
    expect(filteredTutti).toHaveLength(1);
    expect(filteredTutti?.[0]?.id).toBe("preset_big_sagas");
  });

  test("attiva_catalogo e ordina_cataloghi usano la lista attivi restituita da YACA", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path.startsWith("/api/profilo/cataloghi")) {
          // attivi contiene anche un id non presente nei gruppi: ordina_cataloghi deve fidarsi di attivi
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            configVersion: "cfg-1",
            attivi: ["cat_a", "cat_b", "cat_extra"],
            gruppi: {
              tutti: [
                { id: "cat_a", nome: "A", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 0 },
              ],
            },
          });
        }
        if (call.method === "POST" && call.path === "/api/profilo/cataloghi/attiva") {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            id: "cat_c",
            attivo: true,
            attivi: ["cat_a", "cat_b", "cat_extra", "cat_c"],
            configVersion: "cfg-2",
            manifestChanged: true,
          });
        }
        if (call.method === "POST" && call.path === "/api/profilo/cataloghi/ordine") {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            attivi: (call.body as { ids: string[] }).ids,
            configVersion: "cfg-3",
            manifestChanged: true,
          });
        }
        if (call.method === "POST" && call.path.startsWith("/api/agent/v1/compile")) {
          return jsonResponse({ durataMs: 250, righe: [] });
        }
        return jsonResponse({}, 404);
      },
    });

    const toggle = await h.run("attiva_catalogo", { id: "cat_c", attivo: true, compila: false });
    expect((toggle.data.catalogo as Record<string, unknown>).attivi).toEqual([
      "cat_a",
      "cat_b",
      "cat_extra",
      "cat_c",
    ]);

    const order = await h.run("ordina_cataloghi", { ids: ["cat_b"], compila: false });
    const orderCall = h.calls.find((c) => c.path === "/api/profilo/cataloghi/ordine");
    expect(orderCall?.body).toEqual({ ids: ["cat_b", "cat_a", "cat_extra"] });
    expect((order.data.catalogo as Record<string, unknown>).attivi).toEqual([
      "cat_b",
      "cat_a",
      "cat_extra",
    ]);
  });
});

describe("YACA v8 §4.18 — storico_cataloghi, manifest_stremio, aggiorna_manifest_stremio", () => {
  test("storico_cataloghi chiama GET /api/agent/v1/cataloghi/storico?limit= e compatta la risposta", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path.startsWith("/api/agent/v1/cataloghi/storico")) {
          return jsonResponse({
            storico: [
              {
                il: "2026-12-25T20:00:00.000Z",
                configVersion: "cfg-4",
                origine: "compilazione",
                profilo: "p_gen",
                extraSegreto: "non-esporre",
                cambi: [{ id: "preset_big_sagas", da: false, a: true }],
              },
            ],
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("storico_cataloghi", { limit: 5 });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/cataloghi/storico?limit=5");
    expect(res.data.totale).toBe(1);
    expect(res.data.storico).toEqual([
      {
        il: "2026-12-25T20:00:00.000Z",
        configVersion: "cfg-4",
        origine: "compilazione",
        profilo: "p_gen",
        cambi: [{ id: "preset_big_sagas", da: false, a: true }],
      },
    ]);
    expect(res.text).not.toContain("non-esporre");
  });

  test("manifest_stremio legge lo stato senza esporre URL con token", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path === "/api/agent/v1/stremio/manifest") {
          return jsonResponse({
            configVersion: "cfg-9",
            versione: "1.4.0",
            cataloghi: [
              { id: "yaca_search_standard", type: "movie", nome: "Ricerca film" },
              { id: "preset_big_sagas", type: "movie", nome: "Le grandi saghe" },
            ],
            totale: 2,
            ultimaCompilazione: "2026-12-25T21:00:00.000Z",
            addonUrlHost: "https://yaca.example.com/stremio/SUPER_SECRET_TOKEN/manifest.json",
            ultimoFetchClient: {
              il: "2026-12-25T21:05:00.000Z",
              userAgent: "Stremio/4.4",
            },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("manifest_stremio");
    expect(res.data).toEqual({
      configVersion: "cfg-9",
      versione: "1.4.0",
      cataloghi: [
        { id: "yaca_search_standard", type: "movie", nome: "Ricerca film" },
        { id: "preset_big_sagas", type: "movie", nome: "Le grandi saghe" },
      ],
      totale: 2,
      ultimaCompilazione: "2026-12-25T21:00:00.000Z",
      addonUrlHost: "yaca.example.com",
      ultimoFetchClient: {
        il: "2026-12-25T21:05:00.000Z",
        userAgent: "Stremio/4.4",
      },
    });
    expect(res.text).not.toContain("SUPER_SECRET_TOKEN");
    expect(res.text).not.toContain("manifest.json");
  });

  test("aggiorna_manifest_stremio esegue POST refresh diretto e riporta prima/dopo/riscritto", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "POST" && call.path === "/api/agent/v1/stremio/manifest/refresh") {
          return jsonResponse({
            configVersionPrima: "cfg-9",
            configVersionDopo: "cfg-10",
            riscritto: true,
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("aggiorna_manifest_stremio");
    expect(h.calls[0]?.method).toBe("POST");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/stremio/manifest/refresh");
    expect(res.data).toEqual({
      configVersionPrima: "cfg-9",
      configVersionDopo: "cfg-10",
      riscritto: true,
    });
  });
});

describe("YACA v8 §4.18 — valuta_cataloghi nativo + fallback", () => {
  test("usa POST /api/profilo/cataloghi/valuta nativo fino a 30 id senza chiamare anteprima", async () => {
    const ids30 = Array.from({ length: 30 }, (_, i) => `preset_${i + 1}`);
    const h = createHarness({
      handler: (call) => {
        if (call.path.startsWith("/api/profilo/cataloghi") && call.method === "GET") {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            gruppi: {
              tutti: [
                { id: "preset_1", nome: "Le grandi saghe", tipo: "film", media: "movie", fonte: "preset", attivo: false },
              ],
            },
          });
        }
        if (call.method === "POST" && call.path === "/api/profilo/cataloghi/valuta") {
          const body = call.body as { ids: string[]; profileId?: string };
          expect(body.ids).toHaveLength(30);
          expect(body.profileId).toBe("p_gen");
          return jsonResponse({
            profiloId: "p_gen",
            valutazioni: [
              {
                id: "preset_1",
                totale: 42,
                votoMedio: 7.8,
                quotaSotto7: 0.1,
                quotaAnime: 0,
                esempi: [{ titolo: "Dune", anno: "2021", voto: 8.0 }],
              },
              {
                id: "preset_2",
                errore: "catalogo_sconosciuto",
              },
              {
                id: "preset_3",
                totale: 20,
                votoMedio: 7.9,
                quotaSotto7: 0,
                quotaAnime: 0,
                // Formato reale YACA v8: array di stringhe (titoli)
                esempi: ["Oppenheimer", "  Il robot selvaggio  ", ""],
              },
            ],
          });
        }
        throw new Error(`Chiamata inattesa: ${call.method} ${call.path}`);
      },
    });

    const res = await h.run("valuta_cataloghi", { ids: ids30, profileId: "p_gen" });
    expect(res.data.profiloId).toBe("p_gen");
    expect(res.data.totale).toBe(3);
    expect(res.data.ok).toBe(2);
    expect(res.data.errori).toBe(1);
    expect(res.data.tentativi).toBe(1);
    const cataloghi = res.data.cataloghi as Array<Record<string, unknown>>;
    expect(cataloghi[0]).toEqual({
      id: "preset_1",
      nome: "Le grandi saghe",
      totale: 42,
      votoMedio: 7.8,
      quotaSotto7: 0.1,
      quotaAnime: 0,
      esempi: [{ titolo: "Dune", anno: "2021", voto: 8 }],
    });
    expect(cataloghi[1]).toEqual({
      id: "preset_2",
      nome: "preset_2",
      votoMedio: null,
      quotaSotto7: null,
      quotaAnime: null,
      esempi: [],
      errore: "catalogo_sconosciuto",
    });
    expect(cataloghi[2]).toEqual({
      id: "preset_3",
      nome: "preset_3",
      totale: 20,
      votoMedio: 7.9,
      quotaSotto7: 0,
      quotaAnime: 0,
      esempi: [
        { titolo: "Oppenheimer", anno: "", voto: null },
        { titolo: "Il robot selvaggio", anno: "", voto: null },
      ],
    });
    expect(h.calls.some((c) => c.path === "/api/configurazione/anteprima")).toBe(false);
    expect(isWriteInvalidatingRequest("POST", "/api/profilo/cataloghi/valuta")).toBe(false);
  });

  test("skill cataloghi documenta diagnostica manifest, storico e conteggio fissi", async () => {
    const { cataloghiSkillFiles } = await import("../skills");
    const cataloghi = cataloghiSkillFiles()["SKILL.md"]!;
    expect(cataloghi).toContain("storico_cataloghi");
    expect(cataloghi).toContain("manifest_stremio");
    expect(cataloghi).toContain("aggiorna_manifest_stremio");
    expect(cataloghi).toMatch(/non vedo i cataloghi/i);
    expect(cataloghi).toMatch(/fissi/i);
    expect(YACA_SYSTEM_PROMPT).toContain("cataloghi");
  });
});
