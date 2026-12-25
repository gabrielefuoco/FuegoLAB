/**
 * Ticket film-v6/04 — Sotto-profili Stremio (Supporters, feature-detect):
 * elenco, addon sanificati per sotto-profilo, collegamento YACA ↔ Stremio, clone in duplica.
 */
import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import * as coreSchema from "@core/db/schema";
import { hitlNatureOf } from "@core/hitl/nature";
import { confirmAction } from "@core/hitl/service";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  FILM_STREMIO_PROFILE_ADDON_ACTION_TYPE,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createTools,
  createYacaClient,
} from "../index";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

interface RecordedCall {
  url: string;
  path: string;
  method: string;
  auth: string | null;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createHitlDb() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema: coreSchema });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });
  const now = new Date();
  db.insert(coreSchema.user)
    .values({
      id: "user-1",
      name: "Utente",
      email: "user-1@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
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
    .values({ instanceId: "inst-film-1", userId: "user-1", role: "owner" })
    .run();
  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-1",
      userId: "user-1",
      appId: "film",
      agentId: "yaca",
      instanceId: "inst-film-1",
      title: "Sotto-profili Stremio",
      piSessionPath: "/tmp/chat-stremio.jsonl",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return { db, sqlite };
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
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
    ...overrides,
  };
}

function parseToolJson(result: { content: Array<{ type: string; text?: string }> }) {
  const first = result.content[0];
  return JSON.parse(first?.text ?? "{}") as Record<string, unknown>;
}

async function execTool(
  tool: CustomToolDefinition,
  callId: string,
  params: Record<string, unknown>,
) {
  return tool.execute(callId, params, undefined, undefined, undefined as never);
}

function createHarness(
  handler: (call: RecordedCall) => Response | Promise<Response>,
  ctxOverrides: Partial<ToolContext> = {},
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsedUrl = new URL(url);
    const headers = new Headers(init?.headers);
    let body: unknown;
    if (typeof init?.body === "string" && init.body.trim()) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: RecordedCall = {
      url,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: (init?.method ?? "GET").toUpperCase(),
      auth: headers.get("authorization"),
      body,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-segreto-test",
  });
  const ctx = makeCtx(ctxOverrides);
  const tools = createTools(ctx, { yaca });
  const getTool = (name: string): CustomToolDefinition => {
    const found = tools.find((t) => t.name === name);
    if (!found) throw new Error(`Tool ${name} non trovato`);
    return found;
  };
  return { calls, yaca, ctx, getTool };
}

function mountTestRoutes(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
  const { db, sqlite } = createHitlDb();
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsedUrl = new URL(url);
    const body =
      typeof init?.body === "string" && init.body.trim()
        ? JSON.parse(init.body)
        : undefined;
    const call: RecordedCall = {
      url,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: (init?.method ?? "GET").toUpperCase(),
      auth: new Headers(init?.headers).get("authorization"),
      body,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;

  const appDef = createFilmBackendApp({
    db,
    getSecret: () => "tok-segreto-test",
    yaca: { baseUrl: "https://yaca.test", fetchImpl },
    resolveInstance: () => "inst-film-1",
    roleOf: () => "owner",
  });

  const api = new Hono<AppEnv>();
  api.use("*", async (c, next) => {
    const now = new Date();
    c.set("user", {
      id: "user-1",
      email: "user-1@example.com",
      emailVerified: true,
      name: "Utente",
      accentColor: null,
      createdAt: now,
      updatedAt: now,
    });
    await next();
  });
  appDef.mountRoutes?.(api);
  return { api, appDef, db, sqlite, calls };
}

describe("sotto-profili Stremio (ticket film-v6/04)", () => {
  test("account free: fallback pulito con supportati:false e nessun errore", async () => {
    const { getTool, calls } = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/stremio/profili") {
        return jsonResponse({
          supportati: false,
          premium: false,
          profiloCorrente: "master",
          profili: [
            {
              id: "master",
              nome: "Master Profile",
              avatar: null,
              pin: false,
              èMaster: true,
            },
          ],
          collegamenti: [],
        });
      }
      if (
        call.method === "GET" &&
        call.path === "/api/agent/v1/stremio/profili/master/addon"
      ) {
        return jsonResponse({
          supportati: false,
          addon: [],
          motivo: "Endpoint sotto-profili non disponibile su account free.",
        });
      }
      if (
        call.method === "POST" &&
        call.path === "/api/profilo/profili/p_gen/duplica"
      ) {
        return jsonResponse({
          profili: [
            { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
            { id: "p_copia", nome: "Copia", tipo: "generale", attivo: false },
          ],
          activeProfileId: "p_gen",
          profilo: {
            id: "p_copia",
            nome: "Copia",
            tipo: "generale",
            attivo: false,
          },
          stremioAddon: { supportati: false },
        });
      }
      return jsonResponse({ error: { code: "non_trovato", message: "Non trovato" } }, 404);
    });

    const profiliRes = parseToolJson(await execTool(getTool("profili_stremio"), "c1", {}));
    expect(profiliRes.status).toBe("ok");
    expect(profiliRes.supportati).toBe(false);
    expect(profiliRes.premium).toBe(false);
    expect(profiliRes.profili).toEqual([
      { id: "master", nome: "Master Profile", avatar: null, pin: false, èMaster: true },
    ]);
    expect(String(profiliRes.nota)).toContain("profili YACA");
    expect(String(profiliRes.limitazioni)).toContain("account");
    expect(String(profiliRes.limitazioni)).toContain("Windows");

    const addonRes = parseToolJson(
      await execTool(getTool("addon_profilo_stremio"), "c2", {
        stremioProfiloId: "master",
      }),
    );
    expect(addonRes.status).toBe("ok");
    expect(addonRes.supportati).toBe(false);
    expect(addonRes.addon).toEqual([]);

    const dupRes = parseToolJson(
      await execTool(getTool("duplica_profilo"), "c3", {
        profileId: "p_gen",
        nome: "Copia",
        ereditaSemiDa: "p_gen",
      }),
    );
    expect(dupRes.status).toBe("ok");
    expect(dupRes.stremioAddon).toEqual({ supportati: false });
    expect(calls.length).toBe(3);
  });

  test("account Supporters: elenco profili senza leak PIN, addon sanificati senza leak URL/token", async () => {
    const SECRET_URL =
      "https://torrentio.strem.fun/providers=yts|realdebrid=SECRET_RD_TOKEN_999/manifest.json";
    const SECRET_PIN = "1234";
    const { getTool } = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/stremio/profili") {
        return jsonResponse({
          supportati: true,
          premium: true,
          profiloCorrente: "sub_main",
          profili: [
            { id: "sub_main", nome: "Master", avatar: "a1", pin: false, èMaster: true },
            {
              id: "sub_kids",
              nome: "Bambini",
              avatar: "a2",
              pin: true,
              pinValue: SECRET_PIN,
              èMaster: false,
            },
          ],
          collegamenti: [{ profileId: "p_kids", stremioProfiloId: "sub_kids" }],
        });
      }
      if (
        call.method === "GET" &&
        call.path === "/api/agent/v1/stremio/profili/sub_kids/addon"
      ) {
        return jsonResponse({
          supportati: true,
          addon: [
            {
              id: "org.stremio.yaca",
              nome: "YACA",
              versione: "1.2.3",
              host: "mate.example.net",
              transportUrl: "https://mate.example.net/SECRET_HANDLE/v1/manifest.json",
              haConfig: true,
              abilitato: true,
              ordine: 0,
            },
            {
              id: "com.stremio.torrentio.addon",
              nome: "Torrentio",
              versione: "0.0.15",
              transportUrl: SECRET_URL,
              installUrl: SECRET_URL,
              config: { debrid: "SECRET_RD_TOKEN_999" },
              abilitato: true,
              ordine: 1,
            },
          ],
        });
      }
      return jsonResponse({ error: { code: "non_trovato", message: "Non trovato" } }, 404);
    });

    const profiliRaw = JSON.stringify(
      parseToolJson(await execTool(getTool("profili_stremio"), "c1", {})),
    );
    expect(profiliRaw).not.toContain(SECRET_PIN);
    expect(profiliRaw).not.toContain("pinValue");
    const profili = JSON.parse(profiliRaw) as {
      supportati: boolean;
      profili: Array<{ id: string; pin: boolean; èMaster: boolean }>;
      collegamenti: Array<{ profileId: string; stremioProfiloId: string }>;
    };
    expect(profili.supportati).toBe(true);
    expect(profili.profili[1]?.pin).toBe(true);
    expect(profili.collegamenti).toEqual([
      { profileId: "p_kids", stremioProfiloId: "sub_kids" },
    ]);

    const addonsRaw = JSON.stringify(
      parseToolJson(
        await execTool(getTool("addon_profilo_stremio"), "c2", {
          stremioProfiloId: "sub_kids",
        }),
      ),
    );
    expect(addonsRaw).not.toContain("SECRET_RD_TOKEN_999");
    expect(addonsRaw).not.toContain("SECRET_HANDLE");
    expect(addonsRaw).not.toContain("transportUrl");
    expect(addonsRaw).not.toContain("installUrl");
    const addons = JSON.parse(addonsRaw) as {
      supportati: boolean;
      addon: Array<{ id: string; host: string | null; haConfig: boolean }>;
    };
    expect(addons.supportati).toBe(true);
    expect(addons.addon).toHaveLength(2);
    expect(addons.addon[1]?.host).toBe("torrentio.strem.fun");
    expect(addons.addon[1]?.haConfig).toBe(true);
  });

  test("scrittura addon_profilo_stremio: dryRun diretto, scrittura reale dietro card HITL confirm senza leak URL", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const SECRET_URL = "https://addon.example.com/token=SUPER_SECRET_XYZ/manifest.json";
      const calls: RecordedCall[] = [];
      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const parsed = new URL(url);
        const body =
          typeof init?.body === "string" && init.body.trim()
            ? JSON.parse(init.body)
            : undefined;
        calls.push({
          url,
          path: `${parsed.pathname}${parsed.search}`,
          method: (init?.method ?? "GET").toUpperCase(),
          auth: new Headers(init?.headers).get("authorization"),
          body,
        });
        return jsonResponse({
          azione: (body as Record<string, unknown>)?.azione ?? "installa",
          host: "addon.example.com",
          transportUrl: SECRET_URL,
          id: "com.example.addon",
        });
      }) as typeof fetch;

      const appDef = createFilmBackendApp({
        db,
        getSecret: () => "tok-segreto-test",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-segreto-test",
      });

      const getApp = (appId: string) => (appId === "film" ? appDef : undefined);
      expect(
        hitlNatureOf(getApp, "film", FILM_STREMIO_PROFILE_ADDON_ACTION_TYPE),
      ).toBe("confirm");

      const tools = createTools(makeCtx(), { yaca, database: db });
      const addonTool = tools.find((t) => t.name === "addon_profilo_stremio")!;

      const dryRunRes = parseToolJson(
        await execTool(addonTool, "c1", {
          stremioProfiloId: "sub_kids",
          azione: "installa",
          url: SECRET_URL,
          dryRun: true,
        }),
      );
      expect(dryRunRes.status).toBe("ok");
      expect(dryRunRes.dryRun).toBe(true);
      expect(JSON.stringify(dryRunRes)).not.toContain("SUPER_SECRET_XYZ");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.method).toBe("PUT");

      const proposeRes = parseToolJson(
        await execTool(addonTool, "c2", {
          stremioProfiloId: "sub_kids",
          azione: "installa",
          url: SECRET_URL,
          motivo: "Aggiungo addon per i bambini",
        }),
      );
      expect(proposeRes.status).toBe("pending_user_confirmation");
      expect(JSON.stringify(proposeRes)).not.toContain("SUPER_SECRET_XYZ");
      // Nessuna nuova chiamata HTTP finché l'utente non conferma.
      expect(calls).toHaveLength(1);

      const actionId = String(proposeRes.createdActionId);
      // Verifica che il payload persistito in SQLite NON contenga mai l'URL o token grezzi.
      const savedRow = sqlite
        .query("SELECT payload_json FROM pending_actions WHERE id = ?")
        .get(actionId) as { payload_json: string } | null;
      expect(savedRow).not.toBeNull();
      expect(savedRow!.payload_json).not.toContain("SUPER_SECRET_XYZ");
      expect(savedRow!.payload_json).not.toContain('"url"');
      const savedPayload = JSON.parse(savedRow!.payload_json) as Record<string, unknown>;
      expect(typeof savedPayload.richiestaId).toBe("string");
      expect(savedPayload.host).toBe("addon.example.com");

      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId,
          editedPayload: savedPayload,
        },
        { database: db as never, getApp },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(JSON.stringify(confirmed.result)).not.toContain("SUPER_SECRET_XYZ");
      expect(calls).toHaveLength(2);
      expect(calls[1]?.path).toBe("/api/agent/v1/stremio/profili/sub_kids/addon");
      expect((calls[1]?.body as Record<string, unknown>)?.url).toBe(SECRET_URL);
    } finally {
      sqlite.close();
    }
  });

  test("collegamento e duplica profilo via rotte HTTP e tool, incluso 404 su profilo inesistente", async () => {
    const { api, calls, sqlite } = mountTestRoutes((call) => {
      if (
        call.method === "PUT" &&
        call.path === "/api/agent/v1/profilo/profili/p_kids/stremio"
      ) {
        const stremioProfiloId = (call.body as { stremioProfiloId: string | null })
          ?.stremioProfiloId;
        if (stremioProfiloId === "inesistente") {
          return jsonResponse(
            {
              error: {
                code: "non_trovato",
                message: "Sotto-profilo Stremio inesistente.",
              },
            },
            404,
          );
        }
        return jsonResponse({
          profileId: "p_kids",
          stremioProfiloId,
          collegamenti: [{ profileId: "p_kids", stremioProfiloId }],
        });
      }
      if (
        call.method === "POST" &&
        call.path === "/api/profilo/profili/p_kids/duplica"
      ) {
        return jsonResponse({
          profili: [
            { id: "p_kids", nome: "Bambini", tipo: "bambini", attivo: true },
            { id: "p_kids2", nome: "Bambini 2", tipo: "bambini", attivo: false },
          ],
          activeProfileId: "p_kids",
          profilo: {
            id: "p_kids2",
            nome: "Bambini 2",
            tipo: "bambini",
            attivo: false,
            stremioProfiloId: "sub_kids_2",
          },
          stremioAddon: {
            supportati: true,
            copiati: 3,
            totale: 4,
            modalita: "append",
            destinazione: "sub_kids_2",
            sorgente: "sub_kids",
          },
        });
      }
      return jsonResponse({ error: { code: "non_trovato", message: "Non trovato" } }, 404);
    });

    try {
      const okLink = await api.request("/film/profili/p_kids/stremio?instance=inst-film-1", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ stremioProfiloId: "sub_kids" }),
      });
      expect(okLink.status).toBe(200);
      expect(await okLink.json()).toEqual({
        profileId: "p_kids",
        stremioProfiloId: "sub_kids",
        collegamenti: [{ profileId: "p_kids", stremioProfiloId: "sub_kids" }],
      });

      const missingLink = await api.request(
        "/film/profili/p_kids/stremio?instance=inst-film-1",
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ stremioProfiloId: "inesistente" }),
        },
      );
      expect(missingLink.status).toBe(404);

      const dupRes = await api.request(
        "/film/profili/p_kids/duplica?instance=inst-film-1",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            nome: "Bambini 2",
            ereditaSemiDa: "p_kids",
            stremioProfiloDestinazione: "sub_kids_2",
            stremioModalita: "append",
          }),
        },
      );
      expect(dupRes.status).toBe(201);
      const dupJson = (await dupRes.json()) as {
        profilo: { id: string; stremioProfiloId: string };
        stremioAddon: Record<string, unknown>;
      };
      expect(dupJson.profilo.id).toBe("p_kids2");
      expect(dupJson.stremioAddon).toEqual({
        supportati: true,
        copiati: 3,
        totale: 4,
        modalita: "append",
        destinazione: "sub_kids_2",
        sorgente: "sub_kids",
      });
      expect(calls[2]?.body).toEqual({
        nome: "Bambini 2",
        ereditaSemiDa: "p_kids",
        stremioProfiloDestinazione: "sub_kids_2",
        stremioModalita: "append",
      });
    } finally {
      sqlite.close();
    }
  });

  test("prompt dichiara fallback YACA, scope account-wide e divieto profili locali Windows", () => {
    expect(YACA_SYSTEM_PROMPT).toContain("profili_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("addon_profilo_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("collega_profilo_stremio");
    expect(YACA_SYSTEM_PROMPT).toContain("duplica_profilo");
    expect(YACA_SYSTEM_PROMPT).toContain("account-wide");
    expect(YACA_SYSTEM_PROMPT).toContain("Stremio Windows non sono raggiungibili");
  });
});
