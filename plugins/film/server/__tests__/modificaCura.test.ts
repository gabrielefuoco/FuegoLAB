import { describe, expect, test } from "bun:test";
import Value from "typebox/value";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  CURA_MAX_OPS,
  CureEditError,
  conSemiMotore,
  type CuraOperazione,
} from "../../shared/cureEditing";
import {
  collectCureRowIds,
  findMissingCureRowIds,
  validateSemiMotoreOps,
} from "../cureValidation";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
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
    timeoutMs: 500,
    fetchImpl,
    getSecret: () => "tok-delta-test",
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

  return { calls, byName, run };
}

function baseLiveRows() {
  return [
    {
      rowId: "r_keep",
      nome: "Da tenere",
      ordine: 1,
      origine: "agente",
      stato: "accesa",
      medium: "movie",
      semi: [603],
      semiChiavi: ["movie:603"],
      titoli: [],
    },
    {
      rowId: "r_edit",
      nome: "Da cambiare",
      ordine: 2,
      origine: "agente",
      stato: "accesa",
      medium: "movie",
      semi: [100, 200],
      semiChiavi: ["movie:100", "movie:200"],
      titoli: [],
    },
    {
      rowId: "r_old",
      nome: "Vecchia agente",
      ordine: 3,
      origine: "agente",
      stato: "accesa",
      medium: "movie",
      semi: [300],
      semiChiavi: ["movie:300"],
      titoli: [],
    },
    {
      rowId: "yaca_abc1234567_movie",
      nome: "Sci-fi motore",
      ordine: 4,
      origine: "motore",
      stato: "accesa",
      medium: "movie",
      semi: [27205, 157336],
      semiChiavi: ["movie:27205", "movie:157336"],
      titoli: [],
    },
    {
      rowId: "yaca_def7654321_series",
      nome: "Serie motore",
      ordine: 5,
      origine: "motore",
      stato: "accesa",
      medium: "series",
      semi: [1399, 1420],
      semiChiavi: ["tv:1399", "tv:1420"],
      titoli: [],
    },
  ];
}

function baseCureOps(): CuraOperazione[] {
  return [
    { op: "riga.aggiungi", rowId: "r_keep", nome: "Da tenere", semi: ["movie:603"] },
    { op: "riga.aggiungi", rowId: "r_edit", nome: "Da cambiare", semi: ["movie:100", "movie:200"] },
    { op: "riga.rinomina", rowId: "r_edit", nome: "Alias vecchio" },
    { op: "riga.aggiungi", rowId: "r_old", nome: "Vecchia agente", semi: ["movie:300"] },
    { op: "riga.sposta", seme: "movie:300", da: "r_old", a: "r_keep" },
    { op: "riga.unisci", righe: ["r_old", "r_keep"], nome: "Unita vecchia" },
    { op: "riga.stato", rowId: "r_old", acceso: true },
    { op: "riga.ordina", ids: ["r_keep", "r_edit", "r_old", "yaca_abc1234567_movie"] },
  ];
}

describe("film-v4/03 — modifica_cura (delta, conflitti, limite, semiMotore)", () => {
  test("delta su cura esistente conserva le righe non toccate e usa expectedVersion server-side", async () => {
    let putBody: Record<string, unknown> | undefined;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 5,
          operazioni: baseCureOps(),
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putBody = call.body as Record<string, unknown>;
        return jsonResponse({
          versione: 6,
          aggiornataIl: "2026-12-25T10:00:00.000Z",
          operazioni: putBody.operazioni,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          id: "ist_delta_1",
          durataMs: 420,
          righe: baseLiveRows(),
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      aggiungiRiga: { rowId: "r_new", nome: "Nuova", semi: ["movie:550"] },
    });

    expect(res.data.status).toBe("ok");
    expect(res.data.ritentativi).toBe(0);
    expect(res.data.curaVersione).toBe(6);
    expect(res.data.istantaneaId).toBeUndefined();
    expect(putBody?.expectedVersion).toBe(5);

    const savedOps = putBody?.operazioni as CuraOperazione[];
    expect(savedOps.some((o) => o.op === "riga.aggiungi" && o.rowId === "r_keep")).toBe(true);
    expect(savedOps.some((o) => o.op === "riga.aggiungi" && o.rowId === "r_edit")).toBe(true);
    expect(savedOps.some((o) => o.op === "riga.aggiungi" && o.rowId === "r_old")).toBe(true);
    expect(
      savedOps.some(
        (o) =>
          o.op === "riga.aggiungi" &&
          o.rowId === "r_new" &&
          o.nome === "Nuova" &&
          o.semi[0] === "movie:550",
      ),
    ).toBe(true);
  });

  test("aggiungiRiga + modificaRiga + rimuoviRiga (agente) + ordina in un unico delta", async () => {
    let putBody: Record<string, unknown> | undefined;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 8, operazioni: baseCureOps() });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putBody = call.body as Record<string, unknown>;
        return jsonResponse({ versione: 9, operazioni: putBody.operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          id: "ist_combo",
          durataMs: 310,
          righe: [
            { rowId: "r_new", nome: "Fresca", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [550], titoli: [] },
            { rowId: "r_edit", nome: "Aggiornata", ordine: 2, origine: "agente", stato: "accesa", medium: "movie", semi: [807], titoli: [] },
            { rowId: "r_keep", nome: "Da tenere", ordine: 3, origine: "agente", stato: "accesa", medium: "movie", semi: [603], titoli: [] },
            { rowId: "yaca_abc1234567_movie", nome: "Sci-fi motore", ordine: 4, origine: "motore", stato: "accesa", medium: "movie", semi: [27205, 157336], titoli: [] },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      aggiungiRiga: { rowId: "r_new", nome: "Fresca", semi: ["movie:550"] },
      modificaRiga: {
        rowId: "r_edit",
        nome: "Aggiornata",
        semi: ["movie:807"],
        acceso: false,
      },
      rimuoviRiga: { rowId: "r_old" },
      ordina: ["r_new", "r_edit", "r_keep", "yaca_abc1234567_movie"],
    });

    expect(res.data.status).toBe("ok");
    expect(res.data.ordineVerificato).toBe(true);
    const ops = putBody?.operazioni as CuraOperazione[];

    // Riga agente aggiunta
    expect(ops).toContainEqual({
      op: "riga.aggiungi",
      rowId: "r_new",
      nome: "Fresca",
      semi: ["movie:550"],
    });

    // Riga agente modificata: aggiorna nome e sostituisce semi direttamente in riga.aggiungi
    expect(ops).toContainEqual({
      op: "riga.aggiungi",
      rowId: "r_edit",
      nome: "Aggiornata",
      semi: ["movie:807"],
    });
    expect(ops.some((o) => o.op === "riga.rinomina" && o.rowId === "r_edit")).toBe(false);
    expect(ops).toContainEqual({ op: "riga.stato", rowId: "r_edit", acceso: false });

    // Riga agente rimossa: spariscono anche macro e op collegate
    expect(
      ops.some(
        (o) =>
          ("rowId" in o && o.rowId === "r_old") ||
          (o.op === "riga.sposta" && (o.da === "r_old" || o.a === "r_old")) ||
          (o.op === "riga.unisci" && o.righe.includes("r_old")),
      ),
    ).toBe(false);

    // Ordine finale aggiornato
    expect(ops).toContainEqual({
      op: "riga.ordina",
      ids: ["r_new", "r_edit", "r_keep", "yaca_abc1234567_movie"],
    });
  });

  test("rimuoviRiga su riga del motore emette riga.stato acceso: false (non cancella)", async () => {
    let putBody: Record<string, unknown> | undefined;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 2, operazioni: baseCureOps() });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putBody = call.body as Record<string, unknown>;
        return jsonResponse({ versione: 3, operazioni: putBody.operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        const afterRows = baseLiveRows().map((r) =>
          r.rowId === "yaca_abc1234567_movie" ? { ...r, stato: "spenta" } : r,
        );
        return jsonResponse({ id: "ist_off", durataMs: 200, righe: afterRows });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      rimuoviRiga: { rowId: "yaca_abc1234567_movie" },
    });

    expect(res.data.status).toBe("ok");
    const ops = putBody?.operazioni as CuraOperazione[];
    expect(ops).toContainEqual({
      op: "riga.stato",
      rowId: "yaca_abc1234567_movie",
      acceso: false,
    });
    expect(ops.some((o) => o.op === "riga.togli" && o.rowId === "yaca_abc1234567_movie")).toBe(
      false,
    );
  });

  test("conflitto_versione: rilegge, riapplica il delta una volta e dichiara ritentativi: 1", async () => {
    let cureReads = 0;
    let putCalls = 0;
    const sentPuts: Array<Record<string, unknown>> = [];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        cureReads += 1;
        if (cureReads === 1) {
          return jsonResponse({
            versione: 3,
            operazioni: [
              { op: "riga.aggiungi", rowId: "r_keep", nome: "Da tenere", semi: ["movie:603"] },
            ],
          });
        }
        // Nel frattempo un altro client ha aggiunto r_other alla versione 4.
        return jsonResponse({
          versione: 4,
          operazioni: [
            { op: "riga.aggiungi", rowId: "r_keep", nome: "Da tenere", semi: ["movie:603"] },
            { op: "riga.aggiungi", rowId: "r_other", nome: "Concorrente", semi: ["movie:999"] },
          ],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          righe: [
            ...baseLiveRows(),
            { rowId: "r_other", nome: "Concorrente", ordine: 6, origine: "agente", stato: "accesa", medium: "movie", semi: [999], semiChiavi: ["movie:999"], titoli: [] },
          ],
        });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putCalls += 1;
        const body = call.body as Record<string, unknown>;
        sentPuts.push(body);
        if (putCalls === 1) {
          return jsonResponse(
            { error: { code: "conflitto_versione", message: "Versione stantia" } },
            409,
          );
        }
        return jsonResponse({ versione: 5, operazioni: body.operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_retry", durataMs: 290, righe: baseLiveRows() });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      aggiungiRiga: { rowId: "r_new", nome: "Mia", semi: ["movie:550"] },
    });

    expect(res.data.status).toBe("ok");
    expect(res.data.ritentativi).toBe(1);
    expect(res.data.curaVersione).toBe(5);
    expect(putCalls).toBe(2);
    expect(sentPuts[0]?.expectedVersion).toBe(3);
    expect(sentPuts[1]?.expectedVersion).toBe(4);

    // La riga aggiunta concorrentemente (`r_other`) viene preservata insieme a `r_new`.
    const retryOps = sentPuts[1]?.operazioni as CuraOperazione[];
    expect(retryOps.some((o) => o.op === "riga.aggiungi" && o.rowId === "r_other")).toBe(true);
    expect(retryOps.some((o) => o.op === "riga.aggiungi" && o.rowId === "r_new")).toBe(true);
  });

  test("conflitto_versione irrecuperabile quando la riga non esiste più nella nuova versione", async () => {
    let readCount = 0;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        readCount += 1;
        return jsonResponse({
          versione: readCount === 1 ? 10 : 11,
          operazioni:
            readCount === 1
              ? [{ op: "riga.aggiungi", rowId: "r_target", nome: "Bersaglio", semi: ["movie:100"] }]
              : [],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          righe:
            readCount === 1
              ? [{ rowId: "r_target", nome: "Bersaglio", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [100], semiChiavi: ["movie:100"], titoli: [] }]
              : [],
        });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse(
          { error: { code: "conflitto_versione", message: "Cura cambiata" } },
          409,
        );
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      modificaRiga: { rowId: "r_target", nome: "Nuovo nome" },
    });

    expect(res.data.status).toBe("error");
    expect(res.data.code).toBe("conflitto_versione");
    expect(res.data.httpStatus).toBe(409);
    expect(res.data.versioneAttuale).toBe(11);
    expect(res.data.ritentativi).toBe(1);
    expect(String(res.data.message)).toContain("11");
    expect(h.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  test("conflitto_versione irrecuperabile quando anche il retry riceve 409", async () => {
    let readCount = 0;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        readCount += 1;
        return jsonResponse({
          versione: readCount === 1 ? 2 : 3,
          operazioni: [
            { op: "riga.aggiungi", rowId: "r_keep", nome: "Da tenere", semi: ["movie:603"] },
          ],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse(
          { error: { code: "conflitto_versione", message: "Conflitto continuo" } },
          409,
        );
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      aggiungiRiga: { rowId: "r_new", nome: "Nuova", semi: ["movie:550"] },
    });

    expect(res.data.status).toBe("error");
    expect(res.data.code).toBe("conflitto_versione");
    expect(res.data.versioneAttuale).toBe(3);
    expect(res.data.ritentativi).toBe(1);
    expect(h.calls.filter((c) => c.method === "PUT")).toHaveLength(2);
    expect(h.calls.some((c) => c.path === "/api/agent/v1/compile")).toBe(false);
  });

  test("rispetta il limite di 60 operazioni con errore leggibile e suggerimento, ma consente sostituzione a 60", async () => {
    const full60: CuraOperazione[] = Array.from({ length: CURA_MAX_OPS }, (_, i) => ({
      op: "riga.aggiungi" as const,
      rowId: `r_${i}`,
      nome: `Riga ${i}`,
      semi: [`movie:${100 + i}`],
    }));

    const hFull = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 1, operazioni: full60 });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 2, operazioni: (call.body as Record<string, unknown>).operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_60", durataMs: 250, righe: baseLiveRows() });
      }
      return jsonResponse({}, 404);
    });

    const over = await hFull.run("modifica_cura", {
      aggiungiRiga: { rowId: "r_overflow", nome: "Oltre", semi: ["movie:999"] },
    });
    expect(over.data.status).toBe("error");
    expect(over.data.code).toBe("limite_operazioni");
    expect(over.data.limite).toBe(60);
    expect(String(over.data.message)).toMatch(/61\/60/);
    expect(String(over.data.hint)).toMatch(/rimuovi/i);
    expect(hFull.calls.some((c) => c.method === "PUT")).toBe(false);

    // A 60 operazioni, rimuovere r_0 e aggiungerne una nuova nello stesso delta resta a 60.
    const swap = await hFull.run("modifica_cura", {
      aggiungiRiga: { rowId: "r_swap", nome: "Scambio", semi: ["movie:999"] },
      rimuoviRiga: { rowId: "r_0" },
    });
    expect(swap.data.status).toBe("ok");
    expect(hFull.calls.some((c) => c.method === "PUT")).toBe(true);
  });

  test("cura.svuota è rifiutato su modifica_cura e resta solo su scrivi_cura", async () => {
    const h = createHarness(() => jsonResponse({}, 500));
    const res = await h.run("modifica_cura", {
      operazioni: [{ op: "cura.svuota" }],
    });
    expect(res.data.status).toBe("error");
    expect(res.data.code).toBe("richiesta_non_valida");
    expect(String(res.data.message)).toMatch(/scrivi_cura/);
    expect(h.calls).toHaveLength(0);
  });

  test("modificaRiga con semi su riga motore genera riga.semiMotore (solo chiavi tipizzate) e rifiuta numeri nudi", async () => {
    let putBody: Record<string, unknown> | undefined;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 4, operazioni: [] });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putBody = call.body as Record<string, unknown>;
        return jsonResponse({ versione: 5, operazioni: putBody.operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_sm", durataMs: 250, righe: baseLiveRows() });
      }
      return jsonResponse({}, 404);
    });

    const bad = await h.run("modifica_cura", {
      modificaRiga: {
        rowId: "yaca_abc1234567_movie",
        semi: [27205, 603],
      },
    });
    expect(bad.data.status).toBe("error");
    expect(bad.data.code).toBe("richiesta_non_valida");
    expect(String(bad.data.message)).toMatch(/tipizzate/i);
    expect(h.calls.some((c) => c.method === "PUT")).toBe(false);

    const ok = await h.run("modifica_cura", {
      modificaRiga: {
        rowId: "yaca_abc1234567_movie",
        semi: ["movie:27205", "movie:603"],
      },
    });
    expect(ok.data.status).toBe("ok");
    expect(putBody?.operazioni).toEqual([
      {
        op: "riga.semiMotore",
        rowId: "yaca_abc1234567_movie",
        aggiungi: ["movie:603"],
        togli: ["movie:157336"],
      },
    ]);
  });

  test("riga.semiMotore: schema, operazioni grezze, rifiuto su righe agente e conSemiMotore", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 1, operazioni: [] });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 2,
          operazioni: (call.body as Record<string, unknown>).operazioni,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_raw_sm", durataMs: 220, righe: baseLiveRows() });
      }
      return jsonResponse({}, 404);
    });

    const tool = h.byName.get("modifica_cura")!;
    expect(
      Value.Check(tool.parameters, {
        operazioni: [
          {
            op: "riga.semiMotore",
            rowId: "yaca_def7654321_series",
            aggiungi: ["tv:603"],
            togli: ["tv:1420"],
          },
        ],
      }),
    ).toBe(true);
    expect(
      Value.Check(tool.parameters, {
        operazioni: [
          {
            op: "riga.semiMotore",
            rowId: "yaca_def7654321_series",
            aggiungi: [603],
          },
        ],
      }),
    ).toBe(false);

    // Rifiuta riga dell'agente
    const onAgent = await h.run("modifica_cura", {
      operazioni: [
        {
          op: "riga.semiMotore",
          rowId: "r_keep",
          aggiungi: ["movie:550"],
        },
      ],
    });
    expect(onAgent.data.status).toBe("error");
    expect(onAgent.data.code).toBe("richiesta_non_valida");
    expect(String(onAgent.data.hint)).toMatch(/riga\.semi/);
    expect(h.calls.some((c) => c.method === "PUT")).toBe(false);

    // Accetta riga del motore
    const onEngine = await h.run("modifica_cura", {
      operazioni: [
        {
          op: "riga.semiMotore",
          rowId: "yaca_def7654321_series",
          aggiungi: ["tv:1396"],
          togli: ["tv:1420"],
        },
      ],
    });
    expect(onEngine.data.status).toBe("ok");

    // Helper condiviso conSemiMotore
    const edited = conSemiMotore(
      [{ op: "riga.semiMotore", rowId: "yaca_abc1234567_movie", aggiungi: ["movie:1"] }],
      "yaca_abc1234567_movie",
      { aggiungi: ["movie:603"], togli: ["movie:157336"] },
    );
    expect(edited).toEqual([
      {
        op: "riga.semiMotore",
        rowId: "yaca_abc1234567_movie",
        aggiungi: ["movie:603"],
        togli: ["movie:157336"],
      },
    ]);
    expect(() =>
      conSemiMotore([], "yaca_abc1234567_movie", { aggiungi: ["603"] }),
    ).toThrow(CureEditError);
    expect(() => conSemiMotore([], "yaca_abc1234567_movie", {})).toThrow(CureEditError);
  });

  test("pre-validazione copre riga.unisci, riga.sposta, riga.separa, riga.semi, riga.semiMotore e riga.togli", () => {
    const ops = [
      { op: "riga.unisci", righe: ["r_ok", "r_missing_unisci"], nome: "Mix" },
      { op: "riga.sposta", seme: "movie:1", da: "r_missing_da", a: "r_missing_a" },
      { op: "riga.separa", rowId: "r_missing_sep", nome: "Nuova", semi: ["movie:1"] },
      { op: "riga.semi", rowId: "r_missing_semi", aggiungi: ["movie:2"] },
      { op: "riga.semiMotore", rowId: "r_missing_sm", aggiungi: ["movie:3"] },
      { op: "riga.togli", rowId: "r_missing_togli" },
    ];

    const collected = collectCureRowIds(ops);
    expect(collected.referenced).toEqual([
      "r_ok",
      "r_missing_unisci",
      "r_missing_da",
      "r_missing_a",
      "r_missing_sep",
      "r_missing_semi",
      "r_missing_sm",
      "r_missing_togli",
    ]);

    const missing = findMissingCureRowIds(ops, new Set(["r_ok"]));
    expect(missing?.code).toBe("row_id_non_trovato");
    expect(missing?.missingRowIds).toEqual([
      "r_missing_unisci",
      "r_missing_da",
      "r_missing_a",
      "r_missing_sep",
      "r_missing_semi",
      "r_missing_sm",
      "r_missing_togli",
    ]);

    const liveById = new Map<string, Record<string, unknown>>([
      ["r_agent", { origine: "agente" }],
      ["yaca_mot", { origine: "motore" }],
    ]);
    expect(
      validateSemiMotoreOps(
        [{ op: "riga.semiMotore", rowId: "yaca_mot", aggiungi: [603] }],
        liveById,
      )?.code,
    ).toBe("richiesta_non_valida");
    expect(
      validateSemiMotoreOps(
        [{ op: "riga.semiMotore", rowId: "r_agent", aggiungi: ["movie:603"] }],
        liveById,
      )?.code,
    ).toBe("richiesta_non_valida");
    expect(
      validateSemiMotoreOps(
        [{ op: "riga.semiMotore", rowId: "yaca_mot", aggiungi: ["movie:603"] }],
        liveById,
      ),
    ).toBeNull();
  });

  test("skill curatela indica modifica_cura per i ritocchi, scrivi_cura per riscritture e riga.semiMotore disponibile", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("modifica_cura");
    expect(curatela).toContain("riga.semiMotore");
    expect(curatela).toMatch(/scrivi_cura/i);
    expect(curatela).toMatch(/Riscrittura completa/i);
    expect(curatela).not.toMatch(/YACA non permette `riga\.semi` su righe del motore/);
  });

  test("modifica_cura omette array vuoti aggiungi/togli ereditati da GET /cure per riga.semiMotore", async () => {
    let putBody: Record<string, unknown> | undefined;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 5,
          operazioni: [
            ...baseCureOps(),
            {
              op: "riga.semiMotore",
              rowId: "yaca_abc1234567_movie",
              aggiungi: ["movie:155"],
              togli: [],
            },
          ],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putBody = call.body as Record<string, unknown>;
        return jsonResponse({ versione: 6, operazioni: putBody.operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_sanitized", durataMs: 100, righe: baseLiveRows() });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      modificaRiga: { rowId: "r_keep", nome: "Nuovo nome" },
    });
    expect(res.data.status).toBe("ok");
    const ops = putBody?.operazioni as Array<Record<string, unknown>>;
    const semiMotoreOp = ops.find((o) => o.op === "riga.semiMotore");
    expect(semiMotoreOp).toEqual({
      op: "riga.semiMotore",
      rowId: "yaca_abc1234567_movie",
      aggiungi: ["movie:155"],
    });
    expect("togli" in (semiMotoreOp ?? {})).toBe(false);
  });

  test("film-v5/05 — distingue righeModificateDalDelta (2) da righeCambiateCompilazione (7) senza righeCambiate ambiguo", async () => {
    const beforeRows = [
      ...baseLiveRows(),
      {
        rowId: "yaca_extra1_movie",
        nome: "Extra 1",
        ordine: 6,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [11],
        titoli: [{ tmdbId: 11, titolo: "Prima" }],
      },
      {
        rowId: "yaca_extra2_movie",
        nome: "Extra 2",
        ordine: 7,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [22],
        titoli: [{ tmdbId: 22, titolo: "Prima" }],
      },
    ];
    // Dopo /compile cambiano tutte e 7 le righe (es. nuovi segnali / rigenerazioni).
    const afterRows = [
      { ...beforeRows[0]!, nome: "Da tenere", totaleTitoli: 5 },
      { ...beforeRows[1]!, nome: "Rinominata", semi: [807], semiChiavi: ["movie:807"], totaleTitoli: 4 },
      { ...beforeRows[2]!, totaleTitoli: 3 },
      { ...beforeRows[3]!, totaleTitoli: 6 },
      { ...beforeRows[4]!, totaleTitoli: 7 },
      { ...beforeRows[5]!, totaleTitoli: 8 },
      { ...beforeRows[6]!, totaleTitoli: 9 },
      {
        rowId: "r_new",
        nome: "Nuova",
        ordine: 8,
        origine: "agente",
        stato: "accesa",
        medium: "movie",
        semi: [550],
        semiChiavi: ["movie:550"],
        titoli: [{ tmdbId: 550, titolo: "Fight Club" }],
      },
    ];
    // Rimuovo r_extra2 per ottenere esattamente 7 righe cambiate (1 aggiunta + 6 modificate? No: 8 - 1 invariata = 7).
    const compileRows = afterRows.map((row, idx) =>
      idx === 0 ? { ...beforeRows[0]! } : row,
    );

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 5, operazioni: baseCureOps() });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 6,
          operazioni: (call.body as Record<string, unknown>).operazioni,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_v5_05", durataMs: 300, righe: compileRows });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      aggiungiRiga: { rowId: "r_new", nome: "Nuova", semi: ["movie:550"] },
      modificaRiga: { rowId: "r_edit", nome: "Rinominata", semi: ["movie:807"] },
    });

    expect(res.data.status).toBe("ok");
    expect(res.data.righeCambiate).toBeUndefined();
    expect(res.data.righeModificateDalDelta).toEqual([
      { rowId: "r_new", nome: "Nuova", modifiche: ["aggiunta"] },
      { rowId: "r_edit", nome: "Rinominata", modifiche: ["rinomina", "semi"] },
    ]);
    const compChanged = res.data.righeCambiateCompilazione as Array<Record<string, unknown>>;
    expect(compChanged).toHaveLength(7);
    // Nel modo compatto non include i titoli completi.
    expect(compChanged.every((row) => !("titoli" in row))).toBe(true);

    // Descrizione tool e skill curatela distinguono le due liste.
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    const toolDesc = h.byName.get("modifica_cura")!.description;
    expect(toolDesc).toContain("righeModificateDalDelta");
    expect(toolDesc).toContain("righeCambiateCompilazione");
    expect(toolDesc).toMatch(/riporta all'utente solo le righeModificateDalDelta/i);
    expect(curatela).toContain("righeModificateDalDelta");
    expect(curatela).toContain("righeCambiateCompilazione");
    expect(curatela).toMatch(/Riporta all'utente solo le `righeModificateDalDelta`/i);
  });

  test("film-v5/05 — solo ordine produce modifiche: ['ordine'] coerente", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 2, operazioni: baseCureOps() });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 3,
          operazioni: (call.body as Record<string, unknown>).operazioni,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          id: "ist_ord",
          durataMs: 120,
          righe: [
            { ...baseLiveRows()[1]!, ordine: 1 },
            { ...baseLiveRows()[0]!, ordine: 2 },
            { ...baseLiveRows()[2]!, ordine: 3 },
            { ...baseLiveRows()[3]!, ordine: 4 },
            { ...baseLiveRows()[4]!, ordine: 5 },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      ordina: ["r_edit", "r_keep"],
    });

    expect(res.data.status).toBe("ok");
    expect(res.data.righeModificateDalDelta).toEqual([
      { rowId: "r_edit", nome: "Da cambiare", modifiche: ["ordine"] },
      { rowId: "r_keep", nome: "Da tenere", modifiche: ["ordine"] },
    ]);
    expect(res.data.righeCambiateCompilazione).toHaveLength(2);
    expect(res.data.righeCambiate).toBeUndefined();
  });

  test("film-v5/05 — completo: true include sia righeModificateDalDelta sia righeCambiateCompilazione", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 2, operazioni: baseCureOps() });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: baseLiveRows() });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 3,
          operazioni: (call.body as Record<string, unknown>).operazioni,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          id: "ist_full",
          durataMs: 250,
          righe: [
            {
              ...baseLiveRows()[0]!,
              nome: "Tenuta rinominata",
              titoli: [{ tmdbId: 603, titolo: "The Matrix" }],
            },
            {
              ...baseLiveRows()[1]!,
              titoli: [{ tmdbId: 100, titolo: "Altro" }],
            },
            ...baseLiveRows().slice(2),
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      modificaRiga: { rowId: "r_keep", nome: "Tenuta rinominata" },
      completo: true,
    });

    expect(res.data.status).toBe("ok");
    expect(res.data.righeModificateDalDelta).toEqual([
      { rowId: "r_keep", nome: "Tenuta rinominata", modifiche: ["rinomina"] },
    ]);
    const compChanged = res.data.righeCambiateCompilazione as Array<Record<string, unknown>>;
    expect(compChanged).toHaveLength(2);
    expect(compChanged.map((r) => r.rowId)).toEqual(["r_keep", "r_edit"]);
    const compilazione = res.data.compilazione as { righe: Array<{ titoli: unknown[] }> };
    expect(compilazione.righe[0]?.titoli).toHaveLength(1);
    expect(res.data.righeCambiate).toBeUndefined();
  });
});
