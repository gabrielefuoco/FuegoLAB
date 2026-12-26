import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  CURA_MAX_OPS,
  CureEditError,
  applicaDeltaCura,
  conNascondi,
  type CuraOperazione,
} from "../../shared/cureEditing";
import {
  collectCureRowIds,
  findMissingCureRowIds,
  validateNascondiOps,
  verifyEngineRowsAfterCompile,
} from "../cureValidation";
import {
  YACA_SYSTEM_PROMPT,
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
    timeoutMs: 300,
    fetchImpl,
    getSecret: () => "tok-v5-test",
  });
  const detail = createFilmDetailService({ yaca });
  const tools = createTools(makeCtx(), {
    yaca,
    detail,
    compileRetryDelaysMs: [0, 0],
  });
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

  return {
    calls,
    yaca,
    byName,
    runTool,
    callRoute: (path: string, init?: RequestInit) => app.request(path, init),
  };
}

function sampleRows() {
  return new Map<string, Record<string, unknown>>([
    [
      "yaca_off_movie",
      {
        rowId: "yaca_off_movie",
        nome: "Neo-noir",
        origine: "motore",
        stato: "spenta",
        medium: "movie",
        semi: [603],
      },
    ],
    [
      "yaca_on_movie",
      {
        rowId: "yaca_on_movie",
        nome: "Sci-fi",
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [27205],
      },
    ],
    [
      "r_agent_1",
      {
        rowId: "r_agent_1",
        nome: "Mia riga",
        origine: "agente",
        stato: "spenta",
        medium: "movie",
        semi: [550],
      },
    ],
  ]);
}

describe("ticket film-v5/08 — riga.nascondi (12ª op), anteprima vera righe spente e righeMotore.nascoste", () => {
  test("schema CureOperationSchema e DeltaCureParamsSchema accettano riga.nascondi e nascondiRiga", () => {
    const h = createHarness(() => jsonResponse({}));
    const scriviSchema = h.byName.get("scrivi_cura")!.parameters;
    const modificaSchema = h.byName.get("modifica_cura")!.parameters;

    expect(
      Value.Check(scriviSchema, {
        operazioni: [{ op: "riga.nascondi", rowId: "yaca_off_movie" }],
      }),
    ).toBe(true);
    expect(
      Value.Check(scriviSchema, {
        operazioni: [
          { op: "riga.nascondi", rowId: "yaca_off_movie", nascosto: false },
        ],
      }),
    ).toBe(true);
    expect(
      Value.Check(scriviSchema, {
        operazioni: [
          { op: "riga.nascondi", rowId: "yaca_off_movie", nascosto: "si" },
        ],
      }),
    ).toBe(false);
    expect(
      Value.Check(scriviSchema, {
        operazioni: [
          { op: "riga.nascondi", rowId: "yaca_off_movie", extra: true },
        ],
      }),
    ).toBe(false);
    expect(
      Value.Check(modificaSchema, {
        nascondiRiga: { rowId: "yaca_off_movie" },
      }),
    ).toBe(true);
    expect(
      Value.Check(modificaSchema, {
        nascondiRiga: { rowId: "yaca_off_movie", nascosto: false },
      }),
    ).toBe(true);
  });

  test("conNascondi, cloneOp e applicaDeltaCura preservano e validano riga.nascondi", () => {
    const rows = sampleRows();
    const initial: CuraOperazione[] = [
      { op: "riga.aggiungi", rowId: "r_keep", nome: "Tenuta", semi: ["movie:603"] },
      { op: "riga.nascondi", rowId: "yaca_already_hidden", nascosto: true },
    ];

    const updated = conNascondi(initial, "yaca_off_movie", true);
    expect(updated).toHaveLength(3);
    expect(updated[2]).toEqual({
      op: "riga.nascondi",
      rowId: "yaca_off_movie",
      nascosto: true,
    });

    // Delta su un'altra riga preserva riga.nascondi già presente (anche se non è in /rows).
    const afterOtherDelta = applicaDeltaCura(initial, rows, {
      aggiungiRiga: { rowId: "r_new", nome: "Nuova", semi: ["movie:550"] },
    });
    expect(afterOtherDelta).toContainEqual({
      op: "riga.nascondi",
      rowId: "yaca_already_hidden",
      nascosto: true,
    });

    // Nascondere una riga motore già spenta funziona.
    const hidden = applicaDeltaCura(initial, rows, {
      nascondiRiga: { rowId: "yaca_off_movie" },
    });
    expect(hidden).toContainEqual({
      op: "riga.nascondi",
      rowId: "yaca_off_movie",
      nascosto: true,
    });

    // Ripristinare una riga già nascosta (assente da /rows) funziona.
    const restored = applicaDeltaCura(initial, rows, {
      nascondiRiga: { rowId: "yaca_already_hidden", nascosto: false },
    });
    expect(restored).toContainEqual({
      op: "riga.nascondi",
      rowId: "yaca_already_hidden",
      nascosto: false,
    });

    // Spegnere e nascondere nello stesso delta è valido.
    const offAndHide = applicaDeltaCura(initial, rows, {
      modificaRiga: { rowId: "yaca_on_movie", acceso: false },
      nascondiRiga: { rowId: "yaca_on_movie" },
    });
    expect(offAndHide).toContainEqual({
      op: "riga.stato",
      rowId: "yaca_on_movie",
      acceso: false,
    });
    expect(offAndHide).toContainEqual({
      op: "riga.nascondi",
      rowId: "yaca_on_movie",
      nascosto: true,
    });

    // Rifiuta riga motore ancora accesa.
    expect(() =>
      applicaDeltaCura(initial, rows, {
        nascondiRiga: { rowId: "yaca_on_movie" },
      }),
    ).toThrow(CureEditError);

    // Rifiuta riga dell'agente.
    expect(() =>
      applicaDeltaCura(initial, rows, {
        nascondiRiga: { rowId: "r_agent_1" },
      }),
    ).toThrow(CureEditError);

    // Conta nel limite di 60 operazioni.
    const fiftyNine: CuraOperazione[] = Array.from(
      { length: CURA_MAX_OPS },
      (_, i) => ({
        op: "riga.rinomina" as const,
        rowId: `yaca_r_${i}`,
        nome: `Riga ${i}`,
      }),
    );
    expect(() => conNascondi(fiftyNine, "yaca_off_movie", true)).toThrow(
      CureEditError,
    );
  });

  test("cureValidation: validateNascondiOps e findMissingCureRowIds gestiscono righe già nascoste", () => {
    const rows = sampleRows();
    const liveIds = new Set(rows.keys());
    const existingOps: CuraOperazione[] = [
      { op: "riga.nascondi", rowId: "yaca_hidden_prev" },
    ];

    // riga.nascondi non viene rifiutata da findMissingCureRowIds.
    const opsWithExistingHidden: CuraOperazione[] = [
      { op: "riga.nascondi", rowId: "yaca_hidden_prev" },
      { op: "riga.nascondi", rowId: "yaca_other_hidden", nascosto: false },
    ];
    expect(collectCureRowIds(opsWithExistingHidden).referenced).toEqual([]);
    expect(findMissingCureRowIds(opsWithExistingHidden, liveIds)).toBeNull();
    expect(
      validateNascondiOps(opsWithExistingHidden, rows, new Set(), existingOps),
    ).toBeNull();

    // Spegnimento prima di riga.nascondi nella stessa cura -> valido.
    expect(
      validateNascondiOps(
        [
          { op: "riga.stato", rowId: "yaca_on_movie", acceso: false },
          { op: "riga.nascondi", rowId: "yaca_on_movie" },
        ],
        rows,
      ),
    ).toBeNull();

    // Riga accesa senza riga.stato -> errore azionabile.
    const errOn = validateNascondiOps(
      [{ op: "riga.nascondi", rowId: "yaca_on_movie" }],
      rows,
    );
    expect(errOn?.code).toBe("richiesta_non_valida");
    expect(errOn?.message).toContain("accesa");

    // Riga dell'agente -> errore che rimanda a riga.togli.
    const errAgent = validateNascondiOps(
      [{ op: "riga.nascondi", rowId: "r_agent_1" }],
      rows,
    );
    expect(errAgent?.code).toBe("richiesta_non_valida");
    expect(errAgent?.message).toContain("riga.togli");

    // Nuova riga sconosciuta non presente in existingOps -> row_id_non_trovato.
    const errMissing = validateNascondiOps(
      [{ op: "riga.nascondi", rowId: "yaca_mai_esistita" }],
      rows,
    );
    expect(errMissing?.code).toBe("row_id_non_trovato");
  });

  test("modifica_cura: nascondiRiga nasconde e ripristina una riga motore spenta con righeMotore.nascoste", async () => {
    const savedOpsHistory: Array<CuraOperazione[]> = [];
    let currentOps: CuraOperazione[] = [
      { op: "riga.stato", rowId: "yaca_off_movie", acceso: false },
    ];
    let currentRows = [...sampleRows().values()];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: savedOpsHistory.length + 1, operazioni: currentOps });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: currentRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        const body = call.body as { operazioni: CuraOperazione[] };
        currentOps = body.operazioni;
        savedOpsHistory.push(currentOps);
        return jsonResponse({
          versione: savedOpsHistory.length + 1,
          operazioni: currentOps,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        const hideOp = currentOps.find(
          (o): o is Extract<CuraOperazione, { op: "riga.nascondi" }> =>
            o.op === "riga.nascondi" && o.rowId === "yaca_off_movie",
        );
        const isHidden = Boolean(hideOp && hideOp.nascosto !== false);
        currentRows = isHidden
          ? [...sampleRows().values()].filter((r) => r.rowId !== "yaca_off_movie")
          : [...sampleRows().values()];
        return jsonResponse({
          id: isHidden ? "ist_hidden" : "ist_restored",
          durataMs: 180,
          righe: currentRows,
          righeMotore: {
            aggiunte: [],
            rimosse: [],
            riattivate: [],
            spente: isHidden ? [] : [{ rowId: "yaca_off_movie", nome: "Neo-noir" }],
            nascoste: isHidden ? [{ rowId: "yaca_off_movie", nome: "Neo-noir" }] : [],
          },
        });
      }
      return jsonResponse({}, 404);
    });

    // 1. Nascondi riga motore spenta.
    const hideRes = await h.runTool("modifica_cura", {
      nascondiRiga: { rowId: "yaca_off_movie" },
    });
    expect(hideRes.status).toBe("ok");
    expect(hideRes.avviso).toBeUndefined();
    expect(hideRes.righeModificateDalDelta).toEqual([
      { rowId: "yaca_off_movie", nome: "Neo-noir", modifiche: ["nascosta"] },
    ]);
    expect(
      (hideRes.righeMotore as { nascoste: Array<{ rowId: string; nome: string }> }).nascoste,
    ).toMatchObject([{ rowId: "yaca_off_movie", nome: "Neo-noir" }]);

    // 2. Ripristina la riga già nascosta (non è più in /rows).
    const restoreRes = await h.runTool("modifica_cura", {
      nascondiRiga: { rowId: "yaca_off_movie", nascosto: false },
    });
    expect(restoreRes.status).toBe("ok");
    expect(restoreRes.avviso).toBeUndefined();
    expect(restoreRes.righeModificateDalDelta).toEqual([
      { rowId: "yaca_off_movie", nome: null, modifiche: ["ripristinata"] },
    ]);
    expect(
      (restoreRes.righeMotore as { nascoste: unknown[] }).nascoste,
    ).toEqual([]);
  });

  test("scrivi_cura e PUT /api/film/cure preservano cure esistenti con riga.nascondi", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        // La riga nascosta è già esclusa da /rows in YACA v5.
        return jsonResponse({ righe: [sampleRows().get("yaca_on_movie")!] });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 3,
          operazioni: [{ op: "riga.nascondi", rowId: "yaca_hidden_prev" }],
        });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        const body = call.body as { operazioni: CuraOperazione[] };
        return jsonResponse({ versione: 4, operazioni: body.operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          id: "ist_keep_hidden",
          durataMs: 120,
          righe: [{ ...sampleRows().get("yaca_on_movie")!, nome: "Sci-fi nuova" }],
          righeMotore: {
            aggiunte: [],
            rimosse: [],
            riattivate: [],
            spente: [],
            nascoste: [{ rowId: "yaca_hidden_prev", nome: "Nascosta" }],
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.runTool("scrivi_cura", {
      operazioni: [
        { op: "riga.nascondi", rowId: "yaca_hidden_prev" },
        { op: "riga.rinomina", rowId: "yaca_on_movie", nome: "Sci-fi nuova" },
      ],
    });
    expect(res.status).toBe("ok");
    expect(res.avviso).toBeUndefined();
    expect(
      (res.righeMotore as { nascoste: Array<{ rowId: string }> }).nascoste[0]?.rowId,
    ).toBe("yaca_hidden_prev");

    // Anche il proxy pannello PUT /api/film/cure non deve rifiutare la cura esistente.
    const routeRes = await h.callRoute("/film/cure?instance=inst-film-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        operazioni: [
          { op: "riga.nascondi", rowId: "yaca_hidden_prev" },
          { op: "riga.rinomina", rowId: "yaca_on_movie", nome: "Sci-fi pannello" },
        ],
      }),
    });
    expect(routeRes.status).toBe(200);
  });

  test("anteprima righe spente YACA v5: 200 spenta: true con anime, 409 riga_spenta con fallback, /api/film/riga coerente", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              rowId: "yaca_spenta_anime",
              catalog_id: "yaca_spenta_anime",
              nome: "Anime spenta",
              ordine: 1,
              origine: "motore",
              stato: "spenta",
              medium: "series",
              anteprimabile: true,
              semi: [1420],
              titoli: [{ tmdbId: 1420, titolo: "Fallback", medium: "series" }],
            },
            {
              rowId: "yaca_spenta_409",
              catalog_id: "yaca_spenta_409",
              nome: "Spenta con 409",
              ordine: 2,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              anteprimabile: true,
              semi: [603],
              titoli: [{ tmdbId: 603, titolo: "Matrix salvato", medium: "movie" }],
            },
            {
              rowId: "yaca_spenta_no_ant",
              catalog_id: "yaca_spenta_no_ant",
              nome: "Spenta non anteprimabile",
              ordine: 3,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              anteprimabile: false,
              semi: [],
              titoli: [],
            },
            {
              rowId: "r_spenta_senza_cat",
              catalog_id: null,
              nome: "Spenta senza catalog_id",
              ordine: 4,
              origine: "agente",
              stato: "spenta",
              medium: "movie",
              anteprimabile: true,
              semi: [550],
              titoli: [{ tmdbId: 550, titolo: "Fight Club", medium: "movie" }],
            },
          ],
        });
      }
      if (call.path === "/api/configurazione/anteprima") {
        const body = call.body as { id?: string; rowId?: string };
        if (body.id === "yaca_spenta_anime") {
          return jsonResponse({
            name: "Anime spenta",
            type: "series",
            spenta: true,
            total: 1,
            cards: [
              {
                id: "tv:37854",
                titolo: "One Piece",
                anno: "1999",
                poster: "https://yaca.test/posters/op.jpg",
                type: "series",
                anime: true,
              },
            ],
          });
        }
        if (body.rowId === "r_spenta_senza_cat") {
          return jsonResponse({
            name: "Spenta senza catalog_id",
            type: "movie",
            spenta: true,
            total: 1,
            cards: [
              {
                id: "movie:550",
                titolo: "Fight Club",
                anno: "1999",
                poster: "https://yaca.test/posters/fc.jpg",
                type: "movie",
                anime: false,
              },
            ],
          });
        }
        return jsonResponse(
          { error: { code: "riga_spenta", message: "Riga spenta senza titoli." } },
          409,
        );
      }
      return jsonResponse({}, 404);
    });

    // getRowsForInstance
    const rows = await h.yaca.getRowsForInstance("inst-film-1");
    const previewCalls = h.calls.filter(
      (c) => c.path === "/api/configurazione/anteprima",
    );
    // yaca_spenta_no_ant (anteprimabile: false) NON deve chiamare /anteprima.
    expect(previewCalls).toHaveLength(3);

    const animeRow = rows.righe.find((r) => r.rowId === "yaca_spenta_anime")!;
    expect(animeRow.anteprimabile).toBe(true);
    expect(animeRow.cardSorgente).toBe("anteprima");
    expect(animeRow.cardNota).toBe("Riga spenta: anteprima da titoli salvati.");
    expect(animeRow.card[0]).toMatchObject({
      titolo: "One Piece",
      poster: "https://yaca.test/posters/op.jpg",
      anime: true,
    });

    const fallbackRow = rows.righe.find((r) => r.rowId === "yaca_spenta_409")!;
    expect(fallbackRow.cardSorgente).toBe("titoli");
    expect(fallbackRow.cardErrore).toBeUndefined();
    expect(fallbackRow.card[0]?.titolo).toBe("Matrix salvato");

    const noCatRow = rows.righe.find((r) => r.rowId === "r_spenta_senza_cat")!;
    expect(noCatRow.cardSorgente).toBe("anteprima");
    expect(noCatRow.card[0]).toMatchObject({ titolo: "Fight Club", anime: false });

    const noAntRow = rows.righe.find((r) => r.rowId === "yaca_spenta_no_ant")!;
    expect(noAntRow.anteprimabile).toBe(false);
    expect(noAntRow.cardSorgente).toBe("vuota");

    // tool anteprima: 200 spenta: true con anime
    const toolOk = await h.runTool("anteprima", { rowId: "yaca_spenta_anime" });
    expect(toolOk.spenta).toBe(true);
    expect((toolOk.cards as Array<{ anime?: boolean }>)[0]?.anime).toBe(true);

    // tool anteprima: 200 spenta: true anche senza catalog_id (invia rowId)
    const toolNoCat = await h.runTool("anteprima", { rowId: "r_spenta_senza_cat" });
    expect(toolNoCat.spenta).toBe(true);
    expect((toolNoCat.cards as Array<{ titolo: string }>)[0]?.titolo).toBe("Fight Club");

    // tool anteprima: 409 riga_spenta
    const tool409 = await h.runTool("anteprima", { rowId: "yaca_spenta_409" });
    expect(tool409.status).toBe("error");
    expect(tool409.code).toBe("riga_spenta");

    // tool anteprima: anteprimabile: false
    const callsBeforeNoAnt = h.calls.filter(
      (c) => c.path === "/api/configurazione/anteprima",
    ).length;
    const toolNoAnt = await h.runTool("anteprima", { rowId: "yaca_spenta_no_ant" });
    expect(toolNoAnt.status).toBe("error");
    expect(toolNoAnt.code).toBe("riga_spenta");
    expect(
      h.calls.filter((c) => c.path === "/api/configurazione/anteprima").length,
    ).toBe(callsBeforeNoAnt);

    // route GET /api/film/riga coerente
    const routeOk = await h.callRoute(
      "/film/riga?instance=inst-film-1&rowId=yaca_spenta_anime",
    );
    expect(routeOk.status).toBe(200);
    const bodyOk = (await routeOk.json()) as Record<string, unknown>;
    expect(bodyOk.stato).toBe("spenta");
    expect(bodyOk.nota).toBe("Riga spenta: anteprima da titoli salvati.");
    expect((bodyOk.titoli as Array<{ anime?: boolean }>)[0]?.anime).toBe(true);

    const route409 = await h.callRoute(
      "/film/riga?instance=inst-film-1&rowId=yaca_spenta_no_ant",
    );
    expect(route409.status).toBe(409);
    expect(((await route409.json()) as { code: string }).code).toBe("riga_spenta");
  });

  test("verifyEngineRowsAfterCompile: righeMotore.nascoste da /compile nativo e fallback diff senza falsi avvisi", () => {
    const beforeById = sampleRows();

    // Caso 1: /compile nativo con righeMotore.nascoste
    const native = verifyEngineRowsAfterCompile({
      beforeById,
      compilePayload: {
        righe: [beforeById.get("yaca_on_movie")!],
        righeMotore: {
          aggiunte: [],
          rimosse: [],
          riattivate: [],
          spente: [],
          nascoste: [{ rowId: "yaca_off_movie", nome: "Neo-noir" }],
        },
      },
    });
    expect(native.hasIssues).toBe(false);
    expect(native.avviso).toBeUndefined();
    expect(native.righeMotore.nascoste).toMatchObject([
      { rowId: "yaca_off_movie", nome: "Neo-noir" },
    ]);

    // Caso 2: fallback diff quando /compile non manda righeMotore
    const fallback = verifyEngineRowsAfterCompile({
      operazioni: [
        { op: "riga.stato", rowId: "yaca_off_movie", acceso: false },
        { op: "riga.nascondi", rowId: "yaca_off_movie", nascosto: true },
      ],
      beforeById,
      compilePayload: {
        righe: [beforeById.get("yaca_on_movie")!],
      },
    });
    expect(fallback.hasIssues).toBe(false);
    expect(fallback.avviso).toBeUndefined();
    expect(fallback.righeMotore.nascoste).toMatchObject([
      { rowId: "yaca_off_movie", nome: "Neo-noir", stato: "spenta" },
    ]);
  });

  test("tool righe preserva anteprimabile esposto da YACA v5", async () => {
    const { byName } = createHarness((call) => {
      if (call.path.startsWith("/api/agent/v1/rows")) {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          righe: [
            {
              rowId: "yaca_off_series",
              catalog_id: "yaca_off_series",
              nome: "Isekai",
              ordine: 1,
              origine: "motore",
              stato: "spenta",
              medium: "series",
              anteprimabile: true,
              semi: [101],
              semiChiavi: ["tv:101"],
              titoli: [{ key: "tv:202", tmdbId: 202, medium: "series", anime: true }],
            },
            {
              rowId: "yaca_empty_movie",
              catalog_id: "yaca_empty_movie",
              nome: "Vuota",
              ordine: 2,
              origine: "motore",
              stato: "spenta",
              medium: "movie",
              anteprimabile: false,
              semi: [303],
              semiChiavi: ["movie:303"],
              titoli: [],
            },
          ],
        });
      }
      return jsonResponse({ error: { code: "non_trovato", message: "unexpected" } }, 404);
    });

    const tool = byName.get("righe")!;
    const raw = await tool.execute!("tc-righe", { titoliMax: 0 } as never, undefined, undefined, undefined as never);
    const data = JSON.parse((raw.content[0] as { text: string }).text) as {
      righe: Array<{ rowId: string; anteprimabile?: boolean }>;
    };
    expect(data.righe[0]?.anteprimabile).toBe(true);
    expect(data.righe[1]?.anteprimabile).toBe(false);
  });

  test("skill curatela e prompt minimale dichiarano le 12 operazioni, riga.nascondi e righeMotore.nascoste", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("12 operazioni");
    expect(curatela).toContain("riga.nascondi");
    expect(curatela).toContain("righeMotore.nascoste");
    expect(curatela).toContain("cura.svuota");
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");
  });
});
