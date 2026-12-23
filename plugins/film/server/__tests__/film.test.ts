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
import type { PluginSecretReader } from "@core/secrets/service";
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
  test("onboarding felice scambia authKey e restituisce il token senza loggare segreti", async () => {
    const captured = captureConsole();
    cleanups.push(captured.restore);

    const calls: Array<{ url: string; method: string; body: unknown }> = [];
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
          profiles: [
            { id: "p_gen", name: "Generale", tipo: "generale" },
            { id: "p_ani", name: "Anime", tipo: "anime" },
          ],
          activeProfileId: "p_ani",
        });
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    const { call } = createHarness({ fetchImpl });
    const res = await call("POST", "/api/film/onboarding?instance=inst-film-1", {
      body: { email: "mario@example.com", password: "PasswordSegreta123!" },
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({
      connected: true,
      token: "yaca-bearer-token-super-secret",
      profiles: [
        { id: "p_gen", name: "Generale", tipo: "generale", attivo: false },
        { id: "p_ani", name: "Anime", tipo: "anime", attivo: true },
      ],
      activeProfileId: "p_ani",
    });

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

  test("disconnect revoca su YACA col Bearer e gestisce YACA giù in best effort", async () => {
    const captured = { seenAuth: null as string | null };
    const hOk = createHarness({
      getSecret: () => "tok-da-revocare",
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

    const hDown = createHarness({
      getSecret: () => "tok-da-revocare",
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    const rDown = await hDown.call("POST", "/api/film/disconnect?instance=inst-film-1");
    expect(rDown.status).toBe(200);
    const bodyDown = (await rDown.json()) as { revoked: boolean; warning?: string };
    expect(bodyDown.revoked).toBe(false);
    expect(bodyDown.warning).toMatch(/YACA non è raggiungibile/i);
  });
});
