import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

interface RecordedCall {
  url: string;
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
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 500,
    fetchImpl,
    getSecret: () => "tok-motore-test",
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

describe("verifica righe motore post-compilazione (ticket 04)", () => {
  test("stato motore rispettato: status ok e nessuna nonRispettata (compatto e completo)", async () => {
    const beforeRows = [
      {
        rowId: "eng_anime_1",
        nome: "Anime Shonen",
        ordine: 1,
        origine: "motore",
        stato: "accesa",
        medium: "series",
        semi: [1420],
        semiChiavi: ["tv:1420"],
        titoli: [],
      },
      {
        rowId: "r_ag",
        nome: "Preferiti",
        ordine: 2,
        origine: "agente",
        stato: "accesa",
        medium: "movie",
        semi: [603],
        semiChiavi: ["movie:603"],
        titoli: [],
      },
    ];
    const afterRows = [
      { ...beforeRows[0], stato: "spenta" },
      { ...beforeRows[1] },
    ];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 5, operazioni: [] });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 6, operazioni: (call.body as any).operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_ok", durataMs: 120, righe: afterRows });
      }
      return jsonResponse({}, 404);
    });

    const compact = await h.run("modifica_cura", {
      modificaRiga: { rowId: "eng_anime_1", acceso: false },
    });
    expect(compact.status).toBe("ok");
    expect(compact.avviso).toBeUndefined();
    expect(compact.righeMotore).toEqual({
      aggiunte: [],
      rimosse: [],
      riattivate: [],
      nonRispettate: [],
    });

    const full = await h.run("modifica_cura", {
      modificaRiga: { rowId: "eng_anime_1", acceso: false },
      completo: true,
    });
    expect(full.status).toBe("ok");
    expect(full.righeMotore).toEqual({
      aggiunte: [],
      rimosse: [],
      riattivate: [],
      nonRispettate: [],
    });
  });

  test("riga motore spenta rigenerata con nuovo id accesa (stesso tema/semi) -> partial e avviso", async () => {
    const beforeRows = [
      {
        rowId: "eng_anime_v11",
        nome: "Anime Classic",
        ordine: 1,
        origine: "motore",
        stato: "accesa",
        medium: "series",
        semi: [1420, 37854],
        semiChiavi: ["tv:1420", "tv:37854"],
        titoli: [],
      },
    ];
    const afterRows = [
      {
        rowId: "eng_anime_v12",
        nome: "Anime Storici",
        ordine: 1,
        origine: "motore",
        stato: "accesa",
        medium: "series",
        semi: [1420],
        semiChiavi: ["tv:1420"],
        titoli: [],
      },
    ];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 11, operazioni: [] });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 12, operazioni: (call.body as any).operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_regen", durataMs: 250, righe: afterRows });
      }
      return jsonResponse({}, 404);
    });

    const compact = await h.run("scrivi_cura", {
      operazioni: [{ op: "riga.stato", rowId: "eng_anime_v11", acceso: false }],
    });
    expect(compact.status).toBe("partial");
    expect(compact.esito).toBe("partial");
    expect(String(compact.avviso)).toContain("Rileggi `righe`");

    const rm = compact.righeMotore as Record<string, any>;
    expect(rm.aggiunte).toHaveLength(1);
    expect(rm.aggiunte[0].rowId).toBe("eng_anime_v12");
    expect(rm.rimosse).toHaveLength(1);
    expect(rm.rimosse[0].rowId).toBe("eng_anime_v11");
    expect(rm.rimosse[0].sostituitaDa).toBe("eng_anime_v12");
    expect(rm.nonRispettate).toHaveLength(1);
    expect(rm.nonRispettate[0]).toMatchObject({
      rowIdRichiesto: "eng_anime_v11",
      nome: "Anime Classic",
      richiesta: "spenta",
      rowIdNuovo: "eng_anime_v12",
    });

    const full = await h.run("modifica_cura", {
      modificaRiga: { rowId: "eng_anime_v11", acceso: false },
      completo: true,
    });
    expect(full.status).toBe("partial");
    expect((full.righeMotore as any).nonRispettate).toHaveLength(1);
  });

  test("stesso nome ma medium diverso non genera falso positivo di rigenerazione", async () => {
    const beforeRows = [
      {
        rowId: "eng_movie_1",
        nome: "Classici",
        ordine: 1,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [100],
        semiChiavi: ["movie:100"],
        titoli: [],
      },
    ];
    const afterRows = [
      {
        rowId: "eng_series_2",
        nome: "Classici",
        ordine: 1,
        origine: "motore",
        stato: "accesa",
        medium: "series",
        semi: [100],
        semiChiavi: ["tv:100"],
        titoli: [],
      },
    ];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 2, operazioni: (call.body as any).operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_med", durataMs: 90, righe: afterRows });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("scrivi_cura", {
      operazioni: [{ op: "riga.stato", rowId: "eng_movie_1", acceso: false }],
    });
    expect(res.status).toBe("ok");
    expect((res.righeMotore as any).nonRispettate).toEqual([]);
  });

  test("rinomina motore persa (sia stesso id che id sparito) -> nonRispettate", async () => {
    const beforeRows = [
      {
        rowId: "eng_keep",
        nome: "Thriller",
        ordine: 1,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [550],
        semiChiavi: ["movie:550"],
        titoli: [],
      },
      {
        rowId: "eng_gone",
        nome: "Noir",
        ordine: 2,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [700],
        semiChiavi: ["movie:700"],
        titoli: [],
      },
    ];
    const afterRows = [
      { ...beforeRows[0], nome: "Thriller" },
    ];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 3, operazioni: (call.body as any).operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_ren", durataMs: 110, righe: afterRows });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("scrivi_cura", {
      operazioni: [
        { op: "riga.rinomina", rowId: "eng_keep", nome: "Thriller psicologici" },
        { op: "riga.rinomina", rowId: "eng_gone", nome: "Noir d'epoca" },
      ],
    });
    expect(res.status).toBe("partial");
    const nonRispettate = (res.righeMotore as any).nonRispettate as Array<Record<string, unknown>>;
    expect(nonRispettate).toHaveLength(2);
    expect(nonRispettate[0]).toMatchObject({
      rowIdRichiesto: "eng_keep",
      richiesta: "rinomina",
      nomeRichiesto: "Thriller psicologici",
      nomeEffettivo: "Thriller",
    });
    expect(nonRispettate[1]).toMatchObject({
      rowIdRichiesto: "eng_gone",
      richiesta: "rinomina",
      nomeRichiesto: "Noir d'epoca",
    });
  });

  test("ordine con id motore sparito -> partial, idSpariti e righeMotore.nonRispettate", async () => {
    const beforeRows = [
      {
        rowId: "eng_a",
        nome: "Sci-fi",
        ordine: 1,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [157336],
        semiChiavi: ["movie:157336"],
        titoli: [],
      },
      {
        rowId: "eng_b",
        nome: "Horror",
        ordine: 2,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [348],
        semiChiavi: ["movie:348"],
        titoli: [],
      },
    ];
    const afterRows = [
      { ...beforeRows[0], ordine: 1 },
      {
        rowId: "eng_b_new",
        nome: "Horror",
        ordine: 2,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [348],
        semiChiavi: ["movie:348"],
        titoli: [],
      },
    ];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 4, operazioni: (call.body as any).operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_ord", durataMs: 130, righe: afterRows });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("scrivi_cura", {
      operazioni: [{ op: "riga.ordina", ids: ["eng_b", "eng_a"] }],
    });
    expect(res.status).toBe("partial");
    expect(res.ordineVerificato).toBe(false);
    expect(res.idSpariti).toEqual(["eng_b"]);
    expect((res.righeMotore as any).nonRispettate).toEqual([
      expect.objectContaining({
        rowIdRichiesto: "eng_b",
        nome: "Horror",
        richiesta: "ordine",
        rowIdNuovo: "eng_b_new",
      }),
    ]);
  });

  test("compila usa migrazioniRighe e righeOrfane di YACA e rileva righe riattivate", async () => {
    const beforeRows = [
      {
        rowId: "eng_off",
        nome: "Anime Mecha",
        ordine: 1,
        origine: "motore",
        stato: "spenta",
        medium: "series",
        semi: [500],
        semiChiavi: ["tv:500"],
        titoli: [],
      },
      {
        rowId: "eng_old",
        nome: "Commedia",
        ordine: 2,
        origine: "motore",
        stato: "spenta",
        medium: "movie",
        semi: [600],
        semiChiavi: ["movie:600"],
        titoli: [],
      },
    ];
    const afterRows = [
      { ...beforeRows[0], stato: "accesa" },
      {
        rowId: "eng_new_migrated",
        nome: "Risate serali",
        ordine: 2,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [999],
        semiChiavi: ["movie:999"],
        titoli: [],
      },
    ];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          id: "ist_comp",
          durataMs: 200,
          righe: afterRows,
          migrazioniRighe: [{ da: "eng_old", a: "eng_new_migrated" }],
          righeOrfane: [{ rowId: "eng_orphan", nome: "Orfana" }],
        });
      }
      return jsonResponse({}, 404);
    });

    const compact = await h.run("compila");
    expect(compact.status).toBe("partial");
    expect(compact.esito).toBe("partial");
    const rm = compact.righeMotore as Record<string, any>;
    expect(rm.riattivate.map((r: any) => r.rowId)).toEqual(["eng_off"]);
    expect(rm.rimosse.map((r: any) => r.rowId)).toEqual(["eng_old", "eng_orphan"]);
    expect(rm.nonRispettate).toEqual([
      expect.objectContaining({
        rowIdRichiesto: "eng_old",
        richiesta: "spenta",
        rowIdNuovo: "eng_new_migrated",
      }),
    ]);

    const full = await h.run("compila", { completo: true });
    expect(full.status).toBe("partial");
    expect((full.righeMotore as any).riattivate).toHaveLength(1);
    expect((full.righeMotore as any).nonRispettate).toHaveLength(1);
  });

  test("compila resta resilient se GET /rows fallisce", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ error: { code: "down", message: "no rows" } }, 503);
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({ id: "ist_no_rows", durataMs: 50, righe: [] });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("compila");
    expect(res.status).toBe("ok");
    expect(res.istantaneaId).toBeUndefined();
    expect(res.durataMs).toBe(50);
    expect(res.righeMotore).toEqual({
      aggiunte: [],
      rimosse: [],
      riattivate: [],
      nonRispettate: [],
    });
  });

  test("la skill curatela spiega come gestire un avviso righe motore", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("righeMotore.nonRispettate");
    expect(curatela).toContain("riapplica la modifica una sola volta con gli id nuovi");
    expect(curatela).toContain("senza annunciare come fatto ciò che non lo è");
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");
  });

  test("riga.togli su riga agente presente in righeOrfane non genera falso avviso righeMotore", async () => {
    const beforeRows = [
      {
        rowId: "r_temp_1",
        nome: "Commedie intelligenti",
        ordine: 1,
        origine: "agente",
        stato: "accesa",
        medium: "series",
        semi: [66573],
        semiChiavi: ["tv:66573"],
        titoli: [],
      },
      {
        rowId: "yaca_mot_1",
        nome: "Supereroi",
        ordine: 2,
        origine: "motore",
        stato: "accesa",
        medium: "movie",
        semi: [155],
        semiChiavi: ["movie:155"],
        titoli: [],
      },
    ];
    const afterRows = [beforeRows[1]!];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({ righe: beforeRows });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 5, operazioni: (call.body as any).operazioni });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          id: "ist_del_agent",
          durataMs: 80,
          righe: afterRows,
          righeOrfane: [{ rowId: "r_temp_1", nome: "Commedie intelligenti" }],
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("scrivi_cura", {
      operazioni: [{ op: "riga.togli", rowId: "r_temp_1" }],
    });
    expect(res.status).toBe("ok");
    expect(res.avviso).toBeUndefined();
    expect(res.righeMotore).toEqual({
      aggiunte: [],
      rimosse: [],
      riattivate: [],
      nonRispettate: [],
    });
  });
});
