import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  createFilmDetailService,
  createYacaClient,
} from "../index";
import { mountFilmRoutes } from "../routes";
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

function createHarness(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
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
    getSecret: () => "tok-righe-spente",
  });
  const detail = createFilmDetailService({ yaca });
  const tools = createTools(makeCtx(), { yaca, detail });
  const byName = new Map<string, CustomToolDefinition>(
    tools.map((t) => [t.name, t]),
  );

  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", {
      id: "user-1",
      email: "user@example.com",
      emailVerified: true,
      name: "Utente",
      accentColor: null,
      createdAt: new Date("2026-12-25T00:00:00.000Z"),
      updatedAt: new Date("2026-12-25T00:00:00.000Z"),
    });
    await next();
  });
  mountFilmRoutes(app, {
    resolveInstance: () => "inst-film-1",
    getRole: () => "owner",
    yaca,
    detail,
  });

  const runTool = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(
      `call-${name}`,
      params,
      undefined,
      undefined,
      {} as any,
    );
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return JSON.parse(text) as Record<string, unknown>;
  };

  return { calls, yaca, runTool, callRoute: (path: string) => app.request(path) };
}

describe("ticket film-v5/01 — righe spente: anteprima pulita", () => {
  test("getRowsForInstance: riga spenta con titoli, senza titoli e riga accesa normale", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              rowId: "m_accesa",
              catalog_id: "yaca_m_accesa",
              nome: "Sci-fi accesa",
              ordine: 1,
              origine: "motore",
              stato: "accesa",
              medium: "movie",
              semi: [603],
              titoli: [{ tmdbId: 603, titolo: "Matrix", medium: "movie" }],
            },
            {
              rowId: "m_spenta_titoli",
              catalog_id: "yaca_m_spenta_1",
              nome: "Motore spenta con titoli",
              ordine: 2,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              semi: [27205],
              titoli: [
                { tmdbId: 27205, titolo: "Inception", medium: "movie" },
                { tmdbId: 157336, titolo: "Interstellar", medium: "movie" },
              ],
            },
            {
              rowId: "m_spenta_vuota",
              catalog_id: "yaca_m_spenta_2",
              nome: "Motore spenta senza titoli",
              ordine: 3,
              origine: "motore",
              stato: "spenta",
              medium: "series",
              semi: [],
              titoli: [],
            },
          ],
        });
      }
      if (call.path === "/api/configurazione/anteprima") {
        const body = call.body as { id?: string };
        if (body.id === "yaca_m_accesa") {
          return jsonResponse({
            id: "yaca_m_accesa",
            type: "movie",
            cards: [
              {
                id: "tt0133093",
                titolo: "Matrix",
                anno: "1999",
                poster: "https://yaca.test/posters/matrix.jpg",
                type: "movie",
              },
            ],
            total: 1,
          });
        }
        return jsonResponse(
          {
            error: {
              code: "catalogo_sconosciuto",
              message: `Catalogo sconosciuto: ${body.id}`,
            },
          },
          404,
        );
      }
      return jsonResponse({}, 404);
    });

    const rows = await h.yaca.getRowsForInstance("inst-film-1");
    const previewCalls = h.calls.filter(
      (c) => c.path === "/api/configurazione/anteprima",
    );
    // In YACA v5 si prova /anteprima per la riga accesa e per la riga spenta con titoli
    // salvati (non per quella spenta e vuota); se YACA risponde 404/409 si fa fallback.
    expect(previewCalls.map((c) => (c.body as { id?: string }).id)).toEqual([
      "yaca_m_accesa",
      "yaca_m_spenta_1",
    ]);

    const accesa = rows.righe.find((r) => r.rowId === "m_accesa")!;
    expect(accesa.cardSorgente).toBe("anteprima");
    expect(accesa.cardErrore).toBeUndefined();
    expect(accesa.card[0]?.poster).toBe("https://yaca.test/posters/matrix.jpg");

    const spentaTitoli = rows.righe.find((r) => r.rowId === "m_spenta_titoli")!;
    expect(spentaTitoli.cardSorgente).toBe("titoli");
    expect(spentaTitoli.cardErrore).toBeUndefined();
    expect(spentaTitoli.cardNota).toBe("Riga spenta: titoli senza poster");
    expect(spentaTitoli.card).toHaveLength(2);
    expect(spentaTitoli.card[0]).toMatchObject({
      titolo: "Inception",
      poster: null,
      tmdbId: 27205,
    });

    const spentaVuota = rows.righe.find((r) => r.rowId === "m_spenta_vuota")!;
    expect(spentaVuota.cardSorgente).toBe("vuota");
    expect(spentaVuota.cardErrore).toBeUndefined();
    expect(spentaVuota.cardNota).toBe("Riga spenta: anteprima non disponibile");
    expect(spentaVuota.card).toEqual([]);
  });

  test("tool anteprima: rowId spenta restituisce code riga_spenta (non 404 non_trovato)", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              rowId: "m_spenta",
              catalog_id: "yaca_m_spenta",
              nome: "Noir anni 40",
              ordine: 1,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              semi: [999],
            },
            {
              rowId: "r_spenta_senza_cat",
              catalog_id: null,
              nome: "Bozza spenta",
              ordine: 2,
              origine: "agente",
              stato: "spenta",
              medium: "movie",
              semi: [603],
            },
          ],
        });
      }
      if (call.path === "/api/configurazione/anteprima") {
        return jsonResponse(
          {
            error: {
              code: "catalogo_sconosciuto",
              message: "Catalogo sconosciuto: yaca_m_spenta",
            },
          },
          404,
        );
      }
      return jsonResponse({}, 404);
    });

    const res = await h.runTool("anteprima", { rowId: "m_spenta" });
    expect(res.status).toBe("error");
    expect(res.code).toBe("riga_spenta");
    expect(String(res.message)).toContain("Noir anni 40");
    expect(String(res.message)).toContain("spenta");
    expect(String(res.message)).not.toContain("Catalogo sconosciuto");

    const resNoCat = await h.runTool("anteprima", {
      rowId: "r_spenta_senza_cat",
    });
    expect(resNoCat.status).toBe("error");
    expect(resNoCat.code).toBe("riga_spenta");
    expect(String(resNoCat.message)).toContain("Bozza spenta");
  });

  test("tool anteprima: se YACA v5 restituisce spenta: true con card le usa con nota", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              rowId: "m_spenta_v5",
              catalog_id: "yaca_m_spenta_v5",
              nome: "Thriller spenta",
              ordine: 1,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              semi: [550],
            },
          ],
        });
      }
      if (call.path === "/api/configurazione/anteprima") {
        return jsonResponse({
          name: "Thriller spenta",
          type: "movie",
          spenta: true,
          cards: [
            {
              id: "tt0137523",
              titolo: "Fight Club",
              anno: "1999",
              poster: "https://yaca.test/posters/fight-club.jpg",
              type: "movie",
            },
          ],
          total: 1,
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.runTool("anteprima", { rowId: "m_spenta_v5" });
    expect(res.status).toBeUndefined();
    expect(res.spenta).toBe(true);
    expect(typeof res.nota).toBe("string");
    expect(res.total).toBe(1);
    expect((res.cards as Array<{ titolo: string }>)[0]?.titolo).toBe(
      "Fight Club",
    );
  });

  test("GET /api/film/riga: riga spenta con titoli restituisce 200 con nota, senza titoli 409 riga_spenta", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              rowId: "m_spenta_titoli",
              catalog_id: "yaca_m_spenta_1",
              nome: "Spenta con titoli",
              ordine: 1,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              semi: [27205],
              titoli: [{ tmdbId: 27205, titolo: "Inception", medium: "movie" }],
            },
            {
              rowId: "m_spenta_vuota",
              catalog_id: "yaca_m_spenta_2",
              nome: "Spenta vuota",
              ordine: 2,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              semi: [],
              titoli: [],
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const resTitoli = await h.callRoute(
      "/film/riga?instance=inst-film-1&rowId=m_spenta_titoli",
    );
    expect(resTitoli.status).toBe(200);
    const bodyTitoli = (await resTitoli.json()) as Record<string, unknown>;
    expect(bodyTitoli.stato).toBe("spenta");
    expect(bodyTitoli.nota).toBe("Riga spenta: titoli senza poster");
    expect(bodyTitoli.titoli).toEqual([
      { tmdbId: 27205, titolo: "Inception", poster: null, anno: null },
    ]);

    const resVuota = await h.callRoute(
      "/film/riga?instance=inst-film-1&rowId=m_spenta_vuota",
    );
    expect(resVuota.status).toBe(409);
    const bodyVuota = (await resVuota.json()) as {
      code: string;
      message: string;
    };
    expect(bodyVuota.code).toBe("riga_spenta");
    expect(bodyVuota.message).toContain("Spenta vuota");
  });
});
