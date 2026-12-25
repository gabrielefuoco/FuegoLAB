import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import {
  DEFAULT_YACA_PREVIEW_CACHE_TTL_MS,
  DEFAULT_YACA_PREVIEW_CONCURRENCY,
  createYacaClient,
} from "../yacaClient";
import { createFilmDetailService } from "../detail";
import { mountFilmRoutes } from "../routes";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeRows(count: number, extra: Record<string, unknown> = {}) {
  return Array.from({ length: count }, (_, idx) => ({
    rowId: `r_${idx + 1}`,
    catalog_id: `cat_${idx + 1}`,
    nome: `Riga ${idx + 1}`,
    ordine: idx + 1,
    origine: "motore",
    stato: "accesa",
    medium: "movie",
    semi: [600 + idx],
    ...extra,
  }));
}

function makePreview(id: string, version: number, type: "movie" | "series" = "movie") {
  return {
    id,
    name: `Nome ${id}`,
    type,
    cards: [
      {
        id: `tmdb:${type === "series" ? "tv" : "movie"}:100`,
        titolo: `Titolo ${id} v${version}`,
        anno: "2024",
        poster: `https://yaca.test/posters/${id}-v${version}.jpg`,
        type,
      },
    ],
    total: 1,
  };
}

describe("ticket film-v8/13 — cache anteprime per riga (SWR) e concorrenza", () => {
  test("costanti di default coerenti con il ticket", () => {
    expect(DEFAULT_YACA_PREVIEW_CACHE_TTL_MS).toBe(60_000);
    expect(DEFAULT_YACA_PREVIEW_CONCURRENCY).toBe(8);
  });

  test("seconda chiamata e scrittura generica non rifanno chiamate /anteprima", async () => {
    let clock = 1_000;
    let rowsCalls = 0;
    let previewCalls = 0;
    let rowName = "Prima";

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 5_000,
      previewCacheTtlMs: 60_000,
      readRetryDelaysMs: [],
      now: () => clock,
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && path === "/api/agent/v1/rows") {
          rowsCalls += 1;
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: [
              {
                rowId: "r_1",
                catalog_id: "cat_1",
                nome: rowName,
                ordine: 1,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [603],
              },
            ],
          });
        }
        if (method === "POST" && path === "/api/configurazione/anteprima") {
          previewCalls += 1;
          return jsonResponse(makePreview("cat_1", previewCalls));
        }
        if (method === "PUT" && path === "/api/agent/v1/cure") {
          rowName = "Aggiornata";
          return jsonResponse({ versione: 2 });
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    const first = await yaca.getRowsForInstance("inst-1");
    expect(rowsCalls).toBe(1);
    expect(previewCalls).toBe(1);
    expect(first.righe[0]?.nome).toBe("Prima");
    expect(first.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");

    // Mutare la card restituita non deve inquinare la cache anteprime.
    first.righe[0]!.card[0]!.titolo = "INQUINATA";

    // Seconda chiamata entro il TTL: 0 chiamate /rows e 0 /anteprima.
    clock += 2_000;
    const second = await yaca.getRowsForInstance("inst-1");
    expect(rowsCalls).toBe(1);
    expect(previewCalls).toBe(1);
    expect(second.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");

    // Una scrittura invalida `readCache` (/rows), ma NON la cache anteprime.
    await yaca.putCureForInstance("inst-1", { operazioni: [] });
    const afterWrite = await yaca.getRowsForInstance("inst-1");
    expect(rowsCalls).toBe(2);
    expect(previewCalls).toBe(1);
    expect(afterWrite.righe[0]?.nome).toBe("Aggiornata");
    expect(afterWrite.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");
  });

  test("SWR: anteprima scaduta servita subito + refresh in background single-flight", async () => {
    let clock = 10_000;
    let previewCalls = 0;
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let refreshStarted!: () => void;
    const refreshStartedPromise = new Promise<void>((resolve) => {
      refreshStarted = resolve;
    });

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 5_000,
      previewCacheTtlMs: 60_000,
      readRetryDelaysMs: [],
      now: () => clock,
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        if (path === "/api/agent/v1/rows") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: makeRows(1),
          });
        }
        if ((init?.method ?? "GET").toUpperCase() === "POST" && path === "/api/configurazione/anteprima") {
          previewCalls += 1;
          if (previewCalls === 1) {
            return jsonResponse(makePreview("cat_1", 1));
          }
          refreshStarted();
          await refreshGate;
          return jsonResponse(makePreview("cat_1", 2));
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    const cold = await yaca.getRowsForInstance("inst-1");
    expect(cold.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");
    expect(previewCalls).toBe(1);

    // Oltre il TTL di 60 s: `getRowsForInstance` deve tornare subito con v1
    // senza aspettare `refreshGate`.
    clock += 60_001;
    const staleA = await yaca.getRowsForInstance("inst-1");
    const staleB = await yaca.getRowsForInstance("inst-1");
    expect(staleA.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");
    expect(staleB.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");

    await refreshStartedPromise;
    // Single-flight: due chiamate stale concorrenti avviano un solo refresh.
    expect(previewCalls).toBe(2);

    releaseRefresh();
    await new Promise((resolve) => setTimeout(resolve, 15));

    const refreshed = await yaca.getRowsForInstance("inst-1");
    expect(refreshed.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v2");
    expect(previewCalls).toBe(2);
  });

  test("errore durante il refresh in background non rompe la voce stale", async () => {
    let clock = 1_000;
    let previewCalls = 0;

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 0,
      previewCacheTtlMs: 60_000,
      readRetryDelaysMs: [],
      now: () => clock,
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname;
        if (path === "/api/agent/v1/rows") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: makeRows(1),
          });
        }
        if (path === "/api/configurazione/anteprima") {
          previewCalls += 1;
          if (previewCalls === 1) return jsonResponse(makePreview("cat_1", 1));
          return jsonResponse({ error: { code: "boom", message: "fail" } }, 500);
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    const first = await yaca.getRowsForInstance("inst-1");
    expect(first.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");

    clock += 60_001;
    const second = await yaca.getRowsForInstance("inst-1");
    expect(second.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(previewCalls).toBe(2);

    // La voce stale resta utilizzabile anche dopo il refresh fallito.
    const third = await yaca.getRowsForInstance("inst-1");
    expect(third.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v1");
  });

  test("invalidazione su disconnect/cambio segreto e isolamento istanza/profilo/type", async () => {
    let token = "tok-A";
    let previewCalls = 0;
    const seenKeys: string[] = [];

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 60_000,
      previewCacheTtlMs: 60_000,
      readRetryDelaysMs: [],
      getSecret: () => token,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.pathname === "/api/agent/v1/auth/revoke") {
          return jsonResponse({ ok: true });
        }
        if (url.pathname === "/api/agent/v1/rows") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: makeRows(1),
          });
        }
        if (url.pathname === "/api/configurazione/anteprima") {
          previewCalls += 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            id?: string;
            type?: string;
            profileId?: string;
          };
          const auth = new Headers(init?.headers).get("authorization") ?? "";
          seenKeys.push(`${auth}|${body.profileId ?? "active"}|${body.id}|${body.type}`);
          return jsonResponse(makePreview(body.id ?? "cat_1", previewCalls, body.type as "movie" | "series"));
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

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
      resolveInstance: () => "inst-1",
      getRole: () => "owner",
      deleteSecret: () => {
        token = "tok-B";
      },
      yaca,
      detail: createFilmDetailService({ yaca }),
    });

    // Profilo p1 e profilo p2 sono voci separate.
    await yaca.getRowsForInstance("inst-1", "p1");
    await yaca.getRowsForInstance("inst-1", "p2");
    await yaca.getRowsForInstance("inst-1", "p1");
    expect(previewCalls).toBe(2);

    // Istanza diversa: voce separata.
    await yaca.getRowsForInstance("inst-2", "p1");
    expect(previewCalls).toBe(3);

    // Disconnect invalida solo l'istanza disconnessa (`inst-1`), non `inst-2`.
    const res = await app.request("/film/disconnect?instance=inst-1", {
      method: "POST",
    });
    expect(res.status).toBe(200);

    const afterDisconnect = await yaca.getRowsForInstance("inst-1", "p1");
    expect(afterDisconnect.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v4");
    expect(previewCalls).toBe(4);

    // `inst-2` è ancora in cache.
    const inst2Again = await yaca.getRowsForInstance("inst-2", "p1");
    expect(inst2Again.righe[0]?.card[0]?.titolo).toBe("Titolo cat_1 v3");
    expect(previewCalls).toBe(4);

    expect(seenKeys[3]).toContain("Bearer tok-B|p1|cat_1|movie");
  });

  test("idratazione a freddo rispetta concorrenza 8 senza essere strozzata da readConcurrency=2", async () => {
    let active = 0;
    let peak = 0;
    let previewCalls = 0;

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readConcurrency: 2,
      readRetryDelaysMs: [],
      previewCacheTtlMs: 60_000,
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        if (path === "/api/agent/v1/rows") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: makeRows(16),
          });
        }
        if (path === "/api/configurazione/anteprima") {
          previewCalls += 1;
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 25));
          active -= 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as { id?: string };
          return jsonResponse(makePreview(body.id ?? "x", 1));
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    const t0 = performance.now();
    const res = await yaca.getRowsForInstance("inst-1");
    const elapsedColdMs = performance.now() - t0;

    expect(res.righe).toHaveLength(16);
    expect(previewCalls).toBe(16);
    expect(peak).toBeGreaterThan(2);
    expect(peak).toBeLessThanOrEqual(8);

    const t1 = performance.now();
    const resWarm = await yaca.getRowsForInstance("inst-1");
    const elapsedWarmMs = performance.now() - t1;

    expect(resWarm.righe).toHaveLength(16);
    expect(previewCalls).toBe(16);
    expect(elapsedWarmMs).toBeLessThan(elapsedColdMs);
  });

  test("errori 409/404 anteprima non vengono cachati e righe spente senza titoli saltano la cache", async () => {
    let previewCalls = 0;
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 0,
      previewCacheTtlMs: 60_000,
      readRetryDelaysMs: [],
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        if (path === "/api/agent/v1/rows") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: [
              {
                rowId: "r_spenta",
                catalog_id: "cat_spenta",
                nome: "Spenta vuota",
                ordine: 1,
                origine: "motore",
                stato: "spenta",
                medium: "movie",
                semi: [],
                titoli: [],
              },
              {
                rowId: "r_err",
                catalog_id: "cat_err",
                nome: "Errore transitorio",
                ordine: 2,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [1],
              },
            ],
          });
        }
        if (path === "/api/configurazione/anteprima") {
          previewCalls += 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as { id?: string };
          if (previewCalls === 1) {
            return jsonResponse({ error: { code: "riga_spenta", message: "spenta" } }, 409);
          }
          return jsonResponse(makePreview(body.id ?? "cat_err", 1));
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    const first = await yaca.getRowsForInstance("inst-1");
    expect(previewCalls).toBe(1);
    expect(first.righe[0]?.cardSorgente).toBe("vuota");
    expect(first.righe[1]?.cardErrore).toBeDefined();

    // Il 409 non è stato cachato: la chiamata successiva ritenta e riesce.
    const second = await yaca.getRowsForInstance("inst-1");
    expect(previewCalls).toBe(2);
    expect(second.righe[1]?.cardErrore).toBeUndefined();
    expect(second.righe[1]?.cardSorgente).toBe("anteprima");
  });
});
