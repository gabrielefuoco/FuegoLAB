import { describe, expect, test } from "bun:test";
import type { ToolContext } from "@core/registry/types";
import { createFilmDetailService, createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

/**
 * Ticket 01 — segnali fail-closed: `segna_gusto` e `togli_gusto` non inviano mai
 * a YACA un `tmdbId` numerico nudo (incidente *New Girl* → *Breakfast on Pluto*, id 1420).
 */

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

interface HarnessOptions {
  /** Risposta per le rotte `/meta/...`; default: 1420 ambiguo (film + serie), 603 solo film. */
  onMeta?: (call: RecordedCall) => Response;
}

function createHarness(options: HarnessOptions = {}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(typeof input === "string" ? input : input.toString());
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);

    if (call.path === "/api/profilo") {
      return jsonResponse({
        userId: "u1",
        configVersion: "v1",
        hostUrl: "https://yaca.test",
      });
    }
    if (call.path.includes("/meta/")) {
      if (options.onMeta) return options.onMeta(call);
      if (call.path.includes("/meta/movie/tmdb:movie:1420.json")) {
        return jsonResponse({ meta: { name: "Breakfast on Pluto", releaseInfo: "2005" } });
      }
      if (call.path.includes("/meta/series/tmdb:series:1420.json")) {
        return jsonResponse({ meta: { name: "New Girl", releaseInfo: "2011-2018" } });
      }
      if (call.path.includes("/meta/movie/tmdb:movie:603.json")) {
        return jsonResponse({ meta: { name: "Matrix", releaseInfo: "1999" } });
      }
      return jsonResponse({}, 404);
    }
    if (call.path.startsWith("/api/agent/v1/signals")) {
      if (call.method === "POST") {
        const body = call.body as { tmdbId: string | number; tipo: string };
        return jsonResponse({
          profileId: "p_gen",
          tmdbId: body.tmdbId,
          tipo: body.tipo,
          source: "agent",
        });
      }
      return jsonResponse({ profileId: "p_gen", rimosso: true });
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-test",
  });
  const detail = createFilmDetailService({ yaca, cacheTtlMs: 0 });
  const tools = createTools(makeCtx(), { yaca, detail });
  const byName = new Map(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown>) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return JSON.parse(text) as Record<string, unknown>;
  };

  const signalCalls = () => calls.filter((c) => c.path.startsWith("/api/agent/v1/signals"));
  return { calls, signalCalls, run };
}

describe("ticket 01 — segnali fail-closed (mai un tmdbId nudo)", () => {
  test("1420 senza medium né chiave: sia segna_gusto sia togli_gusto rifiutano con medium_ambiguo", async () => {
    const h = createHarness();

    const add = await h.run("segna_gusto", { tmdbId: 1420, tipo: "loved" });
    expect(add.status).toBe("error");
    expect(add.code).toBe("medium_ambiguo");
    expect(String(add.message)).toMatch(/1420/);
    expect(String(add.message)).toMatch(/film e serie/);

    const del = await h.run("togli_gusto", { tmdbId: 1420, tipo: "loved" });
    expect(del.status).toBe("error");
    expect(del.code).toBe("medium_ambiguo");
    expect(String(del.message)).toMatch(/1420/);

    expect(h.signalCalls()).toHaveLength(0);
  });

  test("verifica impossibile (meta irraggiungibile/503 o titolo assente): rifiuto che chiede il medium, nessuna scrittura", async () => {
    // 1) Meta irraggiungibile (503)
    const down = createHarness({
      onMeta: () =>
        jsonResponse({ error: { code: "motore_giu", message: "YACA offline" } }, 503),
    });
    const addDown = await down.run("segna_gusto", { tmdbId: 603, tipo: "watched" });
    expect(addDown.status).toBe("error");
    expect(addDown.code).toBe("medium_ambiguo");
    expect(String(addDown.message)).toMatch(/film o una serie/i);
    expect(String(addDown.message)).toMatch(/medium/i);

    const delDown = await down.run("togli_gusto", { tmdbId: 603, tipo: "watched" });
    expect(delDown.status).toBe("error");
    expect(delDown.code).toBe("medium_ambiguo");
    expect(down.signalCalls()).toHaveLength(0);

    // 2) Titolo non trovato su nessun medium (404 / no_meta)
    const missing = createHarness({ onMeta: () => jsonResponse({}, 404) });
    const addMissing = await missing.run("segna_gusto", { tmdbId: 999999, tipo: "liked" });
    expect(addMissing.status).toBe("error");
    expect(addMissing.code).toBe("medium_ambiguo");
    expect(String(addMissing.message)).toMatch(/999999/);
    expect(missing.signalCalls()).toHaveLength(0);

    // 3) Errore di rete durante la verifica meta
    const netFail = createHarness({
      onMeta: () => {
        throw new Error("ECONNREFUSED");
      },
    });
    const addNet = await netFail.run("segna_gusto", { tmdbId: 603, tipo: "liked" });
    expect(addNet.status).toBe("error");
    expect(addNet.code).toBe("medium_ambiguo");
    expect(netFail.signalCalls()).toHaveLength(0);
  });

  test("chiave tipizzata o medium esplicito: invia sempre tv:<id> / movie:<id> senza interrogare i meta", async () => {
    const h = createHarness();

    await h.run("segna_gusto", { tmdbId: "tv:1420", tipo: "loved" });
    await h.run("segna_gusto", { tmdbId: 1420, tipo: "liked", medium: "movie" });
    await h.run("togli_gusto", { tmdbId: "tv:1420", tipo: "loved" });
    await h.run("togli_gusto", { tmdbId: 1420, tipo: "liked", medium: "movie" });

    expect(h.calls.some((c) => c.path.includes("/meta/"))).toBe(false);
    const writes = h.signalCalls();
    expect(writes).toHaveLength(4);
    expect((writes[0]!.body as { tmdbId: string }).tmdbId).toBe("tv:1420");
    expect((writes[1]!.body as { tmdbId: string }).tmdbId).toBe("movie:1420");
    expect(writes[2]!.path).toBe("/api/agent/v1/signals?tmdbId=tv%3A1420&tipo=loved");
    expect(writes[3]!.path).toBe("/api/agent/v1/signals?tmdbId=movie%3A1420&tipo=liked");
  });

  test("conflitto tra chiave tipizzata e medium esplicito: rifiuto locale anche su togli_gusto", async () => {
    const h = createHarness();

    const add = await h.run("segna_gusto", {
      tmdbId: "tv:1420",
      tipo: "loved",
      medium: "movie",
    });
    expect(add.status).toBe("error");
    expect(add.code).toBe("richiesta_non_valida");

    const del = await h.run("togli_gusto", {
      tmdbId: "movie:1420",
      tipo: "loved",
      medium: "series",
    });
    expect(del.status).toBe("error");
    expect(del.code).toBe("richiesta_non_valida");

    expect(h.signalCalls()).toHaveLength(0);
  });

  test("tmdbId nudo presente su un solo medium (603): risolve e invia movie:603", async () => {
    const h = createHarness();

    await h.run("segna_gusto", { tmdbId: 603, tipo: "watched" });
    await h.run("togli_gusto", { tmdbId: 603, tipo: "watched" });

    const writes = h.signalCalls();
    expect(writes).toHaveLength(2);
    expect((writes[0]!.body as { tmdbId: string }).tmdbId).toBe("movie:603");
    expect(writes[1]!.path).toBe("/api/agent/v1/signals?tmdbId=movie%3A603&tipo=watched");
  });
});
