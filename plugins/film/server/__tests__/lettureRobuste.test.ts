import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  DEFAULT_YACA_READ_CACHE_TTL_MS,
  DEFAULT_YACA_READ_TIMEOUT_MS,
  createYacaClient,
} from "../yacaClient";
import {
  buildReadCacheKey,
  isCacheableReadPath,
  isWriteInvalidatingRequest,
} from "../readCache";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCtx(instanceId = "inst-1"): ToolContext {
  return {
    userId: "user-1",
    instanceId,
    chatInstanceId: instanceId,
    authorId: "user-1",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: () => {},
  };
}

describe("readCache helpers", () => {
  test("chiave canonica separa istanza, profilo, path e ordina la query", () => {
    const a = buildReadCacheKey("inst-1", "/api/agent/v1/rows?dettagli=1&profileId=p1");
    const b = buildReadCacheKey("inst-1", "/api/agent/v1/rows?profileId=p1&dettagli=1");
    const otherProfile = buildReadCacheKey("inst-1", "/api/agent/v1/rows?profileId=p2&dettagli=1");
    const otherInstance = buildReadCacheKey("inst-2", "/api/agent/v1/rows?profileId=p1&dettagli=1");
    const otherPath = buildReadCacheKey("inst-1", "/api/agent/v1/state?profileId=p1&dettagli=1");

    expect(a).toBe(b);
    expect(a).not.toBe(otherProfile);
    expect(a).not.toBe(otherInstance);
    expect(a).not.toBe(otherPath);
  });

  test("allowlist cache include solo le letture costose e mai endpoint auth/segreti", () => {
    expect(isCacheableReadPath("/api/agent/v1/state")).toBe(true);
    expect(isCacheableReadPath("/api/agent/v1/seeds?profileId=p1")).toBe(true);
    expect(isCacheableReadPath("/api/agent/v1/rows?dettagli=1")).toBe(true);
    expect(isCacheableReadPath("/api/agent/v1/cure")).toBe(true);
    expect(isCacheableReadPath("/api/profilo/cataloghi")).toBe(true);
    expect(isCacheableReadPath("/api/profilo/libreria")).toBe(true);
    expect(isCacheableReadPath("/api/agent/v1/stremio/addon")).toBe(true);
    expect(isCacheableReadPath("/api/agent/v1/stremio/profili")).toBe(true);
    expect(isCacheableReadPath("/api/agent/v1/stremio/profili/sp1/addon")).toBe(true);
    expect(isCacheableReadPath("/api/agent/v1/stremio/libreria?soloSospetti=1")).toBe(true);

    expect(isCacheableReadPath("/api/agent/v1/auth")).toBe(false);
    expect(isCacheableReadPath("/api/agent/v1/auth/revoke")).toBe(false);
    expect(isCacheableReadPath("/api/ricerca?q=matrix")).toBe(false);
    expect(isCacheableReadPath("/api/agent/v1/neighbors?tmdbId=603")).toBe(false);
  });

  test("isWriteInvalidatingRequest riconosce mutazioni/compile ed esclude POST di lettura", () => {
    expect(isWriteInvalidatingRequest("GET", "/api/agent/v1/state")).toBe(false);
    expect(isWriteInvalidatingRequest("POST", "/api/configurazione/anteprima")).toBe(false);
    expect(isWriteInvalidatingRequest("POST", "/api/agent/v1/explain")).toBe(false);
    expect(isWriteInvalidatingRequest("POST", "/api/agent/v1/semi/dettagli")).toBe(false);

    expect(isWriteInvalidatingRequest("PUT", "/api/agent/v1/cure")).toBe(true);
    expect(isWriteInvalidatingRequest("POST", "/api/agent/v1/compile")).toBe(true);
    expect(isWriteInvalidatingRequest("POST", "/api/agent/v1/signals")).toBe(true);
    expect(isWriteInvalidatingRequest("DELETE", "/api/profilo/libreria/123")).toBe(true);
    expect(isWriteInvalidatingRequest("PATCH", "/api/profilo/profili/p1")).toBe(true);
  });
});

describe("ticket 01 — cache breve, single-flight, invalidazione e retry/semaforo", () => {
  test("costanti di default coerenti col ticket", () => {
    expect(DEFAULT_YACA_READ_TIMEOUT_MS).toBe(30_000);
    expect(DEFAULT_YACA_READ_CACHE_TTL_MS).toBeGreaterThanOrEqual(3_000);
    expect(DEFAULT_YACA_READ_CACHE_TTL_MS).toBeLessThanOrEqual(10_000);
  });

  test("cache hit dentro il TTL, scadenza dopo il TTL e isolamento mutazioni del chiamante", async () => {
    let clock = 1_000;
    let calls = 0;
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 5_000,
      readRetryDelaysMs: [],
      now: () => clock,
      getSecret: () => "tok-1",
      fetchImpl: (async () => {
        calls += 1;
        return jsonResponse({ versie: calls, righe: [{ nome: `Riga ${calls}` }] });
      }) as unknown as typeof fetch,
    });

    const first = (await yaca.requestForInstance("inst-1", "/api/agent/v1/rows?dettagli=1")) as {
      versie: number;
      righe: Array<{ nome: string }>;
    };
    expect(first.versie).toBe(1);
    expect(calls).toBe(1);

    // Mutare la risposta restituita non deve inquinare la voce in cache.
    first.righe[0]!.nome = "INQUINATA";

    clock += 2_000;
    const second = (await yaca.requestForInstance("inst-1", "/api/agent/v1/rows?dettagli=1")) as {
      versie: number;
      righe: Array<{ nome: string }>;
    };
    expect(second.versie).toBe(1);
    expect(second.righe[0]!.nome).toBe("Riga 1");
    expect(calls).toBe(1);

    // Oltre il TTL deve rifare la chiamata HTTP.
    clock += 3_001;
    const third = (await yaca.requestForInstance("inst-1", "/api/agent/v1/rows?dettagli=1")) as {
      versie: number;
    };
    expect(third.versie).toBe(2);
    expect(calls).toBe(2);
  });

  test("single-flight deduplica richieste GET identiche concorrenti", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 5_000,
      readRetryDelaysMs: [],
      getSecret: () => "tok-1",
      fetchImpl: (async () => {
        calls += 1;
        await gate;
        return jsonResponse({ ok: true, count: calls });
      }) as unknown as typeof fetch,
    });

    const p1 = yaca.requestForInstance("inst-1", "/api/agent/v1/state");
    const p2 = yaca.requestForInstance("inst-1", "/api/agent/v1/state");
    const p3 = yaca.requestForInstance("inst-1", "/api/agent/v1/state");

    await Promise.resolve();
    release();

    const [r1, r2, r3] = (await Promise.all([p1, p2, p3])) as Array<{ count: number }>;
    expect(calls).toBe(1);
    expect(r1.count).toBe(1);
    expect(r2.count).toBe(1);
    expect(r3.count).toBe(1);
  });

  test("nessun leak di cache tra profili o istanze diverse", async () => {
    const seen: string[] = [];
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 5_000,
      readRetryDelaysMs: [],
      getSecret: (inst) => `tok-${inst}`,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const auth = new Headers(init?.headers).get("authorization") ?? "";
        const tag = `${auth}|${url.pathname}${url.search}`;
        seen.push(tag);
        return jsonResponse({ tag });
      }) as unknown as typeof fetch,
    });

    const a = await yaca.requestForInstance("inst-A", "/api/agent/v1/state?profileId=p1");
    const b = await yaca.requestForInstance("inst-A", "/api/agent/v1/state?profileId=p2");
    const c = await yaca.requestForInstance("inst-B", "/api/agent/v1/state?profileId=p1");
    const a2 = await yaca.requestForInstance("inst-A", "/api/agent/v1/state?profileId=p1");

    expect(a).not.toEqual(b);
    expect(a).not.toEqual(c);
    expect(a2).toEqual(a);
    expect(seen).toHaveLength(3);
  });

  test("scrittura e compilazione invalidano la cache letture dell'istanza; POST anteprima no", async () => {
    let stateVersion = 1;
    let stateCalls = 0;
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 10_000,
      readRetryDelaysMs: [],
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url.pathname === "/api/agent/v1/state") {
          stateCalls += 1;
          return jsonResponse({ version: stateVersion });
        }
        if (method === "POST" && url.pathname === "/api/configurazione/anteprima") {
          return jsonResponse({ cards: [] });
        }
        if (method === "PUT" && url.pathname === "/api/agent/v1/cure") {
          stateVersion = 2;
          return jsonResponse({ versione: 2 });
        }
        if (method === "POST" && url.pathname === "/api/agent/v1/compile") {
          stateVersion = 3;
          return jsonResponse({ ok: true });
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    expect(await yaca.requestForInstance("inst-1", "/api/agent/v1/state")).toEqual({ version: 1 });
    expect(stateCalls).toBe(1);

    // POST anteprima è di lettura: non deve invalidare `/state`.
    await yaca.requestForInstance("inst-1", "/api/configurazione/anteprima", {
      method: "POST",
      body: JSON.stringify({ id: "cat-1", type: "movie" }),
    });
    expect(await yaca.requestForInstance("inst-1", "/api/agent/v1/state")).toEqual({ version: 1 });
    expect(stateCalls).toBe(1);

    // Scrittura cura → invalida `/state`.
    await yaca.requestForInstance("inst-1", "/api/agent/v1/cure", {
      method: "PUT",
      body: JSON.stringify({ operazioni: [] }),
    });
    expect(await yaca.requestForInstance("inst-1", "/api/agent/v1/state")).toEqual({ version: 2 });
    expect(stateCalls).toBe(2);

    // Compilazione → invalida `/state`.
    await yaca.requestForInstance("inst-1", "/api/agent/v1/compile", { method: "POST" });
    expect(await yaca.requestForInstance("inst-1", "/api/agent/v1/state")).toEqual({ version: 3 });
    expect(stateCalls).toBe(3);
  });

  test("una GET lenta partita prima di una scrittura non ripopola la cache con dati stantii", async () => {
    let releaseStale!: () => void;
    const staleGate = new Promise<void>((resolve) => {
      releaseStale = resolve;
    });
    let getCount = 0;

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 10_000,
      readRetryDelaysMs: [],
      readConcurrency: 4,
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "PUT" && url.pathname === "/api/agent/v1/cure") {
          return jsonResponse({ ok: true });
        }
        getCount += 1;
        if (getCount === 1) {
          await staleGate;
          return jsonResponse({ version: "stale" });
        }
        return jsonResponse({ version: "fresh" });
      }) as unknown as typeof fetch,
    });

    const staleRead = yaca.requestForInstance("inst-1", "/api/agent/v1/cure");
    await Promise.resolve();
    await yaca.requestForInstance("inst-1", "/api/agent/v1/cure", {
      method: "PUT",
      body: JSON.stringify({}),
    });
    releaseStale();
    expect(await staleRead).toEqual({ version: "stale" });

    // La lettura successiva deve andare al server e ottenere "fresh".
    expect(await yaca.requestForInstance("inst-1", "/api/agent/v1/cure")).toEqual({
      version: "fresh",
    });
    expect(getCount).toBe(2);
  });

  test("gli errori non vengono mai cachati", async () => {
    let attempts = 0;
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 10_000,
      readRetryDelaysMs: [],
      getSecret: () => "tok-1",
      fetchImpl: (async () => {
        attempts += 1;
        if (attempts === 1) return jsonResponse({ error: { code: "boom", message: "fail" } }, 503);
        return jsonResponse({ ok: true });
      }) as unknown as typeof fetch,
    });

    await expect(yaca.requestForInstance("inst-1", "/api/agent/v1/state")).rejects.toThrow();
    expect(await yaca.requestForInstance("inst-1", "/api/agent/v1/state")).toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  test("retry breve su timeout e 502/503/504; nessun retry su 400/401/404", async () => {
    // Timeout al primo tentativo -> successo al secondo.
    let timeoutCalls = 0;
    const yacaTimeout = createYacaClient({
      baseUrl: "https://yaca.test",
      readTimeoutMs: 25,
      readRetryDelaysMs: [0, 0],
      readCacheTtlMs: 0,
      getSecret: () => "tok-1",
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        timeoutCalls += 1;
        if (timeoutCalls === 1) {
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        }
        return jsonResponse({ ok: true });
      }) as unknown as typeof fetch,
    });
    expect(await yacaTimeout.requestForInstance("inst-1", "/api/agent/v1/state")).toEqual({
      ok: true,
    });
    expect(timeoutCalls).toBe(2);

    // 502 / 503 / 504 ritentati.
    for (const status of [502, 503, 504] as const) {
      let calls = 0;
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        readRetryDelaysMs: [0, 0],
        readCacheTtlMs: 0,
        getSecret: () => "tok-1",
        fetchImpl: (async () => {
          calls += 1;
          if (calls < 3) return jsonResponse({ error: { code: "temp", message: "tmp" } }, status);
          return jsonResponse({ status });
        }) as unknown as typeof fetch,
      });
      expect(await yaca.requestForInstance("inst-1", "/api/agent/v1/seeds")).toEqual({ status });
      expect(calls).toBe(3);
    }

    // 400 / 401 / 404 MAI ritentati.
    for (const status of [400, 401, 404] as const) {
      let calls = 0;
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        readRetryDelaysMs: [0, 0],
        readCacheTtlMs: 0,
        getSecret: () => "tok-1",
        fetchImpl: (async () => {
          calls += 1;
          return jsonResponse({ error: { code: "err", message: "no" } }, status);
        }) as unknown as typeof fetch,
      });
      await expect(yaca.requestForInstance("inst-1", "/api/agent/v1/cure")).rejects.toThrow();
      expect(calls).toBe(1);
    }
  });

  test("semaforo condiviso limita la concorrenza tra letture diverse e vicini", async () => {
    let active = 0;
    let peak = 0;
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readConcurrency: 2,
      readRetryDelaysMs: [],
      readCacheTtlMs: 0,
      getSecret: () => "tok-1",
      fetchImpl: (async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
        return jsonResponse({ ok: true });
      }) as unknown as typeof fetch,
    });

    await Promise.all([
      yaca.requestForInstance("inst-1", "/api/agent/v1/state"),
      yaca.requestForInstance("inst-1", "/api/agent/v1/seeds"),
      yaca.requestForInstance("inst-1", "/api/agent/v1/rows"),
      yaca.requestForInstance("inst-1", "/api/agent/v1/cure"),
      yaca.neighborsForInstance("inst-1", "?tmdbId=603"),
    ]);

    expect(peak).toBeLessThanOrEqual(2);
    expect(peak).toBeGreaterThanOrEqual(1);
  });

  test("tool stato avvia /state e /seeds in parallelo", async () => {
    const started: string[] = [];
    let releaseBoth!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readConcurrency: 2,
      readRetryDelaysMs: [],
      readCacheTtlMs: 5_000,
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname;
        started.push(path);
        if (started.includes("/api/agent/v1/state") && started.includes("/api/agent/v1/seeds")) {
          releaseBoth();
        }
        await Promise.race([
          bothStarted,
          new Promise((resolve) => setTimeout(resolve, 50)),
        ]);
        if (path === "/api/agent/v1/state") {
          return jsonResponse({
            versioni: { artefatto: "v1", ricetta: "r1" },
            profilo: { id: "p1", nome: "Gabriele", tipo: "generale", attivo: true },
            semi: { totale: 1, loved: 0, liked: 0, watched: 1, libreria: 0 },
            righe: [],
            cura: { versione: 1, operazioni: 0, aggiornataIl: null },
            compilata: null,
            segnaliDopo: 0,
          });
        }
        return jsonResponse({ semi: [] });
      }) as unknown as typeof fetch,
    });

    const tools = createTools(makeCtx(), { yaca });
    const stato = tools.find((t: CustomToolDefinition) => t.name === "stato")!;
    const out = await stato.execute("call-stato", {}, undefined, undefined, {} as any);
    const data = JSON.parse((out.content[0] as { text: string }).text) as Record<string, unknown>;

    expect(started).toContain("/api/agent/v1/state");
    expect(started).toContain("/api/agent/v1/seeds");
    expect(started).toHaveLength(2);
    expect(data.profilo).toEqual({
      id: "p1",
      nome: "Gabriele",
      tipo: "generale",
      attivo: true,
    });
  });
});
