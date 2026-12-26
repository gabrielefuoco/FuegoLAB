import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  DEFAULT_YACA_GRAPH_CONCURRENCY,
  DEFAULT_YACA_GRAPH_TIMEOUT_MS,
  DEFAULT_YACA_TIMEOUT_MS,
  createYacaClient,
} from "../index";
import {
  findDuplicateSeedConflicts,
  formatDuplicateSeedConflicts,
  replaceRowIdsWithNames,
  translateYacaCureError,
} from "../errorTranslation";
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

function createHarness(options: {
  handler: (call: RecordedCall, init?: RequestInit) => Response | Promise<Response>;
  timeoutMs?: number;
  graphTimeoutMs?: number;
  graphConcurrency?: number;
}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body,
    };
    calls.push(call);
    return options.handler(call, init);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: options.timeoutMs,
    graphTimeoutMs: options.graphTimeoutMs,
    graphConcurrency: options.graphConcurrency,
    fetchImpl,
    getSecret: () => "tok-test-errori",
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
    return {
      text,
      data: JSON.parse(text) as Record<string, unknown>,
    };
  };

  return { calls, run, yaca };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("ticket 06 — traduzione errori 400 di YACA con id generati", () => {
  test("seme in due righe con rowId espliciti usa i nomi delle righe e segnala tutti i conflitti", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse(
            {
              error: {
                code: "cura_non_valida",
                message: "Il seme tv:35935 è presente in due righe: r_a e r_b",
              },
            },
            400,
          );
        }
        return jsonResponse({});
      },
    });

    const out = await h.run("scrivi_cura", {
      operazioni: [
        {
          op: "riga.aggiungi",
          rowId: "r_a",
          nome: "Isekai · Reincarnazione",
          semi: ["tv:35935", "tv:101", "movie:55"],
        },
        {
          op: "riga.aggiungi",
          rowId: "r_b",
          nome: "Anime · Avventura",
          semi: ["tv:35935", "tv:101", "tv:202"],
        },
      ],
    });

    expect(out.data.status).toBe("error");
    expect(out.data.httpStatus).toBe(400);
    expect(out.data.code).toBe("cura_non_valida");
    expect(out.data.message).toBe(
      'Il seme tv:35935 è in due righe: "Isekai · Reincarnazione" e "Anime · Avventura". Il seme tv:101 è in due righe: "Isekai · Reincarnazione" e "Anime · Avventura"',
    );
    expect(out.data.conflitti).toEqual([
      {
        seme: "tv:35935",
        righe: ["Isekai · Reincarnazione", "Anime · Avventura"],
      },
      {
        seme: "tv:101",
        righe: ["Isekai · Reincarnazione", "Anime · Avventura"],
      },
    ]);
  });

  test("seme in due righe funziona anche quando riga.aggiungi omette rowId (id generati da YACA)", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse(
            {
              error: {
                code: "seme_duplicato",
                message: "seme presente in due righe (r_auto_1, r_auto_2)",
              },
            },
            400,
          );
        }
        return jsonResponse({});
      },
    });

    const out = await h.run("scrivi_cura", {
      operazioni: [
        {
          op: "riga.aggiungi",
          nome: "Isekai · Reincarnazione",
          semi: ["tv:35935"],
        },
        {
          op: "riga.aggiungi",
          nome: "Anime · Avventura",
          semi: ["tv:35935"],
        },
      ],
    });

    expect(out.data.status).toBe("error");
    expect(out.data.message).toBe(
      'Il seme tv:35935 è in due righe: "Isekai · Reincarnazione" e "Anime · Avventura"',
    );
  });

  test("formatta correttamente un conflitto su 3 righe", () => {
    const conflicts = findDuplicateSeedConflicts([
      { op: "riga.aggiungi", nome: "Prima", semi: ["tv:1"] },
      { op: "riga.aggiungi", nome: "Seconda", semi: ["tv:1"] },
      { op: "riga.aggiungi", nome: "Terza", semi: ["tv:1"] },
    ]);
    expect(formatDuplicateSeedConflicts(conflicts)).toBe(
      'Il seme tv:1 è in 3 righe: "Prima", "Seconda" e "Terza"',
    );
  });

  test("traduce altri 400 di YACA su riga.ordina, riga.unisci e riga.rinomina citando i nomi", async () => {
    const liveRows = [
      { rowId: "r_scifi", nome: "Sci-Fi Classici", ordine: 1 },
      { rowId: "r_noir", nome: "Noir Metropolitani", ordine: 2 },
    ];

    // riga.ordina
    const hOrdina = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: liveRows });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse(
            {
              error: {
                code: "cura_non_valida",
                message: "riga.ordina contiene r_noir prima di r_scifi non valido",
              },
            },
            400,
          );
        }
        return jsonResponse({});
      },
    });
    const outOrdina = await hOrdina.run("scrivi_cura", {
      operazioni: [{ op: "riga.ordina", ids: ["r_noir", "r_scifi"] }],
    });
    expect(outOrdina.data.status).toBe("error");
    expect(outOrdina.data.message).toBe(
      'riga.ordina contiene "Noir Metropolitani" (r_noir) prima di "Sci-Fi Classici" (r_scifi) non valido',
    );

    // riga.rinomina
    const hRinomina = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({ righe: liveRows });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse(
            {
              error: {
                code: "cura_non_valida",
                message: "Impossibile rinominare r_scifi: nome duplicato",
              },
            },
            400,
          );
        }
        return jsonResponse({});
      },
    });
    const outRinomina = await hRinomina.run("scrivi_cura", {
      operazioni: [{ op: "riga.rinomina", rowId: "r_scifi", nome: "Noir Metropolitani" }],
    });
    expect(outRinomina.data.message).toBe(
      'Impossibile rinominare "Sci-Fi Classici" (r_scifi): nome duplicato',
    );

    // riga.unisci (unit test diretto con nomi noti)
    const translatedUnisci = translateYacaCureError(
      {
        code: "cura_non_valida",
        status: 400,
        message: "Impossibile unire r_scifi e r_noir: medium incompatibili",
      },
      [{ op: "riga.unisci", righe: ["r_scifi", "r_noir"], nome: "Mix" }],
      new Map([
        ["r_scifi", { nome: "Sci-Fi Classici" }],
        ["r_noir", { nome: "Noir Metropolitani" }],
      ]),
    );
    expect(translatedUnisci.translated).toBe(true);
    expect(translatedUnisci.message).toBe(
      'Impossibile unire "Sci-Fi Classici" (r_scifi) e "Noir Metropolitani" (r_noir): medium incompatibili',
    );
  });

  test("replaceRowIdsWithNames evita doppio incapsulamento e sostituzioni parziali", () => {
    const names = new Map([
      ["r_1", "Uno"],
      ["r_10", "Dieci"],
    ]);
    expect(replaceRowIdsWithNames('Riga "Uno" (r_1) e r_10 non valide', names)).toBe(
      'Riga "Uno" (r_1) e "Dieci" (r_10) non valide',
    );
  });
});

describe("ticket 06 — vicini e spiega: timeout 30 s e concorrenza limitata", () => {
  test("le costanti di default usano 30 s per il grafo (non 10 s) e limitano la concorrenza", () => {
    expect(DEFAULT_YACA_TIMEOUT_MS).toBe(10_000);
    expect(DEFAULT_YACA_GRAPH_TIMEOUT_MS).toBe(30_000);
    expect(DEFAULT_YACA_GRAPH_CONCURRENCY).toBeGreaterThanOrEqual(1);
    expect(DEFAULT_YACA_GRAPH_CONCURRENCY).toBeLessThanOrEqual(2);
  });

  test("vicini e spiega usano graphTimeoutMs indipendente dal timeout standard", async () => {
    const h = createHarness({
      timeoutMs: 20,
      graphTimeoutMs: 120,
      handler: async (call, init) => {
        // Simula una risposta più lenta di timeoutMs (20 ms) ma entro graphTimeoutMs (120 ms).
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 45);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
        if (call.path.startsWith("/api/agent/v1/neighbors")) {
          return jsonResponse({ titoli: [{ tmdbId: 603, titolo: "Matrix", punteggio: 0.9 }] });
        }
        return jsonResponse({ punteggio: 0.8, contributi: [] });
      },
    });

    const [viciniRes, spiegaRes] = await Promise.all([
      h.run("vicini", { tmdbId: 603, k: 5 }),
      h.run("spiega", { tmdbId: 603, semi: [550] }),
    ]);

    expect(viciniRes.data.status).not.toBe("error");
    expect(viciniRes.data.totale).toBe(1);
    expect(spiegaRes.data.status).not.toBe("error");
    expect(spiegaRes.data.punteggio).toBe(0.8);
  });

  test("vicini e spiega restituiscono 503 timeout se superano graphTimeoutMs", async () => {
    const h = createHarness({
      graphTimeoutMs: 30,
      handler: (_call, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    });

    const viciniRes = await h.run("vicini", { tmdbId: 603 });
    expect(viciniRes.data.status).toBe("error");
    expect(viciniRes.data.code).toBe("timeout");
    expect(viciniRes.data.httpStatus).toBe(503);

    const spiegaRes = await h.run("spiega", { tmdbId: 603, semi: [550] });
    expect(spiegaRes.data.status).toBe("error");
    expect(spiegaRes.data.code).toBe("timeout");
    expect(spiegaRes.data.httpStatus).toBe(503);
  });

  test("5 vicini in parallelo rispettano il tetto di concorrenza e non vanno in 503 timeout", async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    const h = createHarness({
      graphTimeoutMs: 70,
      graphConcurrency: 2,
      handler: async (call, init) => {
        inFlight++;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        try {
          // Con 5 chiamate da 40 ms ciascuna e concorrenza 2 servono ~120 ms totali:
          // se il timeout partisse prima della coda le ultime andrebbero in 503 timeout.
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 40);
            init?.signal?.addEventListener("abort", () => {
              clearTimeout(timer);
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
          const id = new URL(call.path, "https://yaca.test").searchParams.get("tmdbId");
          return jsonResponse({ titoli: [{ tmdbId: Number(id), titolo: `Titolo ${id}` }] });
        } finally {
          inFlight--;
        }
      },
    });

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((tmdbId) => h.run("vicini", { tmdbId, k: 5 })),
    );

    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(maxInFlight).toBeGreaterThanOrEqual(1);
    for (const [idx, res] of results.entries()) {
      expect(res.data.status).not.toBe("error");
      expect(res.data.titoli).toEqual([{ tmdbId: idx + 1, titolo: `Titolo ${idx + 1}` }]);
    }
    expect(h.calls).toHaveLength(5);
    await delay(0);
  });
});
