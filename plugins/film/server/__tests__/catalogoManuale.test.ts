import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

interface RecordedCall {
  url: string;
  path: string;
  method: string;
  auth: string | null;
  body: unknown;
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

function createHarness(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      auth: new Headers(init?.headers).get("Authorization"),
      body,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 200,
    fetchImpl,
    getSecret: () => "tok-catalogo-manuale",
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
    return JSON.parse(text) as Record<string, unknown>;
  };

  return { calls, run };
}

function metaHandlerForAmbiguousId(call: RecordedCall): Response {
  if (call.path === "/api/profilo") {
    return jsonResponse({
      userId: "gabri",
      configVersion: "v1",
      hostUrl: "https://yaca.test",
    });
  }
  // 1420 esiste sia come film (Breakfast on Pluto) sia come serie (New Girl).
  if (call.path === "/gabri/meta/movie/tmdb:movie:1420.json") {
    return jsonResponse({ meta: { name: "Breakfast on Pluto" } });
  }
  if (call.path === "/gabri/meta/series/tmdb:series:1420.json") {
    return jsonResponse({ meta: { name: "New Girl" } });
  }
  // 603 esiste solo come film (Matrix).
  if (call.path === "/gabri/meta/movie/tmdb:movie:603.json") {
    return jsonResponse({ meta: { name: "Matrix" } });
  }
  if (call.path === "/gabri/meta/series/tmdb:series:603.json") {
    return jsonResponse({ error: "not found" }, 404);
  }
  return jsonResponse({ error: "not found" }, 404);
}

describe("plugin film — cataloghi manuali (ticket 11)", () => {
  test("catalogo_manuale elenca con GET /api/agent/v1/cataloghi-manuali e inoltra profileId", async () => {
    const { calls, run } = createHarness(() =>
      jsonResponse({
        profileId: "p_gen",
        cataloghi: [
          {
            id: "creazione_Ab12Cd34Ef",
            nome: "Preferiti misti",
            tipo: "movie",
            titoli: ["movie:603", "tv:1420"],
            attivo: false,
          },
        ],
      }),
    );

    const res = await run("catalogo_manuale", { profileId: "p_gen" });
    expect(res.profileId).toBe("p_gen");
    expect((res.cataloghi as unknown[]).length).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("GET");
    expect(calls[0]!.path).toBe("/api/agent/v1/cataloghi-manuali?profileId=p_gen");
    expect(calls[0]!.auth).toBe("Bearer tok-catalogo-manuale");
  });

  test("crea_catalogo_manuale accetta chiavi tipizzate e { tmdbId, medium } e non chiama compile", async () => {
    const { calls, run } = createHarness(() =>
      jsonResponse(
        {
          id: "creazione_Ab12Cd34Ef",
          nome: "Preferiti misti",
          tipo: "movie",
          titoli: ["movie:603", "tv:1420"],
          attivo: false,
        },
        201,
      ),
    );

    const res = await run("crea_catalogo_manuale", {
      nome: "Preferiti misti",
      tipo: "movie",
      titoli: ["movie:603", { tmdbId: 1420, medium: "series" }],
      profileId: "p_gen",
    });

    expect(res.id).toBe("creazione_Ab12Cd34Ef");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/agent/v1/cataloghi-manuali");
    expect(calls[0]!.body).toEqual({
      nome: "Preferiti misti",
      tipo: "movie",
      titoli: ["movie:603", "tv:1420"],
      profileId: "p_gen",
    });
  });

  test("crea_catalogo_manuale rifiuta numero nudo ambiguo (1420) con medium_ambiguo senza POST a YACA", async () => {
    const { calls, run } = createHarness((call) => metaHandlerForAmbiguousId(call));

    const res = await run("crea_catalogo_manuale", {
      nome: "Lista ambigua",
      tipo: "movie",
      titoli: [1420],
    });

    expect(res.status).toBe("error");
    expect(res.code).toBe("medium_ambiguo");
    expect(String(res.message)).toMatch(/1420/);
    expect(calls.some((c) => c.path.startsWith("/api/agent/v1/cataloghi-manuali"))).toBe(
      false,
    );
  });

  test("crea_catalogo_manuale risolve numero nudo univoco in chiave tipizzata e non inoltra mai numeri nudi", async () => {
    const { calls, run } = createHarness((call) => {
      if (call.path === "/api/agent/v1/cataloghi-manuali" && call.method === "POST") {
        return jsonResponse(
          {
            id: "creazione_Matrix0001",
            nome: "Solo Matrix",
            tipo: "movie",
            titoli: ["movie:603"],
            attivo: false,
          },
          201,
        );
      }
      return metaHandlerForAmbiguousId(call);
    });

    const res = await run("crea_catalogo_manuale", {
      nome: "Solo Matrix",
      tipo: "movie",
      titoli: [603],
    });

    expect(res.id).toBe("creazione_Matrix0001");
    const post = calls.find((c) => c.method === "POST");
    expect(post).toBeDefined();
    expect(post!.body).toEqual({
      nome: "Solo Matrix",
      tipo: "movie",
      titoli: ["movie:603"],
    });
  });

  test("crea_catalogo_manuale rifiuta duplicati canonici tra chiave tipizzata e oggetto", async () => {
    const { calls, run } = createHarness(() => jsonResponse({}));

    const res = await run("crea_catalogo_manuale", {
      nome: "Duplicati",
      tipo: "series",
      titoli: ["tv:1420", { tmdbId: 1420, medium: "series" }],
    });

    expect(res.status).toBe("error");
    expect(res.code).toBe("richiesta_non_valida");
    expect(String(res.message)).toContain("tv:1420");
    expect(calls).toHaveLength(0);
  });

  test("aggiorna_catalogo_manuale fa PATCH con i soli campi passati e rifiuta chiamata vuota", async () => {
    const { calls, run } = createHarness(() =>
      jsonResponse({
        id: "creazione_Ab12Cd34Ef",
        nome: "Nuovo nome",
        tipo: "movie",
        titoli: ["movie:603", "tv:1420"],
        attivo: true,
      }),
    );

    const empty = await run("aggiorna_catalogo_manuale", { id: "creazione_Ab12Cd34Ef" });
    expect(empty.status).toBe("error");
    expect(empty.code).toBe("richiesta_non_valida");
    expect(calls).toHaveLength(0);

    const updated = await run("aggiorna_catalogo_manuale", {
      id: "creazione_Ab12Cd34Ef",
      nome: "Nuovo nome",
      titoli: ["movie:603", "tv:1420"],
      profileId: "p_gen",
    });

    expect(updated.nome).toBe("Nuovo nome");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("PATCH");
    expect(calls[0]!.path).toBe("/api/agent/v1/cataloghi-manuali/creazione_Ab12Cd34Ef");
    expect(calls[0]!.body).toEqual({
      nome: "Nuovo nome",
      titoli: ["movie:603", "tv:1420"],
      profileId: "p_gen",
    });
  });

  test("aggiorna_catalogo_manuale rifiuta numero nudo ambiguo senza PATCH a YACA", async () => {
    const { calls, run } = createHarness((call) => metaHandlerForAmbiguousId(call));

    const res = await run("aggiorna_catalogo_manuale", {
      id: "creazione_Ab12Cd34Ef",
      titoli: [1420],
    });

    expect(res.status).toBe("error");
    expect(res.code).toBe("medium_ambiguo");
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  test("elimina_catalogo_manuale fa DELETE e inoltra profileId", async () => {
    const { calls, run } = createHarness(() =>
      jsonResponse({
        id: "creazione_Ab12Cd34Ef",
        eliminato: true,
        rimossoDaProfili: 1,
      }),
    );

    const res = await run("elimina_catalogo_manuale", {
      id: "creazione_Ab12Cd34Ef",
      profileId: "p_gen",
    });

    expect(res.eliminato).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("DELETE");
    expect(calls[0]!.path).toBe(
      "/api/agent/v1/cataloghi-manuali/creazione_Ab12Cd34Ef?profileId=p_gen",
    );
  });

  test("errori YACA su cataloghi manuali vengono inoltrati con status error, code e httpStatus", async () => {
    const { run } = createHarness(() =>
      jsonResponse(
        {
          error: {
            code: "richiesta_non_valida",
            message: "Chiave inesistente nell'indice: movie:999999999.",
          },
        },
        400,
      ),
    );

    const res = await run("crea_catalogo_manuale", {
      nome: "Chiave inesistente",
      tipo: "movie",
      titoli: ["movie:999999999"],
    });

    expect(res.status).toBe("error");
    expect(res.code).toBe("richiesta_non_valida");
    expect(res.httpStatus).toBe(400);
    expect(String(res.message)).toContain("movie:999999999");
  });

  test("anteprima funziona con id di catalogo manuale e inoltra errore 404 se inesistente", async () => {
    const { calls, run } = createHarness((call) => {
      if (call.path === "/api/configurazione/anteprima" && call.method === "POST") {
        const body = call.body as Record<string, unknown>;
        if (body.id === "creazione_Ab12Cd34Ef") {
          return jsonResponse({
            total: 2,
            items: [
              { id: "tmdb:movie:603", name: "Matrix", type: "movie", releaseInfo: "1999" },
              { id: "tmdb:series:1420", name: "New Girl", type: "series", releaseInfo: "2011" },
            ],
          });
        }
        return jsonResponse(
          { error: { code: "non_trovato", message: "Catalogo sconosciuto: creazione_missing." } },
          404,
        );
      }
      return jsonResponse({ error: "unexpected" }, 500);
    });

    const ok = await run("anteprima", { id: "creazione_Ab12Cd34Ef" });
    expect(ok.status).not.toBe("error");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/configurazione/anteprima");
    expect(calls[0]!.body).toEqual({ id: "creazione_Ab12Cd34Ef" });

    const missing = await run("anteprima", { id: "creazione_missing" });
    expect(missing.status).toBe("error");
    expect(missing.code).toBe("non_trovato");
    expect(missing.httpStatus).toBe(404);
  });
});
