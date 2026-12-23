import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  SecretDecryptionError,
  SecretNotConfiguredError,
  SecretNotSetError,
} from "@core/secrets/errors";
import type { PluginSecretReader } from "@core/secrets/service";
import {
  FILM_TOOL_LABELS,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createTools,
  createYacaClient,
} from "../index";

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

function createHarness(options: {
  handler?: (call: RecordedCall) => Response | Promise<Response>;
  getSecret?: PluginSecretReader;
  timeoutMs?: number;
  ctx?: Partial<ToolContext>;
}) {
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
    if (options.handler) return options.handler(call);
    return jsonResponse({});
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: options.timeoutMs ?? 200,
    fetchImpl,
    getSecret: options.getSecret ?? (() => "tok-segreto-lettore"),
  });

  const tools = createTools(makeCtx(options.ctx), { yaca });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return {
      raw: result,
      text,
      data: JSON.parse(text) as Record<string, unknown>,
    };
  };

  return { tools, byName, calls, run };
}

function assertReadOnlyCalls(calls: RecordedCall[]) {
  for (const call of calls) {
    const parsed = new URL(call.url);
    if (call.method === "GET") {
      expect(
        /^\/api\/(agent\/v1\/(state|seeds|rows|cure|neighbors)|ricerca)$/.test(
          parsed.pathname,
        ),
      ).toBe(true);
    } else if (call.method === "POST") {
      expect(["/api/agent/v1/explain", "/api/configurazione/anteprima"]).toContain(
        parsed.pathname,
      );
    } else {
      throw new Error(`Metodo di scrittura vietato: ${call.method} ${parsed.pathname}`);
    }
  }
}

const EXPECTED_TOOLS = [
  "stato",
  "semi",
  "righe",
  "cura",
  "spiega",
  "vicini",
  "cerca",
  "anteprima",
] as const;

describe("plugin film — registrazione agente e prompt v1 (ticket 03)", () => {
  test("registra gli otto tool di lettura e le relative etichette sull'agente yaca", () => {
    const app = createFilmBackendApp({
      getSecret: () => "tok-test",
    });
    const agent = app.agents.yaca;
    expect(agent).toBeDefined();
    expect(agent?.toolbox).toEqual({
      workspace: false,
      sandbox: false,
      skills: "off",
    });

    const tools = agent!.createTools(makeCtx());
    expect(tools.map((t) => t.name)).toEqual([...EXPECTED_TOOLS]);
    for (const tool of tools) {
      expect(agent?.toolLabels?.[tool.name]).toBe(FILM_TOOL_LABELS[tool.name]);
      expect(tool.label).toBeTruthy();
      expect(tool.description.length).toBeGreaterThan(20);
    }
  });

  test("prompt v1 nomina i tool di lettura, il profilo attivo e la sola lettura", () => {
    for (const name of EXPECTED_TOOLS) {
      expect(YACA_SYSTEM_PROMPT).toContain(name);
    }
    expect(YACA_SYSTEM_PROMPT).toMatch(/profilo attivo/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/sola lettura/i);
    expect(YACA_SYSTEM_PROMPT).not.toMatch(/scrivi_cura|registra_segnale|elimina_profilo/);
    expect(YACA_SYSTEM_PROMPT).toMatch(/non puoi modificare|non hai tool di scrittura/i);
  });
});

describe("plugin film — tool di lettura verso YACA (ticket 03)", () => {
  test("stato chiama GET /api/agent/v1/state con Bearer e inoltra profileId opzionale", async () => {
    const statePayload = {
      versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 10, loved: 2, liked: 3, watched: 4, libreria: 1 },
      righe: [
        { rowId: "r_1", nome: "Sci-fi", ordine: 1, origine: "agente", semi: 2, stato: "accesa" },
      ],
      cura: { versione: 2, operazioni: 1, aggiornataIl: "2026-12-23T10:00:00.000Z" },
      compilata: { il: "2026-12-23T10:05:00.000Z", durataMs: 1200, esito: "ok" },
      segnaliDopo: 1,
    };

    const h = createHarness({ handler: () => jsonResponse(statePayload) });
    const r1 = await h.run("stato");
    expect(r1.data).toEqual(statePayload);
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/state");
    expect(h.calls[0]?.auth).toBe("Bearer tok-segreto-lettore");

    await h.run("stato", { profileId: "p_ani" });
    expect(h.calls[1]?.path).toBe("/api/agent/v1/state?profileId=p_ani");
    assertReadOnlyCalls(h.calls);
  });

  test("semi chiama GET /api/agent/v1/seeds e tronca liste lunghe dichiarandolo", async () => {
    const manySeeds = Array.from({ length: 65 }, (_, i) => ({
      tmdbId: 100 + i,
      titolo: `Titolo ${i + 1}`,
      tipo: "loved",
      sorgente: "agent",
      peso: 4,
      at: "2026-12-20T18:00:00.000Z",
    }));

    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          semi: manySeeds,
        }),
    });

    const res = await h.run("semi");
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/seeds");
    expect(res.data.totale).toBe(65);
    expect(res.data.troncato).toBe(true);
    expect((res.data.semi as unknown[]).length).toBe(50);

    const limited = await h.run("semi", { limit: 3, profileId: "p_1" });
    expect(h.calls[1]?.path).toBe("/api/agent/v1/seeds?profileId=p_1");
    expect(limited.data.troncato).toBe(true);
    expect((limited.data.semi as unknown[]).length).toBe(3);
    assertReadOnlyCalls(h.calls);
  });

  test("righe chiama GET /api/agent/v1/rows e riporta totaleTitoli e troncamento titoli", async () => {
    const titles = Array.from({ length: 22 }, (_, i) => ({
      key: `movie:${i + 1}`,
      tmdbId: i + 1,
      medium: "movie",
      punteggio: 0.5,
      anime: false,
    }));

    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_9" },
          righe: [
            {
              rowId: "r_scifi",
              catalog_id: "yaca_r_scifi_movie",
              nome: "Sci-fi",
              ordine: 1,
              origine: "agente",
              stato: "accesa",
              medium: "movie",
              semi: [603, 27205],
              titoli: titles,
            },
          ],
        }),
    });

    const res = await h.run("righe");
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/rows");
    expect(res.data.totaleRighe).toBe(1);
    expect(res.data.troncato).toBe(false);
    const row = (res.data.righe as Array<Record<string, unknown>>)[0]!;
    expect(row.nome).toBe("Sci-fi");
    expect(row.totaleTitoli).toBe(22);
    expect(row.titoliTroncati).toBe(true);
    expect((row.titoli as unknown[]).length).toBe(15);

    const summaryOnly = await h.run("righe", { maxTitoliPerRiga: 0 });
    const rowSummary = (summaryOnly.data.righe as Array<Record<string, unknown>>)[0]!;
    expect(rowSummary.totaleTitoli).toBe(22);
    expect(rowSummary.titoliTroncati).toBe(true);
    expect(rowSummary.titoli).toEqual([]);
    assertReadOnlyCalls(h.calls);
  });

  test("cura chiama GET /api/agent/v1/cure e restituisce versione e operazioni", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
          profileId: "p_gen",
          versione: 3,
          aggiornataIl: "2026-12-23T12:00:00.000Z",
          operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Preferiti" }],
        }),
    });

    const res = await h.run("cura", { profileId: "p_gen" });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/cure?profileId=p_gen");
    expect(res.data.versione).toBe(3);
    expect(res.data.totaleOperazioni).toBe(1);
    expect(res.data.troncato).toBe(false);
    expect(res.data.operazioni).toEqual([
      { op: "riga.rinomina", rowId: "r_1", nome: "Preferiti" },
    ]);
    assertReadOnlyCalls(h.calls);
  });

  test("spiega chiama POST /api/agent/v1/explain con rowId o semi e rifiuta assenza di entrambi", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
          punteggio: 0.042,
          contributi: [
            {
              tmdbId: 603,
              titolo: "Matrix",
              peso: 1,
              attivazione: 0.05,
              contributo: 0.025,
            },
          ],
        }),
    });

    const bad = await h.run("spiega", { tmdbId: 603 });
    expect(bad.data.status).toBe("error");
    expect(bad.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(0);

    const byRow = await h.run("spiega", {
      tmdbId: 603,
      medium: "movie",
      rowId: "r_scifi",
      profileId: "p_gen",
    });
    expect(byRow.data.punteggio).toBe(0.042);
    expect(h.calls[0]?.method).toBe("POST");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/explain");
    expect(h.calls[0]?.body).toEqual({
      candidato: { tmdbId: 603, medium: "movie" },
      rowId: "r_scifi",
      profileId: "p_gen",
    });
    expect(byRow.data.contributi).toEqual([
      { tmdbId: 603, titolo: "Matrix", peso: 1, attivazione: 0.05, contributo: 0.025 },
    ]);

    await h.run("spiega", { tmdbId: 27205, semi: [603, 1399] });
    expect(h.calls[1]?.body).toEqual({
      candidato: { tmdbId: 27205 },
      semi: [603, 1399],
    });
    assertReadOnlyCalls(h.calls);
  });

  test("vicini chiama GET /api/agent/v1/neighbors con tmdbId, k <= 100 e medium opzionale", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          titoli: [
            { tmdbId: 604, titolo: "Matrix Reloaded", medium: "movie", punteggio: 0.87 },
          ],
        }),
    });

    const res = await h.run("vicini", {
      tmdbId: 603,
      k: 120,
      medium: "movie",
      profileId: "p_1",
    });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe(
      "/api/agent/v1/neighbors?tmdbId=603&k=100&medium=movie&profileId=p_1",
    );
    expect(res.data.totale).toBe(1);
    expect(res.data.troncato).toBe(false);
    expect(res.data.titoli).toEqual([
      { tmdbId: 604, titolo: "Matrix Reloaded", medium: "movie", punteggio: 0.87 },
    ]);
    assertReadOnlyCalls(h.calls);
  });

  test("cerca chiama GET /api/ricerca con tipo, q e limit", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          results: [
            {
              tmdbId: 157336,
              titolo: "Interstellar",
              type: "movie",
              anno: "2014",
              overview: "Descrizione molto lunga che non serve ripetere integralmente...",
            },
          ],
          motivi: ["locale"],
        }),
    });

    const res = await h.run("cerca", { tipo: "titolo", q: "Interstellar", limit: 5 });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/ricerca?tipo=titolo&q=Interstellar&limit=5");
    expect(res.data.totale).toBe(1);
    expect(res.data.troncato).toBe(false);
    expect(res.data.motivi).toEqual(["locale"]);
    expect(res.data.results).toEqual([
      { tmdbId: 157336, titolo: "Interstellar", type: "movie", anno: "2014" },
    ]);
    assertReadOnlyCalls(h.calls);
  });

  test("anteprima chiama POST /api/configurazione/anteprima, limita a 20 card e riporta diagnosi/motivi", async () => {
    const cards25 = Array.from({ length: 25 }, (_, i) => ({
      id: `tt${1000 + i}`,
      titolo: `Film ${i + 1}`,
      title: `Film ${i + 1}`,
      anno: "1995",
      year: "1995",
      poster: `https://cdn.example.com/${i + 1}.jpg`,
      voto: 7.5,
      durata: 110,
      badgeIta: true,
      type: "movie",
    }));

    const h = createHarness({
      handler: (call) => {
        const body = call.body as Record<string, unknown>;
        if (body.prompt) {
          return jsonResponse({
            name: "simili interstellar anno 1990-1999 senza horror",
            type: "movie",
            testo: body.prompt,
            intenti: [{ tipo: "simile_a", valori: ["interstellar"] }],
            queries: [{ strategy: "similar", similar_to: 157336 }],
            motivi: ["anno:1990-1999"],
            cards: cards25,
            total: 25,
          });
        }
        return jsonResponse({
          name: "Preset Thriller",
          type: "movie",
          cards: cards25.slice(0, 2),
          diagnosi: { candidati: 25, entrati: 2, tagliati: { horror: 5 } },
          total: 2,
        });
      },
    });

    const missing = await h.run("anteprima", {});
    expect(missing.data.status).toBe("error");
    expect(missing.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(0);

    const byPrompt = await h.run("anteprima", {
      prompt: "simili interstellar anno 1990-1999 senza horror",
      type: "movie",
      profileId: "p_gen",
    });
    expect(h.calls[0]?.method).toBe("POST");
    expect(h.calls[0]?.path).toBe("/api/configurazione/anteprima");
    expect(h.calls[0]?.body).toEqual({
      prompt: "simili interstellar anno 1990-1999 senza horror",
      type: "movie",
      profileId: "p_gen",
    });
    expect(byPrompt.data.troncato).toBe(true);
    expect(byPrompt.data.total).toBe(25);
    expect((byPrompt.data.cards as unknown[]).length).toBe(20);
    expect(byPrompt.data.intenti).toEqual([{ tipo: "simile_a", valori: ["interstellar"] }]);
    expect(byPrompt.data.motivi).toEqual(["anno:1990-1999"]);
    expect((byPrompt.data.cards as Array<Record<string, unknown>>)[0]).toEqual({
      id: "tt1000",
      titolo: "Film 1",
      anno: "1995",
      poster: "https://cdn.example.com/1.jpg",
      type: "movie",
      voto: 7.5,
      durata: 110,
      badgeIta: true,
    });

    const byId = await h.run("anteprima", { id: "yaca_preset_thriller" });
    expect(h.calls[1]?.body).toEqual({ id: "yaca_preset_thriller" });
    expect(byId.data.diagnosi).toEqual({
      candidati: 25,
      entrati: 2,
      tagliati: { horror: 5 },
    });
    assertReadOnlyCalls(h.calls);
  });
});

describe("plugin film — errori YACA leggibili e mai eccezioni (ticket 03)", () => {
  test.each([
    [400, "richiesta_non_valida", "Parametro errato", 400],
    [401, "non_autenticato", "Token revocato", 401],
    [404, "non_trovato", "Profilo inesistente", 404],
    [500, "non_disponibile", "Errore interno", 503],
    [503, "motore_giu", "Motore non raggiungibile", 503],
  ] as const)(
    "HTTP %d torna status=error con codice %s senza lanciare né esporre il token",
    async (httpStatus, code, message, expectedStatus) => {
      const h = createHarness({
        handler: () => jsonResponse({ error: { code, message } }, httpStatus),
      });

      const res = await h.run("stato");
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe(code);
      expect(res.data.httpStatus).toBe(expectedStatus);
      expect(res.data.message).toBe(message);
      expect(res.text).not.toContain("tok-segreto-lettore");
    },
  );

  test("timeout del client torna status=error code=timeout", async () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      timeoutMs: 25,
      getSecret: () => "tok-timeout",
      fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })) as unknown as typeof fetch,
    });
    const tool = createTools(makeCtx(), { yaca }).find((t) => t.name === "vicini")!;
    const out = await tool.execute("call-t", { tmdbId: 603 }, undefined, undefined, {} as any);
    const data = JSON.parse((out.content[0] as { text: string }).text) as Record<string, unknown>;
    expect(data.status).toBe("error");
    expect(data.code).toBe("timeout");
    expect(data.httpStatus).toBe(503);
  });

  test("segreto mancante, SECRETS_KEY assente, decifratura fallita e instanceId assente", async () => {
    const cases: Array<[PluginSecretReader, string]> = [
      [
        (instanceId, key) => {
          throw new SecretNotSetError(instanceId, key);
        },
        "secret_missing",
      ],
      [
        () => {
          throw new SecretNotConfiguredError();
        },
        "secrets_not_configured",
      ],
      [
        (instanceId, key) => {
          throw new SecretDecryptionError(instanceId, key);
        },
        "secret_decryption_failed",
      ],
    ];

    for (const [getSecret, expectedCode] of cases) {
      const h = createHarness({ getSecret });
      const res = await h.run("righe");
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe(expectedCode);
      expect(h.calls).toHaveLength(0);
    }

    const noInst = createHarness({ ctx: { instanceId: undefined } });
    const res = await noInst.run("stato");
    expect(res.data.status).toBe("error");
    expect(res.data.code).toBe("istanza_mancante");
    expect(noInst.calls).toHaveLength(0);
  });
});
