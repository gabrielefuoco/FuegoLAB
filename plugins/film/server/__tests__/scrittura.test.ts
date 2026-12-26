import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createYacaClient,
} from "../index";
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

function makeTitles(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    key: `movie:${100 + i}`,
    tmdbId: 100 + i,
    medium: "movie",
    punteggio: 0.7,
    anime: false,
  }));
}

function createHarness(options: {
  handler: (call: RecordedCall) => Response | Promise<Response>;
  compileRetryDelaysMs?: readonly number[];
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
    return options.handler(call);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 500,
    fetchImpl,
    getSecret: () => "tok-scrittura-test",
  });

  const tools = createTools(makeCtx(), {
    yaca,
    compileRetryDelaysMs: options.compileRetryDelaysMs ?? [0, 0],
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

function createRoutesHarness(handler: (call: RecordedCall) => Response | Promise<Response>) {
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

  const app = createFilmBackendApp({
    getSecret: () => "tok-panel-test",
    resolveInstance: () => "inst-film-1",
    yaca: { baseUrl: "https://yaca.test", fetchImpl },
  });

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    c.set("user", {
      id: "user-1",
      name: "Utente",
      email: "user-1@example.com",
      emailVerified: true,
      accentColor: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await next();
  });
  app.mountRoutes(api);

  return { calls, api };
}

describe("film-v3/02 — risposte compatte di default e completo: true", () => {
  test("scrivi_cura restituisce delta compatto senza titoli di default e forma intera con completo: true", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            righe: [
              {
                rowId: "r_a",
                nome: "Vecchio",
                ordine: 1,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [603],
                titoli: makeTitles(12),
              },
              {
                rowId: "r_b",
                nome: "Stabile",
                ordine: 2,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [10],
                titoli: makeTitles(18),
              },
            ],
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
            versione: 7,
            aggiornataIl: "2026-12-24T12:00:00.000Z",
            operazioni: [{ op: "riga.rinomina", rowId: "r_a", nome: "Nuovo" }],
          });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
            id: "ist_2",
            creataIl: "2026-12-24T12:00:02.000Z",
            durataMs: 910,
            segnaliDopo: 0,
            righe: [
              {
                rowId: "r_a",
                nome: "Nuovo",
                ordine: 1,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [603],
                titoli: makeTitles(20),
              },
              {
                rowId: "r_b",
                nome: "Stabile",
                ordine: 2,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [10],
                titoli: makeTitles(18),
              },
            ],
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const compact = await h.run("scrivi_cura", {
      operazioni: [{ op: "riga.rinomina", rowId: "r_a", nome: "Nuovo" }],
      expectedVersion: 6,
    });
    expect(compact.data).toMatchObject({
      status: "ok",
      esito: "ok",
      curaVersione: 7,
      durataMs: 910,
      segnaliDopo: 0,
      tentativi: 1,
      totaleRighe: 2,
    });
    expect(compact.data.istantaneaId).toBeUndefined();
    expect(compact.data.righeCambiate).toEqual([
      {
        rowId: "r_a",
        nome: "Nuovo",
        ordine: 1,
        origine: "agente",
        stato: "accesa",
        medium: "movie",
        semi: 1,
        totaleTitoli: 20,
        azione: "modificata",
      },
    ]);
    expect((compact.data.cura as Record<string, unknown>).operazioni).toBeUndefined();
    expect(compact.text).not.toContain("punteggio");

    const full = await h.run("scrivi_cura", {
      operazioni: [{ op: "riga.rinomina", rowId: "r_a", nome: "Nuovo" }],
      expectedVersion: 6,
      completo: true,
    });
    const fullComp = full.data.compilazione as Record<string, unknown>;
    const fullRows = fullComp.righe as Array<Record<string, unknown>>;
    expect(full.data.status).toBe("ok");
    expect((full.data.cura as Record<string, unknown>).operazioni).toHaveLength(1);
    expect(fullComp.id).toBe("ist_2");
    expect((fullRows[0]!.titoli as unknown[]).length).toBe(15);
    expect(fullRows[0]!.titoliTroncati).toBe(true);
  });

  test("compila è compatto di default e intero con completo: true", async () => {
    const compilePayload = {
      versioni: { artefatto: "a1", ricetta: "r1" },
      id: "ist_42",
      creataIl: "2026-12-24T12:10:00.000Z",
      durataMs: 740,
      segnaliDopo: 0,
      righe: [
        {
          rowId: "r_1",
          nome: "Thriller",
          ordine: 1,
          origine: "agente",
          stato: "accesa",
          medium: "movie",
          semi: [807, 550],
          titoli: makeTitles(20),
        },
      ],
    };

    const h = createHarness({ handler: () => jsonResponse(compilePayload) });

    const compact = await h.run("compila", {});
    expect(compact.data).toMatchObject({
      esito: "ok",
      durataMs: 740,
      segnaliDopo: 0,
      totaleRighe: 1,
    });
    expect(compact.data.istantaneaId).toBeUndefined();
    const compactRow = (compact.data.righe as Array<Record<string, unknown>>)[0]!;
    expect(compactRow).toEqual({
      rowId: "r_1",
      nome: "Thriller",
      ordine: 1,
      origine: "agente",
      stato: "accesa",
      medium: "movie",
      semi: 2,
      totaleTitoli: 20,
    });
    expect(compactRow.titoli).toBeUndefined();

    const full = await h.run("compila", { completo: true });
    expect(full.data.id).toBe("ist_42");
    const fullRow = (full.data.righe as Array<Record<string, unknown>>)[0]!;
    expect((fullRow.titoli as unknown[]).length).toBe(15);
  });

  test("attiva_catalogo e ordina_cataloghi sono compatti di default e interi con completo: true", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/profilo/cataloghi") {
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            configVersion: "v1",
            gruppi: {
              tutti: [
                { id: "c_a", nome: "A", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 1 },
                { id: "c_b", nome: "B", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 2 },
              ],
            },
          });
        }
        if (call.path === "/api/profilo/cataloghi/attiva") {
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            id: "c_a",
            attivo: true,
            attivi: ["c_a", "c_b"],
            cataloghi: [
              { id: "c_a", ordine: 0 },
              { id: "c_b", ordine: 1 },
            ],
            configVersion: "v2",
            manifestChanged: true,
          });
        }
        if (call.path === "/api/profilo/cataloghi/ordine") {
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            attivi: ["c_b", "c_a"],
            cataloghi: [
              { id: "c_b", ordine: 0 },
              { id: "c_a", ordine: 1 },
            ],
            configVersion: "v3",
            manifestChanged: true,
          });
        }
        return jsonResponse({
          id: "ist_cat",
          creataIl: "2026-12-24T12:20:00.000Z",
          durataMs: 500,
          segnaliDopo: 0,
          righe: [
            {
              rowId: "c_a",
              nome: "A",
              ordine: 1,
              origine: "motore",
              stato: "accesa",
              medium: "movie",
              semi: [],
              titoli: makeTitles(18),
            },
          ],
        });
      },
    });

    const toggleCompact = await h.run("attiva_catalogo", { id: "c_a", attivo: true });
    expect(toggleCompact.data).toMatchObject({
      status: "ok",
      esito: "ok",
      durataMs: 500,
      segnaliDopo: 0,
      totaleRighe: 1,
    });
    expect(toggleCompact.data.istantaneaId).toBeUndefined();
    expect((toggleCompact.data.catalogo as Record<string, unknown>).cataloghi).toBeUndefined();
    expect((toggleCompact.data.righe as Array<Record<string, unknown>>)[0]!.titoli).toBeUndefined();

    const toggleFull = await h.run("attiva_catalogo", {
      id: "c_a",
      attivo: true,
      completo: true,
    });
    expect((toggleFull.data.catalogo as Record<string, unknown>).cataloghi).toHaveLength(2);
    const toggleCompRows = (
      (toggleFull.data.compilazione as Record<string, unknown>).righe as Array<Record<string, unknown>>
    );
    expect((toggleCompRows[0]!.titoli as unknown[]).length).toBe(15);

    const orderCompact = await h.run("ordina_cataloghi", { ids: ["c_b", "c_a"] });
    expect(orderCompact.data.status).toBe("ok");
    expect((orderCompact.data.catalogo as Record<string, unknown>).cataloghi).toBeUndefined();
    expect((orderCompact.data.righe as Array<Record<string, unknown>>)[0]!.titoli).toBeUndefined();

    const orderFull = await h.run("ordina_cataloghi", {
      ids: ["c_b", "c_a"],
      completo: true,
    });
    expect((orderFull.data.catalogo as Record<string, unknown>).cataloghi).toHaveLength(2);
    const orderCompRows = (
      (orderFull.data.compilazione as Record<string, unknown>).righe as Array<Record<string, unknown>>
    );
    expect((orderCompRows[0]!.titoli as unknown[]).length).toBe(15);
  });
});

describe("film-v3/03 — batch cataloghi, compila: false, ordine parziale e retry 409", () => {
  test("attiva_catalogo con più voci esegue una sola POST /compile", async () => {
    const attivi = new Set<string>();
    const h = createHarness({
      handler: (call) => {
        if (call.path === "/api/profilo/cataloghi/attiva") {
          const body = call.body as { id: string; attivo: boolean };
          if (body.attivo) attivi.add(body.id);
          else attivi.delete(body.id);
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            id: body.id,
            attivo: body.attivo,
            attivi: [...attivi],
            configVersion: "v_batch",
            manifestChanged: true,
          });
        }
        if (call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "ist_batch", durataMs: 600, righe: [] });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("attiva_catalogo", {
      voci: [
        { id: "cat_1", attivo: true },
        { id: "cat_2", attivo: true },
        { id: "cat_3", attivo: false },
      ],
    });
    expect(res.data.status).toBe("ok");
    expect(res.data.istantaneaId).toBeUndefined();
    expect(res.data.durataMs).toBe(600);
    expect(h.calls.filter((c) => c.path === "/api/profilo/cataloghi/attiva")).toHaveLength(3);
    expect(h.calls.filter((c) => c.path === "/api/agent/v1/compile")).toHaveLength(1);
    expect((res.data.catalogo as Record<string, unknown>).aggiornati).toBe(3);
  });

  test("attiva_catalogo con batch che fallisce a metà segnala parziale senza compilare", async () => {
    let idx = 0;
    const h = createHarness({
      handler: (call) => {
        if (call.path === "/api/profilo/cataloghi/attiva") {
          idx += 1;
          if (idx === 2) {
            return jsonResponse(
              { error: { code: "non_trovato", message: "Catalogo mancante" } },
              404,
            );
          }
          const body = call.body as { id: string; attivo: boolean };
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            id: body.id,
            attivo: body.attivo,
            attivi: [body.id],
            configVersion: "v1",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 500);
      },
    });

    const res = await h.run("attiva_catalogo", {
      voci: [
        { id: "cat_1", attivo: true },
        { id: "cat_missing", attivo: true },
      ],
    });
    expect(res.data.status).toBe("partial");
    expect(res.data.applicate).toEqual([{ id: "cat_1", attivo: true }]);
    expect(res.data.fallita).toMatchObject({ id: "cat_missing", code: "non_trovato" });
    expect(h.calls.some((c) => c.path === "/api/agent/v1/compile")).toBe(false);
  });

  test("attiva_catalogo con compila: false accumula scritture e poi compila esplicito esegue POST /compile", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path === "/api/profilo/cataloghi/attiva") {
          const body = call.body as { id: string; attivo: boolean };
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            id: body.id,
            attivo: body.attivo,
            attivi: [body.id],
            configVersion: "v2",
            manifestChanged: true,
          });
        }
        if (call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "ist_manual", durataMs: 420, righe: [] });
        }
        return jsonResponse({}, 404);
      },
    });

    const r1 = await h.run("attiva_catalogo", { id: "cat_1", attivo: true, compila: false });
    expect(r1.data.status).toBe("ok");
    expect(r1.data.compilazione).toMatchObject({ esito: "saltata" });
    expect(h.calls.filter((c) => c.path === "/api/agent/v1/compile")).toHaveLength(0);

    const r2 = await h.run("compila");
    expect(r2.data.esito).toBe("ok");
    expect(r2.data.istantaneaId).toBeUndefined();
    expect(r2.data.durataMs).toBe(420);
    expect(h.calls.filter((c) => c.path === "/api/agent/v1/compile")).toHaveLength(1);
  });

  test("ordina_cataloghi con lista parziale mantiene in coda gli id attivi non citati e rifiuta non attivi/duplicati", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/profilo/cataloghi") {
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            configVersion: "v1",
            gruppi: {
              tutti: [
                { id: "cat_a", nome: "A", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 1 },
                { id: "cat_b", nome: "B", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 2 },
                { id: "cat_c", nome: "C", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 3 },
                { id: "cat_off", nome: "Off", tipo: "film", media: "movie", fonte: "preset", attivo: false, ordine: null },
              ],
            },
          });
        }
        if (call.path === "/api/profilo/cataloghi/ordine") {
          const body = call.body as { ids: string[] };
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            attivi: body.ids,
            configVersion: "v2",
            manifestChanged: true,
          });
        }
        if (call.path === "/api/agent/v1/compile") {
          return jsonResponse({ id: "ist_ord", durataMs: 300, righe: [] });
        }
        return jsonResponse({}, 404);
      },
    });

    const partial = await h.run("ordina_cataloghi", { ids: ["cat_c"] });
    expect(partial.data.status).toBe("ok");
    const orderCall = h.calls.find((c) => c.path === "/api/profilo/cataloghi/ordine");
    expect(orderCall?.body).toEqual({ ids: ["cat_c", "cat_a", "cat_b"] });

    const callsBefore = h.calls.length;
    const dup = await h.run("ordina_cataloghi", { ids: ["cat_a", "cat_a"] });
    expect(dup.data.status).toBe("error");
    expect(dup.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(callsBefore);

    const inactive = await h.run("ordina_cataloghi", { ids: ["cat_off"] });
    expect(inactive.data.status).toBe("error");
    expect(inactive.data.code).toBe("richiesta_non_valida");
    expect(inactive.data.nonAttivi).toEqual(["cat_off"]);
    expect(h.calls.filter((c) => c.path === "/api/profilo/cataloghi/ordine")).toHaveLength(1);
  });

  test("auto-compilazione fa retry su 409 compilazione_in_corso (sia successo al 2° tentativo sia fallimento finale)", async () => {
    let compileAttempts = 0;
    const hRecover = createHarness({
      compileRetryDelaysMs: [0, 0],
      handler: (call) => {
        if (call.path === "/api/agent/v1/rows") {
          return jsonResponse({
            righe: [{ rowId: "r_1", nome: "Uno", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [1], titoli: [] }],
          });
        }
        if (call.path === "/api/agent/v1/cure" && call.method === "PUT") {
          return jsonResponse({ versione: 2, operazioni: [] });
        }
        if (call.path === "/api/agent/v1/compile") {
          compileAttempts += 1;
          if (compileAttempts < 2) {
            return jsonResponse(
              { error: { code: "compilazione_in_corso", message: "Occupata" } },
              409,
            );
          }
          return jsonResponse({ id: "ist_retry_ok", durataMs: 310, righe: [] });
        }
        return jsonResponse({}, 404);
      },
    });

    const ok = await hRecover.run("scrivi_cura", {
      operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Due" }],
    });
    expect(ok.data.status).toBe("ok");
    expect(ok.data.tentativi).toBe(2);
    expect(ok.data.istantaneaId).toBeUndefined();
    expect(ok.data.durataMs).toBe(310);
    expect(compileAttempts).toBe(2);

    let failAttempts = 0;
    const hFail = createHarness({
      compileRetryDelaysMs: [0, 0],
      handler: (call) => {
        if (call.path === "/api/profilo/cataloghi/attiva") {
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            id: "cat_1",
            attivo: true,
            attivi: ["cat_1"],
            configVersion: "v2",
            manifestChanged: true,
          });
        }
        if (call.path === "/api/agent/v1/compile") {
          failAttempts += 1;
          return jsonResponse(
            { error: { code: "compilazione_in_corso", message: "Lock persistente" } },
            409,
          );
        }
        return jsonResponse({}, 404);
      },
    });

    const partial = await hFail.run("attiva_catalogo", { id: "cat_1", attivo: true });
    expect(partial.data.status).toBe("partial");
    expect(partial.data.tentativi).toBe(3);
    expect(failAttempts).toBe(3);
    expect(String(partial.data.message)).toMatch(/3 tentativi/i);
    expect(partial.data.compilazione).toMatchObject({
      esito: "errore",
      code: "compilazione_in_corso",
      tentativi: 3,
    });

    // Errore diverso da 409 compilazione_in_corso: nessun retry.
    let err503Attempts = 0;
    const h503 = createHarness({
      compileRetryDelaysMs: [0, 0],
      handler: (call) => {
        if (call.path === "/api/agent/v1/cure" && call.method === "PUT") {
          return jsonResponse({ versione: 3, operazioni: [] });
        }
        if (call.path === "/api/agent/v1/compile") {
          err503Attempts += 1;
          return jsonResponse(
            { error: { code: "motore_giu", message: "Motore offline" } },
            503,
          );
        }
        return jsonResponse({}, 404);
      },
    });

    const p503 = await h503.run("scrivi_cura", {
      operazioni: [{ op: "riga.aggiungi", nome: "Nuova", semi: [603] }],
    });
    expect(p503.data.status).toBe("partial");
    expect(p503.data.tentativi).toBe(1);
    expect(err503Attempts).toBe(1);
  });
});

describe("film-v3/07 — pre-validazione rowId e verifica ordine post-PUT", () => {
  test.each([
    ["riga.ordina", { op: "riga.ordina", ids: ["r_a", "r_stantio"] }],
    ["riga.stato", { op: "riga.stato", rowId: "r_stantio", acceso: false }],
    ["riga.rinomina", { op: "riga.rinomina", rowId: "r_stantio", nome: "Nuovo" }],
    ["riga.togli", { op: "riga.togli", rowId: "r_stantio" }],
  ] as const)(
    "scrivi_cura rifiuta %s con rowId inesistente senza chiamare PUT né compile",
    async (_label, op) => {
      const h = createHarness({
        handler: (call) => {
          if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
            return jsonResponse({
              righe: [{ rowId: "r_a", nome: "Esistente", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [1], titoli: [] }],
            });
          }
          return jsonResponse({}, 500);
        },
      });

      const res = await h.run("scrivi_cura", { operazioni: [op] });
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe("row_id_non_trovato");
      expect(res.data.missingRowIds).toEqual(["r_stantio"]);
      expect(String(res.data.message)).toContain("r_stantio");
      expect(String(res.data.message)).toMatch(/rileggi `righe`/i);
      expect(h.calls.some((c) => c.method === "PUT")).toBe(false);
      expect(h.calls.some((c) => c.path === "/api/agent/v1/compile")).toBe(false);
    },
  );

  test("scrivi_cura consente di riferirsi a una riga creata da riga.aggiungi nello stesso batch", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({
            righe: [{ rowId: "r_a", nome: "Esistente", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [1], titoli: [] }],
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 2, operazioni: [] });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({
            id: "ist_ok",
            durataMs: 250,
            righe: [
              { rowId: "r_nuova", nome: "Nuova", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [603], titoli: [] },
              { rowId: "r_a", nome: "Esistente", ordine: 2, origine: "agente", stato: "accesa", medium: "movie", semi: [1], titoli: [] },
            ],
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("scrivi_cura", {
      operazioni: [
        { op: "riga.aggiungi", rowId: "r_nuova", nome: "Nuova", semi: [603] },
        { op: "riga.ordina", ids: ["r_nuova", "r_a"] },
      ],
    });
    expect(res.data.status).toBe("ok");
    expect(res.data.ordineVerificato).toBe(true);
    expect(h.calls.some((c) => c.method === "PUT")).toBe(true);
  });

  test("scrivi_cura dichiara status=partial e idSpariti se una riga sparisce tra lettura e compilazione", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
          return jsonResponse({
            righe: [
              { rowId: "r_a", nome: "A", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [1], titoli: [] },
              { rowId: "r_b", nome: "B", ordine: 2, origine: "agente", stato: "accesa", medium: "movie", semi: [2], titoli: [] },
            ],
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({ versione: 4, operazioni: [] });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          // r_b è sparita prima della compilazione: YACA ha restituito solo r_a.
          return jsonResponse({
            id: "ist_drop",
            durataMs: 280,
            righe: [
              { rowId: "r_a", nome: "A", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: [1], titoli: [] },
            ],
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("scrivi_cura", {
      operazioni: [{ op: "riga.ordina", ids: ["r_b", "r_a"] }],
    });
    expect(res.data.status).toBe("partial");
    expect(res.data.ordineVerificato).toBe(false);
    expect(res.data.idSpariti).toEqual(["r_b"]);
    expect(res.data.ordineRichiesto).toEqual(["r_b", "r_a"]);
    expect(res.data.ordineEffettivo).toEqual(["r_a"]);
    expect(String(res.data.avviso)).toContain("r_b");
  });

  test("PUT /api/film/cure del pannello pre-valida i rowId con GET /rows leggera e avvisa se l'ordine salvato perde id", async () => {
    const hReject = createRoutesHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          righe: [{ rowId: "r_viva", nome: "Viva", ordine: 1 }],
        });
      }
      return jsonResponse({}, 500);
    });

    const rBad = await hReject.api.request("/film/cure?instance=inst-film-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        operazioni: [{ op: "riga.stato", rowId: "r_morta", acceso: false }],
      }),
    });
    expect(rBad.status).toBe(400);
    expect(await rBad.json()).toMatchObject({
      code: "row_id_non_trovato",
      missingRowIds: ["r_morta"],
    });
    expect(hReject.calls.some((c) => c.method === "PUT")).toBe(false);
    expect(hReject.calls.some((c) => c.path.includes("anteprima"))).toBe(false);

    const hWarn = createRoutesHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          righe: [
            { rowId: "r_1", nome: "Uno", ordine: 1 },
            { rowId: "r_2", nome: "Due", ordine: 2 },
          ],
        });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 9,
          operazioni: [{ op: "riga.ordina", ids: ["r_1"] }],
        });
      }
      return jsonResponse({}, 404);
    });

    const rWarn = await hWarn.api.request("/film/cure?instance=inst-film-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        operazioni: [{ op: "riga.ordina", ids: ["r_2", "r_1"] }],
      }),
    });
    expect(rWarn.status).toBe(200);
    const bodyWarn = (await rWarn.json()) as Record<string, unknown>;
    expect(bodyWarn.idSpariti).toEqual(["r_2"]);
    expect(String(bodyWarn.avviso)).toContain("r_2");
  });

  test("skill documentano risposte compatte, batch/ordine parziale, retry 409 e pre-validazione rowId", async () => {
    const { cataloghiSkillFiles, curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    const cataloghi = cataloghiSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("completo: true");
    expect(cataloghi).toContain("compila: false");
    expect(cataloghi).toContain("voci: [{ id, attivo }]");
    expect(curatela).toContain("row_id_non_trovato");
    expect(curatela).toContain("idSpariti");
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");
  });
});
