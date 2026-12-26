import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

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

function createHarness(handler: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(typeof input === "string" ? input : input.toString());
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 200,
    fetchImpl,
    getSecret: () => "tok-lettura",
  });
  const tools = createTools(makeCtx(), { yaca });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return JSON.parse(text) as Record<string, unknown>;
  };

  return { byName, calls, run };
}

function makeCards(count: number, type: "movie" | "series") {
  return Array.from({ length: count }, (_, i) => ({
    id: `${type}:${1000 + i}`,
    titolo: `${type === "series" ? "Serie" : "Film"} ${i + 1}`,
    anno: "2020",
    poster: `https://cdn.example.com/${type}-${i + 1}.jpg`,
    type,
    voto: 7.4,
  }));
}

describe("ticket 04 — paginazione e limiti (semi, righe, cataloghi)", () => {
  test("semi pagina 69 voci con offset/limit, ultimo giro parziale e tetto 200", async () => {
    const allSeeds = Array.from({ length: 69 }, (_, i) => ({
      tmdbId: 1000 + i,
      medium: "movie",
      chiave: `movie:${1000 + i}`,
      titolo: `Seme ${i + 1}`,
      tipo: "watched",
      sorgente: "stremio",
      peso: 2,
      at: "2026-12-20T18:00:00.000Z",
    }));

    const h = createHarness(() => jsonResponse({ semi: allSeeds }));
    expect(h.byName.get("semi")?.description).toMatch(/offset/i);
    expect(h.byName.get("semi")?.description).toMatch(/limit/i);
    expect(h.byName.get("semi")?.description).toMatch(/totale/i);

    const p1 = await h.run("semi");
    expect(p1).toMatchObject({ totale: 69, offset: 0, limit: 50, troncato: true });
    expect((p1.semi as Array<{ tmdbId: number }>).map((s) => s.tmdbId)).toEqual(
      allSeeds.slice(0, 50).map((s) => s.tmdbId),
    );

    const p2 = await h.run("semi", { offset: 50, limit: 50 });
    expect(p2).toMatchObject({ totale: 69, offset: 50, limit: 50, troncato: false });
    expect((p2.semi as Array<{ tmdbId: number }>).map((s) => s.tmdbId)).toEqual(
      allSeeds.slice(50).map((s) => s.tmdbId),
    );

    const allInOne = await h.run("semi", { limit: 200 });
    expect(allInOne).toMatchObject({ totale: 69, offset: 0, limit: 200, troncato: false });
    expect(allInOne.semi as unknown[]).toHaveLength(69);

    // Oltre il massimo consentito dallo schema (200), il dispatcher CLI rifiuta esplicitamente.
    const overLimit = await h.run("semi", { limit: 500 });
    expect(overLimit).toMatchObject({ status: "error", code: "invalid_params" });

    const pastEnd = await h.run("semi", { offset: 100, limit: 50 });
    expect(pastEnd).toMatchObject({ totale: 69, offset: 100, limit: 50, troncato: false });
    expect(pastEnd.semi).toEqual([]);
  });

  test("righe accetta titoliMax fino a 60, 0 per soli conteggi e mantiene l'alias maxTitoliPerRiga", async () => {
    const titles65 = Array.from({ length: 65 }, (_, i) => ({
      key: `movie:${i + 1}`,
      tmdbId: i + 1,
      medium: "movie",
      punteggio: 0.5,
    }));

    const h = createHarness(() =>
      jsonResponse({
        righe: [
          {
            rowId: "r_test",
            catalog_id: "cat_test",
            nome: "Grandi classici",
            ordine: 1,
            origine: "agente",
            stato: "accesa",
            medium: "movie",
            semi: [603],
            semiChiavi: ["movie:603"],
            titoli: titles65,
          },
          {
            rowId: "r_60",
            catalog_id: "cat_60",
            nome: "Esattamente 60",
            ordine: 2,
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [13],
            semiChiavi: ["movie:13"],
            titoli: titles65.slice(0, 60),
          },
        ],
      }),
    );

    expect(h.byName.get("righe")?.description).toMatch(/titoliMax/i);
    expect(h.byName.get("righe")?.description).toMatch(/60/);

    const zero = await h.run("righe", { titoliMax: 0 });
    const zeroRow = (zero.righe as Array<Record<string, unknown>>)[0]!;
    expect(zeroRow).toMatchObject({
      nome: "Grandi classici",
      totaleTitoli: 65,
      titoliTroncati: true,
      titoli: [],
    });

    const sixty = await h.run("righe", { titoliMax: 60 });
    const [row65, row60] = sixty.righe as Array<Record<string, unknown>>;
    expect(row65?.totaleTitoli).toBe(65);
    expect(row65?.titoliTroncati).toBe(true);
    expect(row65?.titoli as unknown[]).toHaveLength(60);
    expect(row60?.totaleTitoli).toBe(60);
    expect(row60?.titoliTroncati).toBe(false);
    expect(row60?.titoli as unknown[]).toHaveLength(60);

    // Oltre il massimo consentito dallo schema (60), il dispatcher CLI rifiuta esplicitamente.
    const overMax = await h.run("righe", { titoliMax: 120 });
    expect(overMax).toMatchObject({ status: "error", code: "invalid_params" });

    const alias = await h.run("righe", { maxTitoliPerRiga: 30 });
    expect(((alias.righe as Array<Record<string, unknown>>)[0]!.titoli as unknown[]).length).toBe(30);

    const precedence = await h.run("righe", { titoliMax: 5, maxTitoliPerRiga: 30 });
    expect(((precedence.righe as Array<Record<string, unknown>>)[0]!.titoli as unknown[]).length).toBe(5);
  });

  test("cataloghi pagina 254 voci per gruppo con offset/limit, ultimo giro parziale e filtri invariati", async () => {
    const suggerimenti = Array.from({ length: 5 }, (_, i) => ({
      id: `sugg_${i}`,
      nome: `Suggerimento ${i}`,
      tipo: "film",
      media: "movie",
      fonte: "grafo",
      attivo: i === 0,
      ordine: i === 0 ? 0 : null,
    }));
    const tutti = Array.from({ length: 254 }, (_, i) => ({
      id: `cat_${String(i).padStart(3, "0")}`,
      nome: i % 10 === 0 ? `Speciale Thriller ${i}` : `Catalogo ${i}`,
      tipo: "film",
      media: "movie",
      fonte: "preset",
      attivo: i === 253,
      ordine: i === 253 ? 1 : null,
    }));

    const h = createHarness(() =>
      jsonResponse({
        profiloId: "p_maturo",
        tipo: "generale",
        configVersion: "v9",
        gruppi: { suggerimenti, tutti },
      }),
    );

    expect(h.byName.get("cataloghi")?.description).toMatch(/offset/i);
    expect(h.byName.get("cataloghi")?.description).toMatch(/limit/i);

    const page1 = await h.run("cataloghi", { offset: 0, limit: 200, gruppo: "tutti" });
    expect(page1).toMatchObject({
      offset: 0,
      limit: 200,
      troncato: true,
      totali: { tutti: 254 },
      totaliDisponibili: { suggerimenti: 5, tutti: 254 },
      attivi: ["sugg_0", "cat_253"],
    });
    const g1 = (page1.gruppi as Record<string, Array<{ id: string }>>).tutti!;
    expect(g1).toHaveLength(200);

    const page2 = await h.run("cataloghi", { offset: 200, limit: 200, gruppo: "tutti" });
    expect(page2).toMatchObject({
      offset: 200,
      limit: 200,
      troncato: false,
      totali: { tutti: 254 },
    });
    const g2 = (page2.gruppi as Record<string, Array<{ id: string }>>).tutti!;
    expect(g2).toHaveLength(54);

    // Unione delle due pagine = tutti i 254 cataloghi senza duplicati né buchi.
    expect([...g1, ...g2].map((e) => e.id)).toEqual(tutti.map((e) => e.id));

    // Ultimo giro parziale senza filtro gruppo: `suggerimenti` (5) ha slice vuota ed è omesso.
    const last = await h.run("cataloghi", { offset: 250, limit: 50 });
    expect(last).toMatchObject({
      offset: 250,
      limit: 50,
      troncato: false,
      totali: { suggerimenti: 5, tutti: 254 },
    });
    expect(Object.keys(last.gruppi as Record<string, unknown>)).toEqual(["tutti"]);
    expect((last.gruppi as Record<string, unknown[]>).tutti).toHaveLength(4);

    // Filtri q e soloAttivi invariati e combinabili con offset/limit.
    const filtered = await h.run("cataloghi", { q: "thriller", gruppo: "tutti", offset: 10, limit: 10 });
    expect(filtered.totali).toEqual({ tutti: 26 });
    expect(filtered.troncato).toBe(true);
    expect((filtered.gruppi as Record<string, unknown[]>).tutti).toHaveLength(10);

    const activeOnly = await h.run("cataloghi", { soloAttivi: true });
    expect(activeOnly.troncato).toBe(false);
    expect(activeOnly.totali).toEqual({ suggerimenti: 1, tutti: 1 });
  });
});

describe("ticket 05 — anteprima per rowId, errori espliciti, coerenza cataloghi", () => {
  const sampleRows = [
    {
      rowId: "r_scifi",
      catalog_id: "yaca_r_scifi_movie",
      nome: "Sci-fi",
      medium: "movie",
    },
    {
      rowId: "r_crime",
      catalog_id: "yaca_r_crime_series",
      nome: "Crime TV",
      medium: "series",
    },
    {
      rowId: "r_no_cat",
      catalog_id: null,
      nome: "Senza catalogo",
      medium: "movie",
    },
    {
      rowId: "r_no_medium",
      catalog_id: "yaca_unknown_medium",
      nome: "Medium mancante",
    },
  ];

  test("anteprima con rowId di riga movie e series mappa catalog_id + type senza passare type", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: sampleRows });
      }
      if (call.method === "POST" && call.path === "/api/configurazione/anteprima") {
        const body = call.body as { id: string; type: "movie" | "series" };
        const cards = makeCards(25, body.type);
        return jsonResponse({
          name: body.id,
          type: body.type,
          cards,
          total: 25,
        });
      }
      return jsonResponse({}, 404);
    });

    const movieRes = await h.run("anteprima", { rowId: "r_scifi" });
    expect(h.calls[0]).toMatchObject({ method: "GET", path: "/api/agent/v1/rows" });
    expect(h.calls[1]).toMatchObject({
      method: "POST",
      path: "/api/configurazione/anteprima",
      body: { id: "yaca_r_scifi_movie", type: "movie" },
    });
    expect(movieRes.rowId).toBe("r_scifi");
    expect(movieRes.id).toBe("yaca_r_scifi_movie");
    expect(movieRes.type).toBe("movie");
    expect(movieRes.troncato).toBe(true);
    expect(movieRes.cards as unknown[]).toHaveLength(20);
    expect((movieRes.cards as Array<{ type: string }>)[0]?.type).toBe("movie");

    const seriesRes = await h.run("anteprima", { rowId: "r_crime" });
    // La seconda `anteprima` riutilizza `/api/agent/v1/rows` dalla cache breve (niente doppia GET).
    expect(h.calls.filter((c) => c.method === "GET" && c.path === "/api/agent/v1/rows")).toHaveLength(1);
    expect(h.calls[2]).toMatchObject({
      method: "POST",
      path: "/api/configurazione/anteprima",
      body: { id: "yaca_r_crime_series", type: "series" },
    });
    expect(seriesRes.rowId).toBe("r_crime");
    expect(seriesRes.id).toBe("yaca_r_crime_series");
    expect(seriesRes.type).toBe("series");
    expect(seriesRes.cards as unknown[]).toHaveLength(20);
    expect((seriesRes.cards as Array<{ type: string }>)[0]?.type).toBe("series");
  });

  test("anteprima risponde con errore esplicito per rowId sconosciuto, catalog_id mancante, type incoerente o indeducibile", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: sampleRows });
      }
      return jsonResponse({ cards: [], total: 0 });
    });

    const unknownRow = await h.run("anteprima", { rowId: "r_inesistente" });
    expect(unknownRow).toMatchObject({ status: "error", code: "non_trovato", httpStatus: 404 });
    expect(h.calls.some((c) => c.path === "/api/configurazione/anteprima")).toBe(false);

    const noCatalog = await h.run("anteprima", { rowId: "r_no_cat" });
    expect(noCatalog).toMatchObject({ status: "error", code: "catalog_id_mancante", httpStatus: 422 });

    const mismatch = await h.run("anteprima", { rowId: "r_crime", type: "movie" });
    expect(mismatch).toMatchObject({ status: "error", code: "type_incoerente", httpStatus: 400 });

    const indeducible = await h.run("anteprima", { rowId: "r_no_medium" });
    expect(indeducible).toMatchObject({ status: "error", code: "type_non_deducibile", httpStatus: 400 });

    const conflictId = await h.run("anteprima", { rowId: "r_scifi", id: "altro_id" });
    expect(conflictId).toMatchObject({ status: "error", code: "richiesta_non_valida", httpStatus: 400 });
  });

  test("anteprima non restituisce mai total: 0 silenzioso su id sconosciuto, rowId passato in id o type errato", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: sampleRows });
      }
      if (call.path === "/api/configurazione/anteprima") {
        const body = call.body as { prompt?: string; id?: string };
        if (body.id === "preset_filtrato_a_zero") {
          return jsonResponse({
            cards: [],
            total: 0,
            diagnosi: { candidati: 18, entrati: 0, tagliati: { horror: 18 } },
          });
        }
        return jsonResponse({ cards: [], total: 0 });
      }
      return jsonResponse({}, 404);
    });

    const badId = await h.run("anteprima", { id: "id_che_non_esiste" });
    expect(badId).toMatchObject({ status: "error", code: "non_trovato", httpStatus: 404 });

    const rowIdInId = await h.run("anteprima", { id: "r_scifi" });
    expect(rowIdInId).toMatchObject({ status: "error", code: "richiesta_non_valida", httpStatus: 400 });
    expect(String(rowIdInId.message)).toMatch(/rowId/);

    const wrongType = await h.run("anteprima", { id: "yaca_r_crime_series", type: "movie" });
    expect(wrongType).toMatchObject({ status: "error", code: "type_incoerente", httpStatus: 400 });

    // Un filtro reale che porta candidati > 0 a 0 entrati NON è un errore.
    const filteredZero = await h.run("anteprima", { id: "preset_filtrato_a_zero" });
    expect(filteredZero.status).toBeUndefined();
    expect(filteredZero.total).toBe(0);
    expect(filteredZero.diagnosi).toEqual({
      candidati: 18,
      entrati: 0,
      tagliati: { horror: 18 },
    });

    // Una ricerca testuale senza risultati resta una risposta valida vuota.
    const emptyPrompt = await h.run("anteprima", { prompt: "film inesistente 1800" });
    expect(emptyPrompt.status).toBeUndefined();
    expect(emptyPrompt.total).toBe(0);
    expect(emptyPrompt.cards).toEqual([]);
  });

  test("cataloghi riconcilia attivo/ordine con lo stato reale post-attivazione", async () => {
    let activated = false;
    const h = createHarness((call) => {
      if (call.method === "POST" && call.path === "/api/profilo/cataloghi/attiva") {
        activated = true;
        return jsonResponse({
          profiloId: "p_gen",
          tipo: "generale",
          id: "cat_natale",
          attivo: true,
          attivi: ["cat_scifi", "cat_natale"],
          cataloghi: [
            { id: "cat_scifi", ordine: 0 },
            { id: "cat_natale", ordine: 1 },
          ],
          configVersion: "v20",
          manifestChanged: true,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_20", righe: [] });
      }
      if (call.method === "GET" && call.path === "/api/profilo/cataloghi") {
        // Simula una risposta con voce stantia in `tutti` che contraddice `attivi`/`cataloghi` autorevoli.
        return jsonResponse({
          profiloId: "p_gen",
          tipo: "generale",
          configVersion: activated ? "v20" : "v19",
          attivi: activated ? ["cat_scifi", "cat_natale"] : ["cat_scifi"],
          cataloghi: activated
            ? [
                { id: "cat_scifi", ordine: 0 },
                { id: "cat_natale", ordine: 1 },
              ]
            : [{ id: "cat_scifi", ordine: 0 }],
          gruppi: {
            suggerimenti: [
              {
                id: "cat_scifi",
                nome: "Sci-fi",
                tipo: "film",
                media: "movie",
                fonte: "grafo",
                attivo: true,
                ordine: 0,
              },
            ],
            tutti: [
              {
                id: "cat_natale",
                nome: "Natale",
                tipo: "film",
                media: "movie",
                fonte: "preset",
                // Stantio: dovrebbe essere `true` dopo attivazione.
                attivo: false,
                ordine: null,
              },
              {
                id: "cat_spento",
                nome: "Spento",
                tipo: "film",
                media: "movie",
                fonte: "preset",
                // Stantio: non è in `attivi`, quindi deve risultare false.
                attivo: activated ? true : "false",
                ordine: 9,
              },
            ],
          },
        });
      }
      return jsonResponse({}, 404);
    });

    await h.run("attiva_catalogo", { id: "cat_natale", attivo: true });
    const after = await h.run("cataloghi");
    expect(after.attivi).toEqual(["cat_scifi", "cat_natale"]);
    const tutti = (after.gruppi as Record<string, Array<Record<string, unknown>>>).tutti!;
    expect(tutti[0]).toMatchObject({ id: "cat_natale", attivo: true, ordine: 1 });
    expect(tutti[1]).toMatchObject({ id: "cat_spento", attivo: false, ordine: null });

    const onlyActive = await h.run("cataloghi", { soloAttivi: true });
    expect((onlyActive.gruppi as Record<string, Array<{ id: string }>>).tutti!.map((c) => c.id)).toEqual([
      "cat_natale",
    ]);
  });

  test("cataloghi uniforma duplicati tra gruppi quando non c'è attivi top-level", async () => {
    const h = createHarness(() =>
      jsonResponse({
        profiloId: "p_gen",
        tipo: "generale",
        configVersion: "v1",
        gruppi: {
          suggerimenti: [
            {
              id: "cat_dup",
              nome: "Dup",
              tipo: "film",
              media: "movie",
              fonte: "grafo",
              attivo: true,
              ordine: 2,
            },
          ],
          tutti: [
            {
              id: "cat_dup",
              nome: "Dup",
              tipo: "film",
              media: "movie",
              fonte: "preset",
              attivo: false,
              ordine: null,
            },
          ],
        },
      }),
    );

    const res = await h.run("cataloghi");
    const gruppi = res.gruppi as Record<string, Array<Record<string, unknown>>>;
    expect(gruppi.suggerimenti?.[0]).toMatchObject({ id: "cat_dup", attivo: true, ordine: 2 });
    expect(gruppi.tutti?.[0]).toMatchObject({ id: "cat_dup", attivo: true, ordine: 2 });
    expect(res.attivi).toEqual(["cat_dup"]);
  });
});
