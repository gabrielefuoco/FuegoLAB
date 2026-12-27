import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { SessionUser } from "@core/auth/auth";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { errorHandler, jsonError } from "@core/http/errors";
import { createInstanceResolver } from "@core/instances";
import {
  SecretDecryptionError,
  SecretNotConfiguredError,
  SecretNotSetError,
} from "@core/secrets/errors";
import type {
  PluginSecretDeleter,
  PluginSecretReader,
  PluginSecretWriter,
} from "@core/secrets/service";
import {
  DEFAULT_YACA_BASE_URL,
  createFilmBackendApp,
  createYacaClient,
  filmBackendApp,
  resolveYacaBaseUrl,
} from "../index";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function makeFakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "green",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createHarness(options: {
  getSecret?: PluginSecretReader;
  setSecret?: PluginSecretWriter;
  deleteSecret?: PluginSecretDeleter;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}) {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema: coreSchema });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
    .values([
      {
        id: "user-owner",
        name: "Titolare",
        email: "owner@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-member",
        name: "Membro",
        email: "member@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-outsider",
        name: "Estraneo",
        email: "outsider@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  db.insert(coreSchema.instances)
    .values({
      id: "inst-film-1",
      appId: "film",
      name: "Cinema",
      createdAt: now,
    })
    .run();

  db.insert(coreSchema.instanceMembers)
    .values([
      {
        instanceId: "inst-film-1",
        userId: "user-owner",
        role: "owner",
      },
      {
        instanceId: "inst-film-1",
        userId: "user-member",
        role: "member",
      },
    ])
    .run();

  cleanups.push(() => sqlite.close());

  const pluginApp = createFilmBackendApp({
    db,
    resolveInstance: createInstanceResolver(db),
    getSecret: options.getSecret,
    setSecret: options.setSecret ?? (() => {}),
    deleteSecret: options.deleteSecret ?? (() => {}),
    yaca: {
      baseUrl: options.baseUrl ?? "https://yaca.test",
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs ?? 200,
    },
  });

  const router = new Hono<AppEnv>();
  router.onError(errorHandler);
  router.use("/api/*", async (c, next) => {
    const userId = c.req.header("x-test-user");
    if (!userId) return jsonError(c, "UNAUTHENTICATED", "Non autenticato", 401);
    c.set("user", makeFakeUser(userId));
    await next();
  });

  const api = new Hono<AppEnv>();
  pluginApp.mountRoutes?.(api);
  router.route("/api", api);

  const call = (
    method: string,
    url: string,
    init: { user?: string; body?: unknown } = {},
  ) =>
    router.request(url, {
      method,
      headers: {
        "x-test-user": init.user ?? "user-owner",
        ...(init.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });

  return { pluginApp, call };
}

function captureConsole(): { logs: string[]; restore: () => void } {
  const logs: string[] = [];
  const origLog = console.log;
  const origInfo = console.info;
  const origWarn = console.warn;
  const origError = console.error;
  const push = (...args: unknown[]) => {
    logs.push(args.map((arg) => String(arg)).join(" "));
  };
  console.log = push;
  console.info = push;
  console.warn = push;
  console.error = push;
  return {
    logs,
    restore: () => {
      console.log = origLog;
      console.info = origInfo;
      console.warn = origWarn;
      console.error = origError;
    },
  };
}

describe("plugin film — dichiarazione e client YACA", () => {
  test("dichiara id, capability, segreto token, agente yaca e istanza Cinema", () => {
    expect(filmBackendApp.id).toBe("film");
    expect(filmBackendApp.capabilities.tablePrefix).toBe("film_");
    expect(filmBackendApp.capabilities.routePrefix).toBe("/film");
    expect(filmBackendApp.defaultInstanceName).toBe("Cinema");
    expect(filmBackendApp.secrets).toEqual([
      { key: "token", label: "Token API YACA" },
    ]);
    expect(Object.keys(filmBackendApp.agents)).toEqual(["yaca"]);
    expect(filmBackendApp.agents.yaca?.name).toBe("YACA");
  });

  test("resolveYacaBaseUrl usa il default e rimuove gli slash finali", () => {
    expect(resolveYacaBaseUrl("")).toBe(DEFAULT_YACA_BASE_URL);
    expect(resolveYacaBaseUrl("https://yaca.example.com///")).toBe(
      "https://yaca.example.com",
    );
  });

  test("client YACA normalizza errori {error:{code,message}} e timeout", async () => {
    const clientErr = createYacaClient({
      baseUrl: "https://yaca.test",
      fetchImpl: (async () =>
        jsonResponse(
          { error: { code: "richiesta_non_valida", message: "Parametro errato" } },
          400,
        )) as unknown as typeof fetch,
    });

    await expect(clientErr.listProfiles("tok-1")).rejects.toMatchObject({
      code: "richiesta_non_valida",
      message: "Parametro errato",
      status: 400,
    });

    const clientTimeout = createYacaClient({
      baseUrl: "https://yaca.test",
      timeoutMs: 30,
      fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })) as unknown as typeof fetch,
    });

    await expect(clientTimeout.listProfiles("tok-1")).rejects.toMatchObject({
      code: "timeout",
      status: 503,
      kind: "timeout",
    });
  });
});

describe("plugin film — onboarding Stremio", () => {
  test("onboarding felice scambia authKey, salva il token con setSecret e non lo restituisce al client", async () => {
    const captured = captureConsole();
    cleanups.push(captured.restore);

    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const savedSecrets: Array<{
      instanceId: string;
      key: string;
      value: string;
      updatedBy?: string;
    }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method: init?.method ?? "GET", body });

      if (url === "https://api.strem.io/api/login") {
        return jsonResponse({ result: { authKey: "stremio-secret-key-xyz" } });
      }
      if (url === "https://yaca.test/api/agent/v1/auth") {
        return jsonResponse({
          token: "yaca-bearer-token-super-secret",
          userId: "usr_1",
          // Contratto medium-esplicito: `/auth` espone `tipo` e `attivo` per ogni profilo,
          // così l'onboarding non deve fare una seconda lettura dei profili.
          profiles: [
            { id: "p_gen", name: "Generale", tipo: "generale", attivo: false },
            { id: "p_ani", name: "Anime", tipo: "anime", attivo: true },
          ],
          activeProfileId: "p_ani",
        });
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    const { call } = createHarness({
      fetchImpl,
      setSecret: (instanceId, key, value, updatedBy) => {
        savedSecrets.push({ instanceId, key, value, updatedBy });
      },
    });
    const res = await call("POST", "/api/film/onboarding?instance=inst-film-1", {
      body: { email: "mario@example.com", password: "PasswordSegreta123!" },
    });

    expect(res.status).toBe(200);
    const rawText = await res.text();
    expect(rawText).not.toContain("yaca-bearer-token-super-secret");
    expect(rawText).not.toContain("token");
    const data = JSON.parse(rawText);
    expect(data).toEqual({
      connected: true,
      profiles: [
        { id: "p_gen", name: "Generale", tipo: "generale", attivo: false },
        { id: "p_ani", name: "Anime", tipo: "anime", attivo: true },
      ],
      activeProfileId: "p_ani",
    });

    expect(savedSecrets).toEqual([
      {
        instanceId: "inst-film-1",
        key: "token",
        value: "yaca-bearer-token-super-secret",
        updatedBy: "user-owner",
      },
    ]);

    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      url: "https://api.strem.io/api/login",
      method: "POST",
      body: { email: "mario@example.com", password: "PasswordSegreta123!" },
    });
    expect(calls[1]).toEqual({
      url: "https://yaca.test/api/agent/v1/auth",
      method: "POST",
      body: {
        stremioAuthKey: "stremio-secret-key-xyz",
        label: "fuegolab-inst-film-1",
      },
    });

    const allLogs = captured.logs.join("\n");
    expect(allLogs).not.toContain("PasswordSegreta123!");
    expect(allLogs).not.toContain("stremio-secret-key-xyz");
    expect(allLogs).not.toContain("yaca-bearer-token-super-secret");
  });

  test("credenziali Stremio rifiutate (HTTP 200 con error o 401)", async () => {
    const fetch200Err = (async () =>
      jsonResponse({ error: "Wrong email or password", code: 1 })) as unknown as typeof fetch;
    const h1 = createHarness({ fetchImpl: fetch200Err });
    const r1 = await h1.call("POST", "/api/film/onboarding?instance=inst-film-1", {
      body: { email: "bad@example.com", password: "wrong" },
    });
    expect(r1.status).toBe(401);
    const b1 = (await r1.json()) as { code: string; message: string };
    expect(b1.code).toBe("credenziali_stremio_non_valide");
    expect(b1.message).toMatch(/Credenziali Stremio non valide/i);

    const fetch401 = (async () => jsonResponse({}, 401)) as unknown as typeof fetch;
    const h2 = createHarness({ fetchImpl: fetch401 });
    const r2 = await h2.call("POST", "/api/film/onboarding?instance=inst-film-1", {
      body: { email: "bad@example.com", password: "wrong" },
    });
    expect(r2.status).toBe(401);
    expect(((await r2.json()) as { code: string }).code).toBe(
      "credenziali_stremio_non_valide",
    );
  });

  test("YACA senza account associato (401 su /auth) restituisce errore distinto", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.strem.io")) {
        return jsonResponse({ result: { authKey: "valid-key" } });
      }
      return jsonResponse(
        { error: { code: "non_autenticato", message: "Account assente" } },
        401,
      );
    }) as unknown as typeof fetch;

    const { call } = createHarness({ fetchImpl });
    const res = await call("POST", "/api/film/onboarding?instance=inst-film-1", {
      body: { email: "noaccount@example.com", password: "ok" },
    });

    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.message).toMatch(/Nessun account YACA/i);
  });

  test("YACA giù o AGENT_API spenta (404) restituisce 503 leggibile", async () => {
    const fetchDown = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.strem.io")) {
        return jsonResponse({ result: { authKey: "valid-key" } });
      }
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    const hDown = createHarness({ fetchImpl: fetchDown });
    const rDown = await hDown.call("POST", "/api/film/onboarding?instance=inst-film-1", {
      body: { email: "a@example.com", password: "ok" },
    });
    expect(rDown.status).toBe(503);
    expect(((await rDown.json()) as { message: string }).message).toMatch(
      /non è raggiungibile/i,
    );

    const fetch404 = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.strem.io")) {
        return jsonResponse({ result: { authKey: "valid-key" } });
      }
      return jsonResponse(
        { error: { code: "non_trovato", message: "Disabilitato" } },
        404,
      );
    }) as unknown as typeof fetch;

    const hOff = createHarness({ fetchImpl: fetch404 });
    const rOff = await hOff.call("POST", "/api/film/onboarding?instance=inst-film-1", {
      body: { email: "a@example.com", password: "ok" },
    });
    expect(rOff.status).toBe(503);
    expect(((await rOff.json()) as { code: string }).code).toBe(
      "agent_api_spenta",
    );
  });

  test("solo il titolare può chiamare onboarding e disconnect (membro 403, estraneo 404)", async () => {
    const { call } = createHarness({});

    const rMember = await call("POST", "/api/film/onboarding?instance=inst-film-1", {
      user: "user-member",
      body: { email: "a@example.com", password: "ok" },
    });
    expect(rMember.status).toBe(403);

    const rOutsider = await call("POST", "/api/film/onboarding?instance=inst-film-1", {
      user: "user-outsider",
      body: { email: "a@example.com", password: "ok" },
    });
    expect(rOutsider.status).toBe(404);

    const rDiscMember = await call("POST", "/api/film/disconnect?instance=inst-film-1", {
      user: "user-member",
    });
    expect(rDiscMember.status).toBe(403);
  });
});

describe("plugin film — status e disconnessione", () => {
  test("status senza segreto restituisce disconnected senza chiamare YACA", async () => {
    let called = false;
    const { call } = createHarness({
      getSecret: (instanceId, key) => {
        throw new SecretNotSetError(instanceId, key);
      },
      fetchImpl: (async () => {
        called = true;
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    const res = await call("GET", "/api/film/status?instance=inst-film-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      connected: false,
      status: "disconnected",
      profiles: [],
      activeProfileId: null,
      baseUrl: "https://yaca.test",
    });
    expect(called).toBe(false);
  });

  test("status collegato usa Bearer da getSecret e non espone mai il token", async () => {
    const captured = { authHeader: null as string | null };
    const { call } = createHarness({
      getSecret: (_instanceId, key) => {
        expect(key).toBe("token");
        return "tok-segreto-mai-esposto";
      },
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        expect(url).toBe("https://yaca.test/api/profilo/profili");
        captured.authHeader = new Headers(init?.headers).get("Authorization");
        return jsonResponse({
          profili: [
            { id: "p1", name: "Famiglia", tipo: "generale", attivo: false },
            { id: "p2", name: "Bambini", tipo: "bambini", attivo: true },
          ],
          attivo: "p2",
        });
      }) as unknown as typeof fetch,
    });

    const res = await call("GET", "/api/film/status?instance=inst-film-1");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("tok-segreto-mai-esposto");
    expect(captured.authHeader).toBe("Bearer tok-segreto-mai-esposto");
    expect(JSON.parse(text)).toEqual({
      connected: true,
      status: "ok",
      profiles: [
        { id: "p1", name: "Famiglia", tipo: "generale", attivo: false },
        { id: "p2", name: "Bambini", tipo: "bambini", attivo: true },
      ],
      activeProfileId: "p2",
      baseUrl: "https://yaca.test",
    });
  });

  test("status gestisce SECRETS_KEY assente, decifratura fallita, 401 e YACA giù", async () => {
    const hNoKey = createHarness({
      getSecret: () => {
        throw new SecretNotConfiguredError();
      },
    });
    const rNoKey = await (await hNoKey.call("GET", "/api/film/status?instance=inst-film-1")).json();
    expect(rNoKey.status).toBe("error");
    expect(rNoKey.errorCode).toBe("secrets_not_configured");

    const hDecrypt = createHarness({
      getSecret: (instanceId, key) => {
        throw new SecretDecryptionError(instanceId, key);
      },
    });
    const rDecrypt = await (
      await hDecrypt.call("GET", "/api/film/status?instance=inst-film-1")
    ).json();
    expect(rDecrypt.status).toBe("error");
    expect(rDecrypt.errorCode).toBe("secret_decryption_failed");

    const h401 = createHarness({
      getSecret: () => "tok-scaduto",
      fetchImpl: (async () =>
        jsonResponse(
          { error: { code: "non_autenticato", message: "Token revocato" } },
          401,
        )) as unknown as typeof fetch,
    });
    const r401 = await (await h401.call("GET", "/api/film/status?instance=inst-film-1")).json();
    expect(r401.connected).toBe(false);
    expect(r401.status).toBe("error");
    expect(r401.errorCode).toBe("non_autenticato");
    expect(r401.error).toBe("Token revocato");

    const hDown = createHarness({
      getSecret: () => "tok-valido",
      fetchImpl: (async () => {
        throw new TypeError("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    const rDown = await (await hDown.call("GET", "/api/film/status?instance=inst-film-1")).json();
    expect(rDown.connected).toBe(false);
    expect(rDown.status).toBe("error");
    expect(rDown.errorCode).toBe("motore_giu");
  });

  test("disconnect revoca su YACA col Bearer e cancella il segreto anche con YACA giù", async () => {
    const captured = { seenAuth: null as string | null };
    const deletedOk: Array<{ instanceId: string; key: string }> = [];
    const hOk = createHarness({
      getSecret: () => "tok-da-revocare",
      deleteSecret: (instanceId, key) => {
        deletedOk.push({ instanceId, key });
      },
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        expect(url).toBe("https://yaca.test/api/agent/v1/auth/revoke");
        expect(init?.method).toBe("POST");
        captured.seenAuth = new Headers(init?.headers).get("Authorization");
        return jsonResponse({ success: true });
      }) as unknown as typeof fetch,
    });

    const rOk = await hOk.call("POST", "/api/film/disconnect?instance=inst-film-1");
    expect(rOk.status).toBe(200);
    expect(await rOk.json()).toEqual({ revoked: true });
    expect(captured.seenAuth).toBe("Bearer tok-da-revocare");
    expect(deletedOk).toEqual([{ instanceId: "inst-film-1", key: "token" }]);

    const deletedDown: Array<{ instanceId: string; key: string }> = [];
    const hDown = createHarness({
      getSecret: () => "tok-da-revocare",
      deleteSecret: (instanceId, key) => {
        deletedDown.push({ instanceId, key });
      },
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    const rDown = await hDown.call("POST", "/api/film/disconnect?instance=inst-film-1");
    expect(rDown.status).toBe(200);
    const bodyDown = (await rDown.json()) as { revoked: boolean; warning?: string };
    expect(bodyDown.revoked).toBe(false);
    expect(bodyDown.warning).toMatch(/YACA non è raggiungibile/i);
    expect(deletedDown).toEqual([{ instanceId: "inst-film-1", key: "token" }]);
  });
});

describe("plugin film — home viva sola lettura (ticket 02)", () => {
  test("GET /api/film/state inoltra profileId, usa Bearer e mappa 401/404/5xx/timeout/token mancante", async () => {
    const seen: Array<{ url: string; method: string; auth: string | null }> = [];
    const hOk = createHarness({
      getSecret: () => "tok-home-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        seen.push({
          url,
          method: init?.method ?? "GET",
          auth: new Headers(init?.headers).get("Authorization"),
        });
        return jsonResponse({
          versioni: { artefatto: "a1b2", ricetta: "c3d4", istantanea: "ist_1" },
          profilo: { id: "p_ani", nome: "Anime", tipo: "anime", attivo: true },
          semi: { totale: 12, loved: 3, liked: 4, watched: 4, libreria: 1 },
          righe: [
            {
              rowId: "r_1",
              nome: "Mecha",
              ordine: 1,
              origine: "agente",
              semi: 2,
              stato: "accesa",
            },
          ],
          cura: { versione: 3, operazioni: 2, aggiornataIl: "2026-12-23T15:00:00.000Z" },
          compilata: { il: "2026-12-23T15:01:00.000Z", durataMs: 2100, esito: "ok" },
          segnaliDopo: 2,
        });
      }) as unknown as typeof fetch,
    });

    const rOk = await hOk.call("GET", "/api/film/state?instance=inst-film-1&profileId=p_ani");
    expect(rOk.status).toBe(200);
    const body = await rOk.json();
    expect(body.profilo).toEqual({ id: "p_ani", nome: "Anime", tipo: "anime", attivo: true });
    expect(body.segnaliDopo).toBe(2);
    expect(body.cura.versione).toBe(3);
    expect(seen).toEqual([
      {
        url: "https://yaca.test/api/agent/v1/state?profileId=p_ani",
        method: "GET",
        auth: "Bearer tok-home-1",
      },
    ]);

    const hMissing = createHarness({
      getSecret: (instanceId, key) => {
        throw new SecretNotSetError(instanceId, key);
      },
    });
    expect((await hMissing.call("GET", "/api/film/state?instance=inst-film-1")).status).toBe(409);

    for (const [status, expectedStatus] of [
      [401, 401],
      [404, 404],
      [500, 503],
    ] as const) {
      const hErr = createHarness({
        getSecret: () => "tok-home-1",
        fetchImpl: (async () =>
          jsonResponse(
            { error: { code: `err_${status}`, message: `Errore ${status}` } },
            status,
          )) as unknown as typeof fetch,
      });
      const res = await hErr.call("GET", "/api/film/state?instance=inst-film-1");
      expect(res.status).toBe(expectedStatus);
      expect(((await res.json()) as { code: string }).code).toBe(`err_${status}`);
    }

    const hTimeout = createHarness({
      getSecret: () => "tok-home-1",
      timeoutMs: 25,
      fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })) as unknown as typeof fetch,
    });
    const rTimeout = await hTimeout.call("GET", "/api/film/state?instance=inst-film-1");
    expect(rTimeout.status).toBe(503);
    expect(((await rTimeout.json()) as { code: string }).code).toBe("timeout");
  });

  test("GET /api/film/rows ordina per ordine, idrata poster, gestisce fallback catalog_id null ed errore singola riga", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const h = createHarness({
      getSecret: () => "tok-rows-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });

        if (url === "https://yaca.test/api/agent/v1/rows?profileId=p_1") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_42" },
            righe: [
              {
                rowId: "r_third",
                catalog_id: null,
                nome: "Senza catalogo",
                ordine: 3,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [1420, 603],
                // Caso reale della fusione cross-medium: la riga è `movie` ma tra i semi
                // c'è la serie 1420 — la chiave tipizzata dice il medium giusto.
                semiChiavi: ["tv:1420", "movie:603"],
                titoli: [{ key: "movie:603", tmdbId: 603, medium: "movie", punteggio: 0.9, anime: false }],
              },
              {
                rowId: "r_second",
                catalog_id: "yaca_broken_series",
                nome: "Serie con errore",
                ordine: 2,
                origine: "motore",
                stato: "accesa",
                medium: "series",
                semi: [1399],
                titoli: [],
              },
              {
                rowId: "r_first",
                catalog_id: "yaca_ok_movie",
                nome: "Sci-fi",
                ordine: 1,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [603, 604],
                titoli: [],
              },
            ],
          });
        }

        if (url === "https://yaca.test/api/configurazione/anteprima" && method === "POST") {
          if (body.id === "yaca_ok_movie") {
            return jsonResponse({
              cards: [
                {
                  id: "tt0133093",
                  titolo: "Matrix",
                  anno: "1999",
                  poster: "/posters/matrix.jpg",
                  type: "movie",
                  voto: 8.7,
                },
                {
                  id: "tt1375666",
                  titolo: "Inception",
                  anno: "2010",
                  poster: "https://cdn.example.com/inception.jpg",
                  type: "movie",
                },
              ],
            });
          }
          if (body.id === "yaca_broken_series") {
            return jsonResponse(
              { error: { code: "non_disponibile", message: "Anteprima fallita" } },
              500,
            );
          }
        }

        return jsonResponse({}, 404);
      }) as unknown as typeof fetch,
    });

    const res = await h.call("GET", "/api/film/rows?instance=inst-film-1&profileId=p_1");
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.totaleRighe).toBe(3);
    expect(data.troncato).toBe(false);
    expect(data.righe.map((r: { rowId: string }) => r.rowId)).toEqual([
      "r_first",
      "r_second",
      "r_third",
    ]);

    // Riga 1: anteprima riuscita, URL poster relativo risolto su YACA
    expect(data.righe[0].cardSorgente).toBe("anteprima");
    // `semiChiavi` viaggia nel DTO: dichiarata se c'è, altrimenti ripiego dal medium della riga.
    expect(data.righe[0].semiChiavi).toEqual(["movie:603", "movie:604"]);
    expect(data.righe[1].semiChiavi).toEqual(["tv:1399"]);
    expect(data.righe[0].card).toEqual([
      {
        id: "tt0133093",
        titolo: "Matrix",
        anno: "1999",
        poster: "https://yaca.test/posters/matrix.jpg",
        type: "movie",
        voto: 8.7,
      },
      {
        id: "tt1375666",
        titolo: "Inception",
        anno: "2010",
        poster: "https://cdn.example.com/inception.jpg",
        type: "movie",
      },
    ]);

    // Riga 2: errore singola anteprima non rompe la risposta
    expect(data.righe[1].cardSorgente).toBe("vuota");
    expect(data.righe[1].card).toEqual([]);
    expect(data.righe[1].cardErrore).toBe("Anteprima fallita");

    // Riga 3: senza catalog_id, fallback ai titoli senza poster con nota esplicita
    expect(data.righe[2].cardSorgente).toBe("titoli");
    // La chiave dichiarata da YACA comanda sul medium della riga (tv:1420 ≠ movie:1420).
    expect(data.righe[2].semi).toEqual([1420, 603]);
    expect(data.righe[2].semiChiavi).toEqual(["tv:1420", "movie:603"]);
    expect(data.righe[2].cardNota).toMatch(/catalog_id/i);
    expect(data.righe[2].card).toEqual([
      {
        id: "movie:603",
        titolo: null,
        anno: "",
        poster: null,
        type: "movie",
        tmdbId: 603,
      },
    ]);

    // Verifica type esplicito e nessuna scrittura indesiderata verso YACA
    const previewBodies = calls
      .filter((c) => c.url.endsWith("/api/configurazione/anteprima"))
      .map((c) => c.body);
    expect(previewBodies).toEqual(
      expect.arrayContaining([
        { id: "yaca_ok_movie", type: "movie", profileId: "p_1" },
        { id: "yaca_broken_series", type: "series", profileId: "p_1" },
      ]),
    );
    expect(
      calls.some((c) =>
        /\/(compile|cure|signals)/.test(c.url) || ["PUT", "PATCH", "DELETE"].includes(c.method),
      ),
    ).toBe(false);
  });

  test("GET /api/film/rows limita a massimo 24 righe", async () => {
    let previewCount = 0;
    const h = createHarness({
      getSecret: () => "tok-cap",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/agent/v1/rows")) {
          return jsonResponse({
            versioni: { artefatto: null, ricetta: null, istantanea: "ist_cap" },
            righe: Array.from({ length: 26 }, (_, i) => ({
              rowId: `r_${i + 1}`,
              catalog_id: `cat_${i + 1}`,
              nome: `Riga ${i + 1}`,
              ordine: i + 1,
              origine: "motore",
              stato: "accesa",
              medium: "movie",
              semi: [],
              titoli: [],
            })),
          });
        }
        previewCount++;
        return jsonResponse({ cards: [] });
      }) as unknown as typeof fetch,
    });

    const res = await h.call("GET", "/api/film/rows?instance=inst-film-1");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.totaleRighe).toBe(26);
    expect(data.troncato).toBe(true);
    expect(data.righe).toHaveLength(24);
    expect(previewCount).toBe(24);
  });

  test("GET /api/film/profili e POST /api/film/profili/attiva", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const h = createHarness({
      getSecret: () => "tok-prof",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        calls.push({ url, method });

        if (url === "https://yaca.test/api/profilo/profili" && method === "GET") {
          return jsonResponse({
            profili: [
              { id: "p_1", name: "Generale", tipo: "generale", attivo: true },
              { id: "p_2", name: "Anime", tipo: "anime", attivo: false },
            ],
            attivo: "p_1",
          });
        }
        if (url === "https://yaca.test/api/profilo/profili/p_2/attiva" && method === "POST") {
          return jsonResponse({
            profili: [
              { id: "p_1", name: "Generale", tipo: "generale" },
              { id: "p_2", name: "Anime", tipo: "anime" },
            ],
            attivo: "p_2",
            configVersion: "cfgV2",
            manifestChanged: true,
          });
        }
        return jsonResponse({ error: { code: "non_trovato", message: "Profilo assente" } }, 404);
      }) as unknown as typeof fetch,
    });

    const rList = await h.call("GET", "/api/film/profili?instance=inst-film-1");
    expect(rList.status).toBe(200);
    expect((await rList.json()).activeProfileId).toBe("p_1");

    const rBad = await h.call("POST", "/api/film/profili/attiva?instance=inst-film-1", {
      body: { profileId: "   " },
    });
    expect(rBad.status).toBe(400);

    const rSwitch = await h.call("POST", "/api/film/profili/attiva?instance=inst-film-1", {
      body: { profileId: "p_2" },
    });
    expect(rSwitch.status).toBe(200);
    expect(await rSwitch.json()).toEqual({
      profiles: [
        { id: "p_1", name: "Generale", tipo: "generale", attivo: false },
        { id: "p_2", name: "Anime", tipo: "anime", attivo: true },
      ],
      activeProfileId: "p_2",
      configVersion: "cfgV2",
      manifestChanged: true,
    });

    const r404 = await h.call("POST", "/api/film/profili/attiva?instance=inst-film-1", {
      body: { profileId: "p_missing" },
    });
    expect(r404.status).toBe(404);

    expect(calls.some((c) => c.method === "DELETE" || c.method === "PUT")).toBe(false);
  });

  test("GET /api/film/install compone manifestUrl dai campi reali e segnala dati mancanti senza inventare", async () => {
    const hReady = createHarness({
      getSecret: () => "tok-inst",
      fetchImpl: (async () =>
        jsonResponse({
          userId: "usr_abc",
          email: "privata@example.com",
          addonUuid: "uuid_xyz",
          activeProfileId: "p_1",
          configVersion: "v9k8",
          apiKeys: { stremio: true, tmdb: "non-esporre" },
        })) as unknown as typeof fetch,
    });

    const rReady = await hReady.call("GET", "/api/film/install?instance=inst-film-1");
    expect(rReady.status).toBe(200);
    const readyText = await rReady.text();
    expect(readyText).not.toContain("privata@example.com");
    expect(readyText).not.toContain("non-esporre");
    expect(JSON.parse(readyText)).toEqual({
      ready: true,
      manifestUrl: "https://yaca.test/usr_abc/v9k8/manifest.json",
      userId: "usr_abc",
      addonUuid: "uuid_xyz",
      configVersion: "v9k8",
      activeProfileId: "p_1",
      hostUrl: "https://yaca.test",
      hostUrlSource: "configured",
      missing: [],
    });

    const hHost = createHarness({
      getSecret: () => "tok-inst",
      fetchImpl: (async () =>
        jsonResponse({
          userId: "usr_abc",
          configVersion: "v1",
          hostUrl: "https://custom.yaca.example///",
        })) as unknown as typeof fetch,
    });
    const rHost = await (await hHost.call("GET", "/api/film/install?instance=inst-film-1")).json();
    expect(rHost.manifestUrl).toBe("https://custom.yaca.example/usr_abc/v1/manifest.json");
    expect(rHost.hostUrlSource).toBe("yaca");

    const hMissing = createHarness({
      getSecret: () => "tok-inst",
      fetchImpl: (async () =>
        jsonResponse({
          userId: "usr_abc",
          configVersion: null,
          activeProfileId: "p_1",
        })) as unknown as typeof fetch,
    });
    const rMissing = await (
      await hMissing.call("GET", "/api/film/install?instance=inst-film-1")
    ).json();
    expect(rMissing.ready).toBe(false);
    expect(rMissing.manifestUrl).toBeNull();
    expect(rMissing.missing).toEqual(["configVersion"]);
    expect(rMissing.message).toMatch(/configVersion/);
  });
});

describe("plugin film — rotte proxy cura, compile e istantanee (ticket 09)", () => {
  test("GET /api/film/cure e PUT /api/film/cure inoltrano metodo, path, body e Bearer senza merge", async () => {
    const seen: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
    const h = createHarness({
      getSecret: () => "tok-cure",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        seen.push({
          url,
          method: init?.method ?? "GET",
          auth: new Headers(init?.headers).get("Authorization"),
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        if (url.includes("/api/agent/v1/rows")) {
          return jsonResponse({ righe: [{ rowId: "r_1", nome: "Uno", ordine: 1 }] });
        }
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profileId: "p_1",
          versione: init?.method === "PUT" ? 3 : 2,
          operazioni: [{ op: "riga.stato", rowId: "r_1", acceso: false }],
          aggiornataIl: "2026-12-23T18:00:00.000Z",
        });
      }) as unknown as typeof fetch,
    });

    const rGet = await h.call("GET", "/api/film/cure?instance=inst-film-1&profileId=p_1");
    expect(rGet.status).toBe(200);
    expect((await rGet.json()).versione).toBe(2);

    const rPut = await h.call("PUT", "/api/film/cure?instance=inst-film-1", {
      body: {
        expectedVersion: 2,
        operazioni: [{ op: "riga.stato", rowId: "r_1", acceso: false }],
      },
    });
    expect(rPut.status).toBe(200);
    expect((await rPut.json()).versione).toBe(3);

    expect(seen).toEqual([
      {
        url: "https://yaca.test/api/agent/v1/cure?profileId=p_1",
        method: "GET",
        auth: "Bearer tok-cure",
        body: undefined,
      },
      {
        url: "https://yaca.test/api/agent/v1/rows",
        method: "GET",
        auth: "Bearer tok-cure",
        body: undefined,
      },
      {
        url: "https://yaca.test/api/agent/v1/cure",
        method: "PUT",
        auth: "Bearer tok-cure",
        body: {
          operazioni: [{ op: "riga.stato", rowId: "r_1", acceso: false }],
          expectedVersion: 2,
        },
      },
    ]);

    // Corpo malformato rifiutato lato plugin
    const rInvalid = await h.call("PUT", "/api/film/cure?instance=inst-film-1", {
      body: { expectedVersion: -1, operazioni: "non-array" },
    });
    expect(rInvalid.status).toBe(400);
  });

  test("PUT /api/film/cure inoltra 400 richiesta_non_valida e 409 conflitto_versione leggibili", async () => {
    for (const [status, code, message] of [
      [400, "richiesta_non_valida", "Nome oltre 32 caratteri"],
      [409, "conflitto_versione", "Versione cura obsoleta"],
    ] as const) {
      const h = createHarness({
        getSecret: () => "tok-cure",
        fetchImpl: (async () =>
          jsonResponse({ error: { code, message } }, status)) as unknown as typeof fetch,
      });
      const res = await h.call("PUT", "/api/film/cure?instance=inst-film-1", {
        body: { operazioni: [{ op: "riga.stato", rowId: "r_1", acceso: false }], expectedVersion: 1 },
      });
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ code, message });
    }
  });

  test("POST /api/film/compile supporta body vuoto o profileId e mappa 409/503/timeout", async () => {
    const seen: Array<{ url: string; method: string; body: unknown }> = [];
    const hOk = createHarness({
      getSecret: () => "tok-comp",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        seen.push({
          url,
          method: init?.method ?? "GET",
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        return jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
          id: "ist_2",
          creataIl: "2026-12-23T19:00:00.000Z",
          durataMs: 1200,
          righe: [],
        });
      }) as unknown as typeof fetch,
    });

    const rEmpty = await hOk.call("POST", "/api/film/compile?instance=inst-film-1");
    expect(rEmpty.status).toBe(200);
    expect((await rEmpty.json()).id).toBe("ist_2");

    const rWithProfile = await hOk.call("POST", "/api/film/compile?instance=inst-film-1", {
      body: { profileId: "p_ani" },
    });
    expect(rWithProfile.status).toBe(200);

    expect(seen).toEqual([
      { url: "https://yaca.test/api/agent/v1/compile", method: "POST", body: undefined },
      { url: "https://yaca.test/api/agent/v1/compile", method: "POST", body: { profileId: "p_ani" } },
    ]);

    const h409 = createHarness({
      getSecret: () => "tok-comp",
      fetchImpl: (async () =>
        jsonResponse(
          { error: { code: "compilazione_in_corso", message: "Già in corso" } },
          409,
        )) as unknown as typeof fetch,
    });
    const r409 = await h409.call("POST", "/api/film/compile?instance=inst-film-1");
    expect(r409.status).toBe(409);
    expect(await r409.json()).toEqual({
      code: "compilazione_in_corso",
      message: "Già in corso",
    });

    const h503 = createHarness({
      getSecret: () => "tok-comp",
      fetchImpl: (async () =>
        jsonResponse(
          { error: { code: "motore_giu", message: "Motore non raggiungibile" } },
          503,
        )) as unknown as typeof fetch,
    });
    const r503 = await h503.call("POST", "/api/film/compile?instance=inst-film-1");
    expect(r503.status).toBe(503);
    expect(await r503.json()).toEqual({
      code: "motore_giu",
      message: "Motore non raggiungibile",
    });

    const hTimeout = createHarness({
      getSecret: () => "tok-comp",
      timeoutMs: 25,
      fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })) as unknown as typeof fetch,
    });
    const rTimeout = await hTimeout.call("POST", "/api/film/compile?instance=inst-film-1");
    expect(rTimeout.status).toBe(503);
    expect(((await rTimeout.json()) as { code: string }).code).toBe("timeout");
  });

  test("GET /api/film/istantanee e POST /api/film/istantanee/:id/attiva non esistono più", async () => {
    const h = createHarness({
      getSecret: () => "tok-snap",
      fetchImpl: (async () => jsonResponse({}, 404)) as unknown as typeof fetch,
    });

    const rList = await h.call("GET", "/api/film/istantanee?instance=inst-film-1");
    expect(rList.status).toBe(404);

    const rAct = await h.call("POST", "/api/film/istantanee/ist_1/attiva?instance=inst-film-1");
    expect(rAct.status).toBe(404);
  });
});

describe("plugin film — Esplora e anteprima (ticket 11)", () => {
  test("GET /api/film/esplora inoltra profileId, normalizza i gruppi, omette i vuoti e conserva i campi grafo", async () => {
    const seen: Array<{ url: string; method: string; auth: string | null }> = [];
    const h = createHarness({
      getSecret: () => "tok-esplora",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const headers = new Headers(init?.headers);
        seen.push({
          url,
          method: init?.method ?? "GET",
          auth: headers.get("authorization"),
        });
        if (url === "https://yaca.test/api/configurazione/preset") {
          return jsonResponse({
            presets: [
              { id: "preset_animazione", category: "👨‍👩‍👧‍👦 Bambini & Famiglia" },
            ],
          });
        }
        return jsonResponse({
          profiloId: "p_kids",
          tipo: "bambini",
          configVersion: "cfg-9",
          gruppi: {
            suggerimenti: [
              {
                id: "yaca_r_1_movie",
                nome: "Per famiglia",
                tipo: "bambini",
                media: "movie",
                stremioType: "movie",
                fonte: "grafo",
                attivo: true,
                ordine: 0,
                nomeFonte: "co_occ",
                confidenza: 0.82,
                semiRappresentativi: ["tmdb:862"],
                semiMembri: ["tmdb:862", "tmdb:12"],
              },
            ],
            watchlist: [],
            creazioni: [
              {
                id: "custom_1",
                nome: "Cartoni del weekend",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "creazione",
                attivo: false,
                ordine: null,
              },
            ],
            tutti: [
              {
                id: "yaca_preset_animazione",
                nome: "Animazione",
                tipo: "bambini",
                media: null,
                stremioType: "movie",
                fonte: "preset",
                attivo: true,
                ordine: 1,
              },
            ],
          },
        });
      }) as unknown as typeof fetch,
    });

    const res = await h.call(
      "GET",
      "/api/film/esplora?instance=inst-film-1&profileId=p_kids",
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(seen).toEqual([
      {
        url: "https://yaca.test/api/profilo/cataloghi?profileId=p_kids",
        method: "GET",
        auth: "Bearer tok-esplora",
      },
      {
        url: "https://yaca.test/api/configurazione/preset",
        method: "GET",
        auth: "Bearer tok-esplora",
      },
    ]);
    expect(body.profiloId).toBe("p_kids");
    expect(body.tipo).toBe("bambini");
    expect(body.configVersion).toBe("cfg-9");
    // Gruppo vuoto `watchlist` omesso
    expect(Object.keys(body.gruppi)).toEqual(["suggerimenti", "creazioni", "tutti"]);
    expect(body.gruppi.suggerimenti[0]).toEqual({
      id: "yaca_r_1_movie",
      nome: "Per famiglia",
      tipo: "bambini",
      media: "movie",
      stremioType: "movie",
      fonte: "grafo",
      attivo: true,
      ordine: 0,
      nomeFonte: "co_occ",
      confidenza: 0.82,
      semiRappresentativi: ["tmdb:862"],
      semiMembri: ["tmdb:862", "tmdb:12"],
    });
    expect(body.gruppi.suggerimenti[0].categoria).toBeUndefined();
    expect(body.gruppi.creazioni[0].categoria).toBeUndefined();
    expect(body.gruppi.tutti[0].categoria).toBe("👨‍👩‍👧‍👦 Bambini & Famiglia");
    // Non filtra lato client: la creazione `tipo: "film"` resta com'è
    expect(body.gruppi.creazioni[0].tipo).toBe("film");
  });

  test("GET /api/film/esplora arricchisce `tutti` con categorie preset (prefissi, cache per istanza, fallback 404/500)", async () => {
    let presetCalls = 0;
    let presetMode: "ok" | "404" | "500" = "ok";
    const h = createHarness({
      getSecret: () => "tok-esplora-cat",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "https://yaca.test/api/configurazione/preset") {
          presetCalls += 1;
          if (presetMode === "404") return jsonResponse({ error: "not found" }, 404);
          if (presetMode === "500") return jsonResponse({ error: "boom" }, 500);
          return jsonResponse({
            presets: [
              { id: "preset_pop_movies", category: " 🔥 Top & Trend " },
              { id: "yaca_preset_noir", category: "🕵️ Crimine, Mistero & Thriller" },
              { id: "preset_empty_cat", category: "   " },
            ],
          });
        }
        return jsonResponse({
          profiloId: "p_1",
          tipo: "generale",
          configVersion: "cfg-cat",
          gruppi: {
            watchlist: [
              {
                id: "wl_movie",
                nome: "Watchlist",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "watchlist",
                attivo: true,
                ordine: 0,
              },
            ],
            tutti: [
              {
                id: "preset_pop_movies",
                nome: "Popolari Film",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: false,
                ordine: null,
              },
              {
                id: "yaca_preset_preset_pop_movies",
                nome: "Popolari Film (prefissato)",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: false,
                ordine: null,
              },
              {
                id: "noir",
                nome: "Noir",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: false,
                ordine: null,
              },
              {
                id: "preset_empty_cat",
                nome: "Senza categoria",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: false,
                ordine: null,
              },
            ],
          },
        });
      }) as unknown as typeof fetch,
    });

    const r1 = await (await h.call("GET", "/api/film/esplora?instance=inst-film-1")).json();
    expect(presetCalls).toBe(1);
    expect(r1.gruppi.watchlist[0].categoria).toBeUndefined();
    expect(r1.gruppi.tutti.map((e: { categoria?: string }) => e.categoria)).toEqual([
      "🔥 Top & Trend",
      "🔥 Top & Trend",
      "🕵️ Crimine, Mistero & Thriller",
      undefined,
    ]);

    // Seconda chiamata sulla stessa istanza: hit sulla cache preset (TTL 60s)
    const r2 = await (await h.call("GET", "/api/film/esplora?instance=inst-film-1")).json();
    expect(presetCalls).toBe(1);
    expect(r2.gruppi.tutti[0].categoria).toBe("🔥 Top & Trend");

    // Istanza diversa + invalidazione cache: verificati direttamente sul client YACA
    let clientPresetCalls = 0;
    const client = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok-esplora-cat",
      readCacheTtlMs: 0,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "https://yaca.test/api/configurazione/preset") {
          clientPresetCalls += 1;
          return jsonResponse({
            presets: [{ id: "preset_pop_movies", category: "🔥 Top & Trend" }],
          });
        }
        return jsonResponse({
          profiloId: "p_1",
          tipo: "generale",
          gruppi: {
            tutti: [
              {
                id: "preset_pop_movies",
                nome: "Popolari Film",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: false,
                ordine: null,
              },
            ],
          },
        });
      }) as unknown as typeof fetch,
    });
    const c1 = await client.getExploreForInstance("inst-a");
    expect(c1.gruppi.tutti?.[0]?.categoria).toBe("🔥 Top & Trend");
    expect(clientPresetCalls).toBe(1);
    await client.getExploreForInstance("inst-a");
    expect(clientPresetCalls).toBe(1);
    const c2 = await client.getExploreForInstance("inst-b");
    expect(c2.gruppi.tutti?.[0]?.categoria).toBe("🔥 Top & Trend");
    expect(clientPresetCalls).toBe(2);
    client.invalidateReadCache("inst-a");
    await client.getExploreForInstance("inst-a");
    expect(clientPresetCalls).toBe(3);
    await client.getExploreForInstance("inst-b");
    expect(clientPresetCalls).toBe(3);

    // Fallback silenzioso su 404/500 dopo invalidazione cache
    const hFallback404 = createHarness({
      getSecret: () => "tok-esplora-cat",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "https://yaca.test/api/configurazione/preset") {
          return jsonResponse({}, 404);
        }
        return jsonResponse({
          profiloId: "p_1",
          tipo: "generale",
          gruppi: {
            tutti: [
              {
                id: "preset_pop_movies",
                nome: "Popolari Film",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: false,
                ordine: null,
              },
            ],
          },
        });
      }) as unknown as typeof fetch,
    });
    const res404 = await hFallback404.call("GET", "/api/film/esplora?instance=inst-film-1");
    expect(res404.status).toBe(200);
    expect((await res404.json()).gruppi.tutti[0].categoria).toBeUndefined();

    presetMode = "500";
    const hFallback500 = createHarness({
      getSecret: () => "tok-esplora-cat",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "https://yaca.test/api/configurazione/preset") {
          return jsonResponse({ error: "fail" }, 500);
        }
        return jsonResponse({
          profiloId: "p_1",
          tipo: "generale",
          gruppi: {
            tutti: [
              {
                id: "preset_pop_movies",
                nome: "Popolari Film",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: false,
                ordine: null,
              },
            ],
          },
        });
      }) as unknown as typeof fetch,
    });
    const res500 = await hFallback500.call("GET", "/api/film/esplora?instance=inst-film-1");
    expect(res500.status).toBe(200);
    expect((await res500.json()).gruppi.tutti[0].categoria).toBeUndefined();
    expect(presetMode).toBe("500");

    // Nessuna chiamata preset se manca il gruppo `tutti`
    let noTuttiPresetCalls = 0;
    const hNoTutti = createHarness({
      getSecret: () => "tok-esplora-cat",
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "https://yaca.test/api/configurazione/preset") {
          noTuttiPresetCalls += 1;
          return jsonResponse({ presets: [] });
        }
        return jsonResponse({
          profiloId: "p_1",
          tipo: "generale",
          gruppi: {
            watchlist: [
              {
                id: "wl_movie",
                nome: "Watchlist",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "watchlist",
                attivo: true,
                ordine: 0,
              },
            ],
          },
        });
      }) as unknown as typeof fetch,
    });
    expect((await hNoTutti.call("GET", "/api/film/esplora?instance=inst-film-1")).status).toBe(200);
    expect(noTuttiPresetCalls).toBe(0);
  });

  test("POST /api/film/esplora/attiva e /ordine inoltrano i campi veri di YACA nel body e validano i payload", async () => {
    const seen: Array<{
      url: string;
      method: string;
      auth: string | null;
      body: unknown;
    }> = [];
    const h = createHarness({
      getSecret: () => "tok-esplora-w",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const headers = new Headers(init?.headers);
        seen.push({
          url,
          method: init?.method ?? "GET",
          auth: headers.get("authorization"),
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        if (url.endsWith("/api/profilo/cataloghi/attiva")) {
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            id: "preset_noir",
            attivo: true,
            attivi: ["wl_movie", "preset_noir"],
            cataloghi: [
              { id: "wl_movie", ordine: 0 },
              { id: "preset_noir", ordine: 1 },
            ],
            configVersion: "cfg-10",
            manifestChanged: true,
          });
        }
        if (url.endsWith("/api/profilo/cataloghi/ordine")) {
          return jsonResponse({
            profiloId: "p_1",
            tipo: "generale",
            attivi: ["preset_noir", "wl_movie"],
            cataloghi: [
              { id: "preset_noir", ordine: 0 },
              { id: "wl_movie", ordine: 1 },
            ],
            configVersion: "cfg-11",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch,
    });

    const badToggle = await h.call("POST", "/api/film/esplora/attiva?instance=inst-film-1", {
      body: { id: "preset_noir", attivo: "si" },
    });
    expect(badToggle.status).toBe(400);

    const badOrder = await h.call("POST", "/api/film/esplora/ordine?instance=inst-film-1", {
      body: { ids: [123] },
    });
    expect(badOrder.status).toBe(400);

    const toggleRes = await h.call(
      "POST",
      "/api/film/esplora/attiva?instance=inst-film-1&profileId=p_1",
      { body: { id: "preset_noir", attivo: true } },
    );
    expect(toggleRes.status).toBe(200);
    expect((await toggleRes.json()).attivi).toEqual(["wl_movie", "preset_noir"]);

    const orderRes = await h.call(
      "POST",
      "/api/film/esplora/ordine?instance=inst-film-1",
      { body: { ids: ["preset_noir", "wl_movie"], profileId: "p_1" } },
    );
    expect(orderRes.status).toBe(200);
    expect((await orderRes.json()).attivi).toEqual(["preset_noir", "wl_movie"]);

    expect(seen).toEqual([
      {
        url: "https://yaca.test/api/profilo/cataloghi/attiva",
        method: "POST",
        auth: "Bearer tok-esplora-w",
        body: { id: "preset_noir", attivo: true, profileId: "p_1" },
      },
      {
        url: "https://yaca.test/api/profilo/cataloghi/ordine",
        method: "POST",
        auth: "Bearer tok-esplora-w",
        body: { ids: ["preset_noir", "wl_movie"], profileId: "p_1" },
      },
    ]);
  });

  test("POST /api/film/anteprima inoltra type esplicito, limita a 20 card e restituisce diagnosi", async () => {
    const seenBodies: unknown[] = [];
    const h = createHarness({
      getSecret: () => "tok-prev",
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenBodies.push(
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        );
        const cards = Array.from({ length: 25 }, (_, i) => ({
          id: `tmdb:tv:${i + 1}`,
          titolo: `Serie ${i + 1}`,
          anno: "2024",
          poster: i === 0 ? "/posters/1.jpg" : `https://img.test/${i + 1}.jpg`,
          type: "series",
          voto: 8.1,
          durata: 45,
          badgeIta: true,
        }));
        return jsonResponse({
          name: "Serie Top",
          type: "tv",
          cards,
          diagnosi: {
            candidati: 40,
            entrati: 20,
            tagliati: { ita: 5, gia_visto: 3 },
          },
          total: 20,
        });
      }) as unknown as typeof fetch,
    });

    const bad = await h.call("POST", "/api/film/anteprima?instance=inst-film-1", {
      body: { id: "yaca_r_7_series", type: "anime" },
    });
    expect(bad.status).toBe(400);

    const res = await h.call(
      "POST",
      "/api/film/anteprima?instance=inst-film-1&profileId=p_ani",
      { body: { id: "yaca_r_7_series", type: "series" } },
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(seenBodies).toEqual([
      { id: "yaca_r_7_series", type: "series", profileId: "p_ani" },
    ]);
    expect(body.id).toBe("yaca_r_7_series");
    expect(body.type).toBe("series");
    expect(body.cards).toHaveLength(20);
    expect(body.cards[0].poster).toBe("https://yaca.test/posters/1.jpg");
    expect(body.diagnosi).toEqual({
      candidati: 40,
      entrati: 20,
      tagliati: { ita: 5, gia_visto: 3 },
    });
  });

  test("rotte Esplora e anteprima restituiscono errori 400/404/409/503/timeout leggibili", async () => {
    let mode: "400" | "404" | "409" | "503" | "timeout" = "400";
    const h = createHarness({
      getSecret: () => "tok-err",
      timeoutMs: 30,
      fetchImpl: ((_input: RequestInfo | URL, init?: RequestInit) => {
        if (mode === "timeout") {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          });
        }
        if (mode === "400") {
          return Promise.resolve(
            jsonResponse(
              { error: { code: "ordine_incompleto", message: "Manca un catalogo attivo." } },
              400,
            ),
          );
        }
        if (mode === "404") {
          return Promise.resolve(
            jsonResponse(
              { error: { code: "non_trovato", message: "Profilo non trovato." } },
              404,
            ),
          );
        }
        if (mode === "409") {
          return Promise.resolve(
            jsonResponse(
              { error: { code: "conflitto", message: "Operazione in conflitto." } },
              409,
            ),
          );
        }
        return Promise.resolve(
          jsonResponse(
            { error: { code: "motore_giu", message: "Motore temporaneamente giù." } },
            500,
          ),
        );
      }) as unknown as typeof fetch,
    });

    mode = "400";
    const r400 = await h.call("POST", "/api/film/esplora/ordine?instance=inst-film-1", {
      body: { ids: ["a"] },
    });
    expect(r400.status).toBe(400);
    expect(await r400.json()).toEqual({
      code: "ordine_incompleto",
      message: "Manca un catalogo attivo.",
    });

    mode = "404";
    const r404 = await h.call("GET", "/api/film/esplora?instance=inst-film-1&profileId=nope");
    expect(r404.status).toBe(404);
    expect(await r404.json()).toEqual({
      code: "non_trovato",
      message: "Profilo non trovato.",
    });

    mode = "409";
    const r409 = await h.call("POST", "/api/film/esplora/attiva?instance=inst-film-1", {
      body: { id: "preset_1", attivo: true },
    });
    expect(r409.status).toBe(409);
    expect(await r409.json()).toEqual({
      code: "conflitto",
      message: "Operazione in conflitto.",
    });

    mode = "503";
    const r503 = await h.call("POST", "/api/film/anteprima?instance=inst-film-1", {
      body: { id: "preset_1", type: "movie" },
    });
    expect(r503.status).toBe(503);
    expect(await r503.json()).toEqual({
      code: "motore_giu",
      message: "Motore temporaneamente giù.",
    });

    mode = "timeout";
    const rTimeout = await h.call("GET", "/api/film/esplora?instance=inst-film-1");
    expect(rTimeout.status).toBe(503);
    expect(await rTimeout.json()).toMatchObject({
      code: "timeout",
    });
  });
});

describe("plugin film — profili-persona (ticket 12)", () => {
  test("POST crea, PATCH rinomina (solo nome) e DELETE elimina inoltrando Bearer e body veri", async () => {
    const seen: Array<{ method: string; path: string; auth: string | null; body: unknown }> = [];

    const h = createHarness({
      getSecret: () => "tok-profili-12",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const parsed = new URL(typeof input === "string" ? input : input.toString());
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        seen.push({
          method: init?.method ?? "GET",
          path: parsed.pathname,
          auth: new Headers(init?.headers).get("Authorization"),
          body,
        });

        if (init?.method === "POST" && parsed.pathname === "/api/profilo/profili") {
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_fam", nome: "Famiglia", emoji: "🍿", tipo: "generale", attivo: false },
            ],
            attivo: "p_gen",
            profilo: { id: "p_fam", nome: "Famiglia", emoji: "🍿", tipo: "generale" },
            configVersion: "cfg-2",
            manifestChanged: true,
          });
        }
        if (init?.method === "PATCH" && parsed.pathname === "/api/profilo/profili/p_fam") {
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_fam", nome: "Weekend", emoji: "🍿", tipo: "generale", attivo: false },
            ],
            attivo: "p_gen",
            profilo: { id: "p_fam", nome: "Weekend", emoji: "🍿", tipo: "generale" },
            configVersion: "cfg-3",
            manifestChanged: false,
          });
        }
        if (init?.method === "DELETE" && parsed.pathname === "/api/profilo/profili/p_fam") {
          return jsonResponse({
            profili: [{ id: "p_gen", nome: "Generale", tipo: "generale", attivo: true }],
            attivo: "p_gen",
            profiloEliminato: "p_fam",
            configVersion: "cfg-4",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch,
    });

    const createRes = await h.call("POST", "/api/film/profili?instance=inst-film-1", {
      body: { nome: "  Famiglia  ", emoji: " 🍿 " },
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.profilo.name).toBe("Famiglia");
    expect(created.profilo.emoji).toBe("🍿");
    expect(created.activeProfileId).toBe("p_gen");
    expect(created.profiles).toHaveLength(2);

    const renameRes = await h.call("PATCH", "/api/film/profili/p_fam?instance=inst-film-1", {
      body: { nome: "  Weekend " },
    });
    expect(renameRes.status).toBe(200);
    const renamed = await renameRes.json();
    expect(renamed.profilo.name).toBe("Weekend");

    const emojiOnlyRes = await h.call("PATCH", "/api/film/profili/p_fam?instance=inst-film-1", {
      body: { emoji: "  rocket " },
    });
    expect(emojiOnlyRes.status).toBe(200);

    const bothRes = await h.call("PATCH", "/api/film/profili/p_fam?instance=inst-film-1", {
      body: { nome: "  Cinema  ", emoji: " film " },
    });
    expect(bothRes.status).toBe(200);

    const deleteRes = await h.call("DELETE", "/api/film/profili/p_fam?instance=inst-film-1");
    expect(deleteRes.status).toBe(200);
    const deleted = await deleteRes.json();
    expect(deleted.profiloEliminato).toBe("p_fam");
    expect(deleted.profiles).toHaveLength(1);

    expect(seen).toEqual([
      {
        method: "POST",
        path: "/api/profilo/profili",
        auth: "Bearer tok-profili-12",
        body: { nome: "Famiglia", emoji: "🍿" },
      },
      {
        method: "PATCH",
        path: "/api/profilo/profili/p_fam",
        auth: "Bearer tok-profili-12",
        body: { nome: "Weekend" },
      },
      {
        method: "PATCH",
        path: "/api/profilo/profili/p_fam",
        auth: "Bearer tok-profili-12",
        body: { emoji: "rocket" },
      },
      {
        method: "PATCH",
        path: "/api/profilo/profili/p_fam",
        auth: "Bearer tok-profili-12",
        body: { nome: "Cinema", emoji: "film" },
      },
      {
        method: "DELETE",
        path: "/api/profilo/profili/p_fam",
        auth: "Bearer tok-profili-12",
        body: undefined,
      },
    ]);
  });

  test("rifiuta cambio tipo, payload vuoti, emoji vuote/troppo lunghe e nomi vuoti o oltre 40 caratteri prima di chiamare YACA", async () => {
    let remoteCalls = 0;
    const h = createHarness({
      getSecret: () => "tok-profili-12",
      fetchImpl: (async () => {
        remoteCalls += 1;
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    const createWithTipo = await h.call("POST", "/api/film/profili?instance=inst-film-1", {
      body: { nome: "Kids", tipo: "bambini" },
    });
    expect(createWithTipo.status).toBe(400);

    const renameWithTipo = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: { nome: "Kids", tipo: "anime" },
    });
    expect(renameWithTipo.status).toBe(400);

    const emptyName = await h.call("POST", "/api/film/profili?instance=inst-film-1", {
      body: { nome: "   " },
    });
    expect(emptyName.status).toBe(400);

    const patchEmptyObj = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: {},
    });
    expect(patchEmptyObj.status).toBe(400);

    const patchEmptyName = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: { nome: "" },
    });
    expect(patchEmptyName.status).toBe(400);

    const patchBlankName = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: { nome: "   " },
    });
    expect(patchBlankName.status).toBe(400);

    const patchEmptyEmoji = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: { emoji: "" },
    });
    expect(patchEmptyEmoji.status).toBe(400);

    const patchBlankEmoji = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: { emoji: "   " },
    });
    expect(patchBlankEmoji.status).toBe(400);

    const patchTooLongEmoji = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: { emoji: "a".repeat(33) },
    });
    expect(patchTooLongEmoji.status).toBe(400);

    const longName = await h.call("PATCH", "/api/film/profili/p_1?instance=inst-film-1", {
      body: { nome: "a".repeat(41) },
    });
    expect(longName.status).toBe(400);

    expect(remoteCalls).toBe(0);
  });

  test("propaga leggibili gli errori YACA 400 (ultimo profilo), 404 e 409 (nome duplicato)", async () => {
    let mode: "ultimo" | "404" | "duplicato" = "ultimo";
    const h = createHarness({
      getSecret: () => "tok-profili-12",
      fetchImpl: (async () => {
        if (mode === "ultimo") {
          return jsonResponse(
            {
              error: {
                code: "richiesta_non_valida",
                message: "L'ultimo profilo dell'account non si elimina: l'account resterebbe senza profilo.",
              },
            },
            400,
          );
        }
        if (mode === "404") {
          return jsonResponse(
            { error: { code: "non_trovato", message: "Profilo non trovato: p_nope." } },
            404,
          );
        }
        return jsonResponse(
          { error: { code: "nome_duplicato", message: "Esiste già un profilo con questo nome." } },
          409,
        );
      }) as unknown as typeof fetch,
    });

    mode = "ultimo";
    const rUltimo = await h.call("DELETE", "/api/film/profili/p_gen?instance=inst-film-1");
    expect(rUltimo.status).toBe(400);
    expect(await rUltimo.json()).toEqual({
      code: "richiesta_non_valida",
      message: "L'ultimo profilo dell'account non si elimina: l'account resterebbe senza profilo.",
    });

    mode = "404";
    const r404 = await h.call("PATCH", "/api/film/profili/p_nope?instance=inst-film-1", {
      body: { nome: "Altro" },
    });
    expect(r404.status).toBe(404);
    expect(await r404.json()).toEqual({
      code: "non_trovato",
      message: "Profilo non trovato: p_nope.",
    });

    mode = "duplicato";
    const rDup = await h.call("POST", "/api/film/profili?instance=inst-film-1", {
      body: { nome: "Generale" },
    });
    expect(rDup.status).toBe(409);
    expect(await rDup.json()).toEqual({
      code: "nome_duplicato",
      message: "Esiste già un profilo con questo nome.",
    });
  });
});
