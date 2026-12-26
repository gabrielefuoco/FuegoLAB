import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT } from "../prompt";
import {
  createFilmDetailService,
  createYacaClient,
} from "../index";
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
    getSecret: () => "tok-righe-nascoste",
  });
  const detail = createFilmDetailService({ yaca });
  const tools = createTools(makeCtx(), { yaca, detail });
  const byName = new Map<string, CustomToolDefinition>(
    tools.map((t) => [t.name, t]),
  );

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

  return { calls, yaca, runTool, byName };
}

const VISIBLE_ROW = {
  rowId: "m_visibile",
  catalog_id: "yaca_m_visibile",
  nome: "Sci-fi accesa",
  ordine: 1,
  origine: "motore",
  stato: "accesa",
  medium: "movie",
  semi: [603],
  semiChiavi: ["movie:603"],
  titoli: [{ tmdbId: 603, key: "movie:603", titolo: "Matrix", medium: "movie" }],
};

const HIDDEN_ROW = {
  rowId: "m_nascosta",
  catalog_id: "yaca_m_nascosta",
  nome: "Riga nascosta",
  ordine: 2,
  origine: "motore",
  stato: "spenta",
  nascosta: true,
  medium: "movie",
  semi: [157336],
  semiChiavi: ["movie:157336"],
  titoli: [
    {
      tmdbId: 157336,
      key: "movie:157336",
      titolo: "Interstellar",
      medium: "movie",
    },
  ],
};

describe("ticket film-v8/05 — righe con incluseNascoste + watchlist/vincoli", () => {
  test("righe default non passa ?nascoste e non espone righe nascoste", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [VISIBLE_ROW],
        });
      }
      if (call.path === "/api/agent/v1/rows?nascoste=1") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [VISIBLE_ROW, HIDDEN_ROW],
        });
      }
      return jsonResponse({ error: { code: "unexpected", message: call.path } }, 500);
    });

    const res = await h.runTool("righe");
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.path).toBe("/api/agent/v1/rows");
    const righe = res.righe as Array<Record<string, unknown>>;
    expect(righe).toHaveLength(1);
    expect(righe[0]?.rowId).toBe("m_visibile");
    expect("nascosta" in righe[0]!).toBe(false);
  });

  test("righe con incluseNascoste: false mantiene il default senza ?nascoste", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [VISIBLE_ROW],
        });
      }
      return jsonResponse({ error: { code: "unexpected", message: call.path } }, 500);
    });

    const res = await h.runTool("righe", { incluseNascoste: false });
    expect(h.calls[0]?.path).toBe("/api/agent/v1/rows");
    expect((res.righe as Array<Record<string, unknown>>)).toHaveLength(1);
  });

  test("righe con incluseNascoste: true invia ?nascoste=1 e propaga nascosta: true", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows?nascoste=1") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [VISIBLE_ROW, HIDDEN_ROW],
        });
      }
      return jsonResponse({ error: { code: "unexpected", message: call.path } }, 500);
    });

    const res = await h.runTool("righe", { incluseNascoste: true });
    expect(h.calls[0]?.path).toBe("/api/agent/v1/rows?nascoste=1");
    const righe = res.righe as Array<Record<string, unknown>>;
    expect(righe).toHaveLength(2);
    expect(righe[0]?.rowId).toBe("m_visibile");
    expect("nascosta" in righe[0]!).toBe(false);
    expect(righe[1]?.rowId).toBe("m_nascosta");
    expect(righe[1]?.stato).toBe("spenta");
    expect(righe[1]?.nascosta).toBe(true);
  });

  test("righe combina incluseNascoste: true con dettagliSemi: true", async () => {
    const h = createHarness((call) => {
      if (call.path.startsWith("/api/agent/v1/rows?")) {
        const parsed = new URL(`https://yaca.test${call.path}`);
        expect(parsed.searchParams.get("nascoste")).toBe("1");
        expect(parsed.searchParams.get("dettagli")).toBe("1");
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              ...HIDDEN_ROW,
              semiDettagli: [
                {
                  chiave: "movie:157336",
                  titolo: "Interstellar",
                  generi: ["Fantascienza"],
                  anno: 2014,
                  anime: false,
                },
              ],
            },
          ],
        });
      }
      return jsonResponse({ error: { code: "unexpected", message: call.path } }, 500);
    });

    const res = await h.runTool("righe", {
      incluseNascoste: true,
      dettagliSemi: true,
    });
    const righe = res.righe as Array<Record<string, unknown>>;
    expect(righe).toHaveLength(1);
    expect(righe[0]?.nascosta).toBe(true);
    expect(righe[0]?.stato).toBe("spenta");
    expect(righe[0]?.anime).toBe(0);
  });

  test("getRowsForInstance propaga nascosta: true quando presente nel payload", async () => {
    const h = createHarness((call) => {
      if (call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [
            {
              ...HIDDEN_ROW,
              anteprimabile: false,
            },
          ],
        });
      }
      return jsonResponse({ error: { code: "unexpected", message: call.path } }, 500);
    });

    const result = await h.yaca.getRowsForInstance("inst-film-1");
    expect(result.righe).toHaveLength(1);
    expect(result.righe[0]?.nascosta).toBe(true);
    expect(result.righe[0]?.stato).toBe("spenta");
  });

  test("modifica_cura ripristina una riga nascosta con nascondiRiga { rowId, nascosto: false }", async () => {
    let putBody: Record<string, unknown> | undefined;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          versione: 3,
          operazioni: [
            { op: "riga.nascondi", rowId: "m_nascosta", nascosto: true },
          ],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [VISIBLE_ROW],
        });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putBody = call.body as Record<string, unknown>;
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          versione: 4,
          operazioni: putBody.operazioni,
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          durataMs: 120,
          righe: [VISIBLE_ROW, { ...HIDDEN_ROW, nascosta: false }],
        });
      }
      return jsonResponse({ error: { code: "unexpected", message: call.path } }, 500);
    });

    const res = await h.runTool("modifica_cura", {
      nascondiRiga: { rowId: "m_nascosta", nascosto: false },
    });
    expect(res.status).toBe("ok");
    expect(putBody?.expectedVersion).toBe(3);
    expect(putBody?.operazioni).toEqual([
      { op: "riga.nascondi", rowId: "m_nascosta", nascosto: false },
    ]);
  });

  test("skill curatela e descrizione di righe documentano incluseNascoste, rimozione reversibile e audit watchlist", async () => {
    const { curatelaSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("incluseNascoste");
    expect(curatela).toContain("rimozione reversibile");
    expect(curatela).toContain("riga.elimina");
    expect(curatela).toContain("nascondiRiga { rowId, nascosto: false }");
    expect(curatela).toContain("watchlist");
    expect(curatela).toContain("senza filtri client-side");
    expect(YACA_SYSTEM_PROMPT).toContain("curatela");

    const h = createHarness(() => jsonResponse({ righe: [] }));
    const righeTool = h.byName.get("righe");
    expect(righeTool?.description).toContain("incluseNascoste");
    expect(righeTool?.description).toContain("?nascoste=1");
  });
});
