import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  DEFAULT_YACA_SEARCH_TIMEOUT_MS,
  YACA_SYSTEM_PROMPT,
  createYacaClient,
} from "../index";
import { CERCA_MEDIUM_NON_DEDUCIBILE_NOTA } from "../tools";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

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

interface RecordedCall {
  path: string;
  method: string;
}

function createHarness(options: {
  handler: (call: RecordedCall, signal?: AbortSignal | null) => Response | Promise<Response>;
  timeoutMs?: number;
  searchTimeoutMs?: number;
  searchRetryDelaysMs?: readonly number[];
  graphConcurrency?: number;
}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(typeof input === "string" ? input : input.toString());
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
    };
    calls.push(call);
    return options.handler(call, init?.signal);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.searchTimeoutMs !== undefined
      ? { searchTimeoutMs: options.searchTimeoutMs }
      : {}),
    searchRetryDelaysMs: options.searchRetryDelaysMs ?? [0, 0],
    ...(options.graphConcurrency !== undefined
      ? { graphConcurrency: options.graphConcurrency }
      : {}),
    fetchImpl,
    getSecret: () => "tok-cerca",
  });

  const tools = createTools(makeCtx(), { yaca });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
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

  return { byName, calls, run };
}

describe("cerca affidabile — normalizzazione, timeout, retry, concorrenza e medium", () => {
  test("DEFAULT_YACA_SEARCH_TIMEOUT_MS è 30 s", () => {
    expect(DEFAULT_YACA_SEARCH_TIMEOUT_MS).toBe(30_000);
  });

  test("normalizza il formato tipizzato YACA ({ id: 'tmdb:550', type: 'movie', name, releaseInfo, poster })", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          results: [
            {
              id: "tmdb:550",
              type: "movie",
              name: "Fight Club",
              releaseInfo: "1999",
              poster: "https://image.tmdb.org/t/p/w500/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg",
              vote_average: 8.4,
            },
          ],
          motivi: ["locale"],
        }),
    });

    const data = await h.run("cerca", { tipo: "titolo", q: "Fight Club" });
    expect(data.tentativi).toBe(1);
    expect(data.totale).toBe(1);
    expect(data.troncato).toBe(false);
    expect(data.motivi).toEqual(["locale"]);
    expect(data.results).toEqual([
      {
        chiave: "movie:550",
        tmdbId: 550,
        medium: "movie",
        titolo: "Fight Club",
        anno: "1999",
        poster: "https://image.tmdb.org/t/p/w500/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg",
        voto: 8.4,
      },
    ]);
    expect("id" in (data.results as Array<Record<string, unknown>>)[0]!).toBe(false);
  });

  test("normalizza il formato numerico senza type ({ id: 85720, name, vote_average }) con medium null e nota", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          results: [
            {
              id: 85720,
              name: "Titolo Ambiguo",
              vote_average: 7.3,
            },
          ],
        }),
    });

    const data = await h.run("cerca", { tipo: "titolo", q: "Ambiguo" });
    expect(data.results).toEqual([
      {
        tmdbId: 85720,
        medium: null,
        titolo: "Titolo Ambiguo",
        voto: 7.3,
        nota: CERCA_MEDIUM_NON_DEDUCIBILE_NOTA,
      },
    ]);
    const item = (data.results as Array<Record<string, unknown>>)[0]!;
    expect("id" in item).toBe(false);
    expect("chiave" in item).toBe(false);
  });

  test("normalizza risposte miste (tmdb:id, movie:/tv:, numerico con media_type, senza type, non valido scartato)", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          results: [
            {
              id: "tmdb:1399",
              type: "series",
              name: "Game of Thrones",
              releaseInfo: "2011-04-17",
            },
            {
              id: "tv:1420",
              name: "New Girl",
              year: 2011,
            },
            {
              id: 603,
              media_type: "movie",
              title: "The Matrix",
              release_date: "1999-03-30",
              voto: 8.7,
            },
            {
              id: 85720,
              name: "Senza Medium",
              vote_average: 6.9,
            },
            {
              id: "non-valido",
              name: "Da scartare",
            },
          ],
        }),
    });

    const data = await h.run("cerca", { tipo: "titolo", q: "Misto" });
    expect(data.totale).toBe(4);
    expect(data.results).toEqual([
      {
        chiave: "tv:1399",
        tmdbId: 1399,
        medium: "series",
        titolo: "Game of Thrones",
        anno: "2011",
      },
      {
        chiave: "tv:1420",
        tmdbId: 1420,
        medium: "series",
        titolo: "New Girl",
        anno: "2011",
      },
      {
        chiave: "movie:603",
        tmdbId: 603,
        medium: "movie",
        titolo: "The Matrix",
        anno: "1999",
        voto: 8.7,
      },
      {
        tmdbId: 85720,
        medium: null,
        titolo: "Senza Medium",
        voto: 6.9,
        nota: CERCA_MEDIUM_NON_DEDUCIBILE_NOTA,
      },
    ]);
    for (const item of data.results as Array<Record<string, unknown>>) {
      expect("id" in item).toBe(false);
    }
  });

  test("timeout sul primo tentativo attiva retry breve e riporta tentativi: 2", async () => {
    let attempt = 0;
    const h = createHarness({
      searchTimeoutMs: 25,
      searchRetryDelaysMs: [0, 0],
      handler: (_call, signal) => {
        attempt += 1;
        if (attempt === 1) {
          return new Promise<Response>((_resolve, reject) => {
            signal?.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        }
        return jsonResponse({
          results: [{ id: "tmdb:550", type: "movie", name: "Fight Club" }],
        });
      },
    });

    const data = await h.run("cerca", { tipo: "titolo", q: "Fight Club" });
    expect(attempt).toBe(2);
    expect(data.tentativi).toBe(2);
    expect(data.totale).toBe(1);
    expect((data.results as Array<Record<string, unknown>>)[0]?.chiave).toBe("movie:550");
  });

  test.each([502, 503, 504] as const)(
    "HTTP %d viene ritentato fino al successo riportando tentativi",
    async (status) => {
      let attempt = 0;
      const h = createHarness({
        searchRetryDelaysMs: [0, 0],
        handler: () => {
          attempt += 1;
          if (attempt <= 2) {
            return jsonResponse(
              { error: { code: "motore_giu", message: "Temporaneamente giù" } },
              status,
            );
          }
          return jsonResponse({
            results: [{ id: "tmdb:603", type: "movie", name: "Matrix" }],
          });
        },
      });

      const data = await h.run("cerca", { tipo: "titolo", q: "Matrix" });
      expect(attempt).toBe(3);
      expect(data.tentativi).toBe(3);
      expect(data.totale).toBe(1);
    },
  );

  test("HTTP 500 non viene ritentato", async () => {
    let attempt = 0;
    const h = createHarness({
      searchRetryDelaysMs: [0, 0],
      handler: () => {
        attempt += 1;
        return jsonResponse(
          { error: { code: "errore_interno", message: "Errore interno" } },
          500,
        );
      },
    });

    const data = await h.run("cerca", { tipo: "titolo", q: "Matrix" });
    expect(attempt).toBe(1);
    expect(data.status).toBe("error");
    expect(data.code).toBe("errore_interno");
  });

  test("rispetta il semaforo di concorrenza condiviso tra cerca e vicini", async () => {
    let active = 0;
    let maxActive = 0;
    const h = createHarness({
      graphConcurrency: 2,
      handler: async (call) => {
        active += 1;
        if (active > maxActive) maxActive = active;
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
        if (call.path.startsWith("/api/agent/v1/neighbors")) {
          return jsonResponse({ titoli: [] });
        }
        return jsonResponse({
          results: [{ id: "tmdb:550", type: "movie", name: "Fight Club" }],
        });
      },
    });

    await Promise.all([
      h.run("cerca", { tipo: "titolo", q: "A" }),
      h.run("cerca", { tipo: "titolo", q: "B" }),
      h.run("vicini", { tmdbId: 550 }),
      h.run("cerca", { tipo: "titolo", q: "C" }),
      h.run("vicini", { tmdbId: 603 }),
    ]);

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(h.calls).toHaveLength(5);
  });

  test("inoltra medium a YACA e filtra in locale i risultati con medium noto diverso (tenendo quelli con medium null)", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          results: [
            { id: "tmdb:1420", type: "movie", name: "Breakfast on Pluto" },
            { id: "tmdb:1420", type: "series", name: "New Girl" },
            { id: 85720, name: "Medium Ignoto" },
          ],
        }),
    });

    const data = await h.run("cerca", {
      tipo: "titolo",
      q: "New Girl",
      medium: "series",
      limit: 10,
    });
    expect(h.calls[0]?.path).toBe(
      "/api/ricerca?tipo=titolo&q=New+Girl&medium=series&limit=30",
    );
    expect(data.totale).toBe(2);
    expect(data.results).toEqual([
      {
        chiave: "tv:1420",
        tmdbId: 1420,
        medium: "series",
        titolo: "New Girl",
      },
      {
        tmdbId: 85720,
        medium: null,
        titolo: "Medium Ignoto",
        nota: CERCA_MEDIUM_NON_DEDUCIBILE_NOTA,
      },
    ]);
  });

  test("descrizione del tool e skill documentano medium esplicito, formato normalizzato e dettaglio_titolo", async () => {
    const { curatelaSkillFiles, profiliVotiSkillFiles } = await import("../skills");
    const h = createHarness({ handler: () => jsonResponse({ results: [] }) });
    const desc = h.byName.get("cerca")!.description;
    expect(desc).toContain("medium");
    expect(desc).toContain("dettaglio_titolo");
    expect(desc).toContain("tentativi");
    expect(desc).toContain("chiave");
    expect(profiliVotiSkillFiles()["SKILL.md"]).toContain("dettaglio_titolo");
    expect(curatelaSkillFiles()["SKILL.md"]).toContain("`yaca cerca");
    expect(YACA_SYSTEM_PROMPT).toMatch(/medium.*esplicito/i);
  });

  test("con medium e limit piccolo chiede un buffer ampio a YACA prima del filtro locale", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          results: [
            { id: "tmdb:1", type: "movie", name: "Film 1" },
            { id: "tmdb:2", type: "movie", name: "Film 2" },
            { id: "tmdb:3", type: "movie", name: "Film 3" },
            { id: 66573, media_type: "tv", name: "The Good Place", first_air_date: "2016-09-19" },
          ],
        }),
    });
    const res = await h.run("cerca", {
      tipo: "titolo",
      q: "The Good Place",
      medium: "series",
      limit: 3,
    });
    expect(h.calls[0]?.path).toBe(
      "/api/ricerca?tipo=titolo&q=The+Good+Place&medium=series&limit=30",
    );
    expect(res.totale).toBe(1);
    expect((res.results as Array<Record<string, unknown>>)[0]).toMatchObject({
      chiave: "tv:66573",
      medium: "series",
    });
  });
});
