import { describe, expect, test } from "bun:test";
import Value from "typebox/value";
import { CURA_MAX_OPS } from "../../shared/cureEditing";
import { createFilmDetailService } from "../detail";
import { YACA_SYSTEM_PROMPT } from "../prompt";
import { curatelaSkillFiles } from "../skills";
import type { ToolContext } from "@core/registry/types";
import { createYacaClient } from "../yacaClient";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

const BASE = "https://yaca.test";

interface RecordedCall {
  url?: string;
  method: string;
  path: string;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return {
    userId: "user-1",
    instanceId: "inst-v4",
    chatInstanceId: "inst-v4",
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
    const url = new URL(typeof input === "string" ? input : input.toString());
    const method = (init?.method ?? "GET").toUpperCase();
    const rawBody = typeof init?.body === "string" ? init.body : undefined;
    const body = rawBody ? (JSON.parse(rawBody) as unknown) : undefined;
    const call: RecordedCall = {
      method,
      path: `${url.pathname}${url.search}`,
      body,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: BASE,
    fetchImpl,
    getSecret: () => "tok-test-v4",
  });
  const detail = createFilmDetailService({ yaca });
  const tools = createTools(makeCtx(), {
    yaca,
    detail,
    compileRetryDelaysMs: [],
  });

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute("tc-v4", params as never, undefined, undefined, {} as never);
    const first = result.content[0];
    if (!first || first.type !== "text") {
      throw new Error(`Output non testuale per ${name}`);
    }
    return JSON.parse(first.text) as Record<string, unknown>;
  };

  return { tools, calls, run };
}

describe("plugin film — adozione contratto YACA v4 (ticket 09)", () => {
  test("limite 60 operazioni: schema, lettura GET /cure e prompt allineati (31 ok, 61 rifiutato)", async () => {
    expect(CURA_MAX_OPS).toBe(60);
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    expect(curatela).toMatch(/60 operazioni/i);
    expect(curatela).toContain("/api/agent/v1/semi/dettagli");
    expect(curatela).toContain("righeMotoreNonRispettate");
    expect(YACA_SYSTEM_PROMPT).toContain("skills/<nome>/SKILL.md");

    const ops35 = Array.from({ length: 35 }, (_, i) => ({
      op: "riga.aggiungi",
      rowId: `r_${i}`,
      nome: `Riga ${i}`,
      semi: [`movie:${100 + i}`],
    }));

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({ versione: 4, operazioni: ops35 });
      }
      return jsonResponse({}, 404);
    });

    const writeTool = h.tools.find((t) => t.name === "scrivi_cura")!;
    expect(
      Value.Check(writeTool.parameters, {
        operazioni: Array.from({ length: 31 }, (_, i) => ({
          op: "riga.togli",
          rowId: `r_${i}`,
        })),
      }),
    ).toBe(true);
    expect(
      Value.Check(writeTool.parameters, {
        operazioni: Array.from({ length: 61 }, (_, i) => ({
          op: "riga.togli",
          rowId: `r_${i}`,
        })),
      }),
    ).toBe(false);

    // GET /cure non deve più troncare a 30 operazioni.
    const curaRes = await h.run("cura");
    expect(curaRes.troncato).toBe(false);
    expect((curaRes.operazioni as unknown[]).length).toBe(35);
  });

  test("analizza_home dettagliSemi: 101 chiavi → 2 chiamate batch + anime + fallback solo per mancanti", async () => {
    const keys = Array.from({ length: 101 }, (_, i) =>
      i % 2 === 0 ? `movie:${1000 + i}` : `tv:${2000 + i}`,
    );
    const semiIds = keys.map((k) => Number(k.split(":")[1]));
    const batchChunks: string[][] = [];

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
        return jsonResponse({
          righe: [
            {
              rowId: "r_big",
              nome: "Catalogo grande",
              origine: "agente",
              stato: "accesa",
              medium: "movie",
              semi: semiIds,
              semiChiavi: keys,
              titoli: [
                { key: "movie:1", tmdbId: 1, medium: "movie" },
                { key: "movie:2", tmdbId: 2, medium: "movie" },
                { key: "movie:3", tmdbId: 3, medium: "movie" },
                { key: "movie:4", tmdbId: 4, medium: "movie" },
                { key: "movie:5", tmdbId: 5, medium: "movie" },
              ],
            },
          ],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
        return jsonResponse({ semi: [] });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/semi/dettagli") {
        const body = call.body as { chiavi: string[] };
        batchChunks.push(body.chiavi);
        return jsonResponse({
          dettagli: body.chiavi.map((chiave) => {
            const [prefix, idStr] = chiave.split(":");
            const tmdbId = Number(idStr);
            const isMissing = chiave === keys[1];
            return {
              chiave,
              tmdbId,
              medium: prefix === "tv" ? "series" : "movie",
              titolo: isMissing ? null : `Titolo ${tmdbId}`,
              generi: isMissing ? [] : prefix === "tv" ? ["Animation"] : ["Drama"],
              anno: isMissing ? null : 2021,
              voto: isMissing ? null : 7.8,
              anime: prefix === "tv",
              trovato: !isMissing,
            };
          }),
        });
      }
      if (call.method === "GET" && call.path === "/api/profilo") {
        return jsonResponse({ userId: "usr-1", configVersion: "cfg-1", hostUrl: BASE });
      }
      if (call.method === "GET" && call.path.startsWith("/usr-1/meta/")) {
        return jsonResponse({
          meta: {
            id: "tmdb:2001",
            type: "series",
            name: "Fallback Serie 2001",
            releaseInfo: "2020",
            genres: ["Crime"],
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const data = await h.run("analizza_home", { dettagliSemi: true });
    expect(batchChunks).toHaveLength(2);
    expect(batchChunks[0]).toHaveLength(100);
    expect(batchChunks[1]).toHaveLength(1);

    // Solo la chiave non trovata (`keys[1]`) deve attivare il fallback verso `/meta/`.
    const metaCalls = h.calls.filter((c) => c.path.startsWith("/usr-1/meta/"));
    expect(metaCalls).toHaveLength(1);
    expect(metaCalls[0]!.path).toContain("2001");

    const dettagliSemi = data.dettagliSemi as {
      totale: number;
      troncato: boolean;
      righe: Array<{ semi: Array<{ chiave: string; titolo: string | null; anime?: boolean }> }>;
    };
    expect(dettagliSemi.totale).toBe(101);
    expect(dettagliSemi.troncato).toBe(false);
    expect(dettagliSemi.righe[0]!.semi).toHaveLength(101);

    const movieItem = dettagliSemi.righe[0]!.semi.find((s) => s.chiave === keys[0]);
    const animeItem = dettagliSemi.righe[0]!.semi.find((s) => s.chiave === keys[3]);
    const fallbackItem = dettagliSemi.righe[0]!.semi.find((s) => s.chiave === keys[1]);
    expect(movieItem?.anime).toBe(false);
    expect(animeItem?.anime).toBe(true);
    expect(fallbackItem?.titolo).toBe("Fallback Serie 2001");
  });

  test("compila usa i campi nativi v4 di /compile (righeMotore, rigenerata, nonRispettate, migrazioniRighe)", async () => {
    const nativeCompilePayload = {
      versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_v4" },
      id: "ist_v4",
      creataIl: "2026-12-25T12:00:00.000Z",
      durataMs: 1200,
      righe: [
        {
          rowId: "yaca_new1_movie",
          nome: "Neo-noir",
          ordine: 1,
          origine: "motore",
          stato: "spenta",
          medium: "movie",
          semi: [603],
          titoli: [],
        },
      ],
      righeMotore: {
        aggiunte: [{ rowId: "yaca_add_movie", nome: "Nuova motore" }],
        rimosse: [{ rowId: "yaca_old1_movie", nome: "Neo-noir" }],
        riattivate: [],
        spente: [{ rowId: "yaca_new1_movie", nome: "Neo-noir" }],
      },
      righeCambiate: [
        {
          rowId: "yaca_new1_movie",
          oldRowId: "yaca_old1_movie",
          nome: "Neo-noir",
          azione: "rigenerata",
          motivo: "jaccard",
        },
      ],
      migrazioniRighe: {
        yaca_old1_movie: "yaca_new1_movie",
      },
      righeMotoreNonRispettate: [
        {
          rowId: "yaca_lost_movie",
          nome: "Persa",
          statoRichiesto: "spenta",
          esito: "scomparsa_non_riconciliata",
        },
      ],
    };

    const h = createHarness((call) => {
      if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
        return jsonResponse({ righe: [] });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse(nativeCompilePayload);
      }
      return jsonResponse({}, 404);
    });

    const compact = await h.run("compila");
    expect(compact.status).toBe("partial");
    const rm = compact.righeMotore as {
      aggiunte: Array<{ rowId: string }>;
      rimosse: Array<{ rowId: string; sostituitaDa?: string }>;
      spente: Array<{ rowId: string }>;
      rigenerate: Array<{ rowId: string; oldRowId: string; azione: string }>;
      nonRispettate: Array<{ rowIdRichiesto: string; esito: string }>;
    };
    expect(rm.aggiunte.map((r) => r.rowId)).toEqual(["yaca_add_movie"]);
    expect(rm.rimosse[0]).toMatchObject({
      rowId: "yaca_old1_movie",
      sostituitaDa: "yaca_new1_movie",
    });
    expect(rm.spente.map((r) => r.rowId)).toEqual(["yaca_new1_movie"]);
    expect(rm.rigenerate[0]).toMatchObject({
      rowId: "yaca_new1_movie",
      oldRowId: "yaca_old1_movie",
      azione: "rigenerata",
    });
    expect(rm.nonRispettate[0]).toMatchObject({
      rowIdRichiesto: "yaca_lost_movie",
      esito: "scomparsa_non_riconciliata",
    });

    const full = await h.run("compila", { completo: true });
    expect(full.migrazioniRighe).toEqual({ yaca_old1_movie: "yaca_new1_movie" });
    expect(full.righeMotoreNonRispettate).toEqual(
      nativeCompilePayload.righeMotoreNonRispettate,
    );
    expect(full.righeCambiate).toEqual(nativeCompilePayload.righeCambiate);
  });

  test("409 conflitto_versione diagnostico riportato in scrivi_cura e modifica_cura (con singolo ritentativo)", async () => {
    let getCount = 0;
    let putCount = 0;
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
        return jsonResponse({ righe: [] });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        getCount += 1;
        return jsonResponse({ versione: getCount === 1 ? 2 : 2, operazioni: [] });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        putCount += 1;
        return jsonResponse(
          {
            error: {
              code: "conflitto_versione",
              message: "La cura è stata modificata da un'altra sessione.",
              versioneAttuale: 5,
              origine: "pannello",
              aggiornataIl: "2026-12-25T11:30:00.000Z",
              soloId: true,
              operazioniCambiate: 3,
            },
          },
          409,
        );
      }
      return jsonResponse({}, 404);
    });

    const writeRes = await h.run("scrivi_cura", {
      expectedVersion: 2,
      operazioni: [{ op: "riga.aggiungi", nome: "Test", semi: ["movie:603"] }],
    });
    expect(writeRes.status).toBe("error");
    expect(writeRes.code).toBe("conflitto_versione");
    expect(writeRes.versioneAttuale).toBe(5);
    expect(writeRes.origine).toBe("pannello");
    expect(writeRes.soloId).toBe(true);
    expect(writeRes.operazioniCambiate).toBe(3);
    expect(String(writeRes.hint)).toContain("scritta dal pannello");
    expect(String(writeRes.hint)).toContain("solo migrazione id");
    expect(String(writeRes.hint)).toContain("3 operazioni cambiate");

    // modifica_cura ritenta una volta e include i campi diagnostici.
    putCount = 0;
    const modRes = await h.run("modifica_cura", {
      expectedVersion: 2,
      aggiungiRiga: { nome: "Delta", semi: ["movie:603"] },
    });
    expect(modRes.status).toBe("error");
    expect(modRes.code).toBe("conflitto_versione");
    expect(modRes.ritentativi).toBe(1);
    expect(modRes.origine).toBe("pannello");
    expect(modRes.soloId).toBe(true);
    expect(modRes.operazioniCambiate).toBe(3);
    expect(String(modRes.message)).toContain("scritta dal pannello");
    expect(putCount).toBe(1);
  });

  test("analizza_home vincoli: ['no anime'] + dettagliSemi usa una sola batch POST /semi/dettagli senza raffica /meta/", async () => {
    const batchCalls: string[][] = [];
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
        return jsonResponse({
          righe: [
            {
              rowId: "r_row",
              nome: "Sci-Fi",
              origine: "motore",
              stato: "accesa",
              medium: "movie",
              semi: [603],
              semiChiavi: ["movie:603"],
              titoli: [{ key: "movie:27205", tmdbId: 27205, medium: "movie" }],
            },
          ],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/seeds") {
        return jsonResponse({
          semi: [
            { tmdbId: 603, medium: "movie", chiave: "movie:603", titolo: "Matrix", tipo: "loved", at: null },
            { tmdbId: 1429, medium: "series", chiave: "tv:1429", titolo: "Attack on Titan", tipo: "watched", at: null },
            { tmdbId: 1396, medium: "series", chiave: "tv:1396", titolo: "Breaking Bad", tipo: "watched", at: null },
          ],
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/semi/dettagli") {
        const body = call.body as { chiavi: string[] };
        batchCalls.push(body.chiavi);
        return jsonResponse({
          dettagli: body.chiavi.map((chiave) => ({
            chiave,
            tmdbId: Number(chiave.split(":")[1]),
            medium: chiave.startsWith("tv:") ? "series" : "movie",
            titolo: chiave === "tv:1429" ? "Attack on Titan" : chiave === "tv:1396" ? "Breaking Bad" : "Matrix",
            generi: chiave === "tv:1429" ? ["Animation", "Action"] : ["Drama"],
            anno: 2013,
            voto: 8.5,
            anime: chiave === "tv:1429",
            trovato: true,
          })),
        });
      }
      if (call.method === "GET" && call.path === "/api/profilo") {
        throw new Error("Non deve chiamare /api/profilo quando /semi/dettagli risolve tutto");
      }
      return jsonResponse({}, 404);
    });

    const data = await h.run("analizza_home", {
      dettagliSemi: true,
      vincoli: ["no anime"],
    });
    expect(batchCalls).toHaveLength(1);
    expect(batchCalls[0]!.sort()).toEqual(["movie:603", "tv:1396", "tv:1429"]);
    const metaCalls = h.calls.filter((c) => c.path.includes("/meta/"));
    expect(metaCalls).toHaveLength(0);

    const esclusi = data.esclusiDaVincolo as Array<{ chiave: string }>;
    expect(esclusi.map((e) => e.chiave)).toEqual(["tv:1429"]);
    const scoperti = data.semiScoperti as Array<{ chiave: string }>;
    expect(scoperti.map((s) => s.chiave)).toEqual(["tv:1396"]);
  });

  test("riaccensione esplicita di riga motore presente in righeMotore.riattivate nativo non genera falso avviso", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path.startsWith("/api/agent/v1/rows")) {
        return jsonResponse({
          righe: [
            {
              rowId: "yaca_eng1_series",
              nome: "Isekai",
              origine: "motore",
              stato: "spenta",
              medium: "series",
              semi: [1429],
              semiChiavi: ["tv:1429"],
              titoli: [],
            },
          ],
        });
      }
      if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 1,
          operazioni: [{ op: "riga.stato", rowId: "yaca_eng1_series", acceso: false }],
        });
      }
      if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
        return jsonResponse({
          versione: 2,
          operazioni: [{ op: "riga.stato", rowId: "yaca_eng1_series", acceso: true }],
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
          id: "ist_2",
          creataIl: "2026-12-25T12:00:00.000Z",
          durataMs: 900,
          righe: [
            {
              rowId: "yaca_eng1_series",
              nome: "Isekai",
              ordine: 1,
              origine: "motore",
              stato: "accesa",
              medium: "series",
              semi: [1429],
              semiChiavi: ["tv:1429"],
              titoli: [],
            },
          ],
          righeMotore: {
            aggiunte: [],
            rimosse: [],
            riattivate: [{ rowId: "yaca_eng1_series", nome: "Isekai" }],
            spente: [],
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const res = await h.run("modifica_cura", {
      modificaRiga: { rowId: "yaca_eng1_series", acceso: true },
    });
    expect(res.status).toBe("ok");
    expect(res.avviso).toBeUndefined();
    const rm = res.righeMotore as { riattivate: unknown[] };
    expect(rm.riattivate).toEqual([]);
  });
});
