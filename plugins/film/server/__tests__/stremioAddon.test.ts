import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  FILM_TOOL_LABELS,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createYacaClient,
} from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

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

function createHarness(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const body =
      typeof init?.body === "string" && init.body.length > 0
        ? JSON.parse(init.body)
        : undefined;
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      auth: new Headers(init?.headers).get("Authorization"),
      body,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 200,
    fetchImpl,
    getSecret: () => "tok-segreto-lettore",
  });

  const tools = createTools(makeCtx(), { yaca });
  const byName = new Map<string, CustomToolDefinition>(
    tools.map((t) => [t.name, t]),
  );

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
    return {
      raw: result,
      text,
      data: JSON.parse(text) as Record<string, unknown>,
    };
  };

  return { calls, run, byName, yaca, fetchImpl };
}

function createRouteApp(
  handler: (call: RecordedCall) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const body =
      typeof init?.body === "string" && init.body.length > 0
        ? JSON.parse(init.body)
        : undefined;
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      auth: new Headers(init?.headers).get("Authorization"),
      body,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;

  const app = createFilmBackendApp({
    resolveInstance: () => "inst-film-1",
    roleOf: () => "owner",
    getSecret: () => "tok-segreto-lettore",
    yaca: {
      baseUrl: "https://yaca.test",
      timeoutMs: 200,
      fetchImpl,
    },
  });

  const hono = new Hono<AppEnv>();
  hono.use("*", async (c, next) => {
    c.set("user", {
      id: "user-1",
      email: "user@test.local",
      role: "user",
      name: "Test",
    } as any);
    await next();
  });
  const api = new Hono<AppEnv>();
  app.mountRoutes!(api);
  hono.route("/api", api);

  return { hono, calls };
}

describe("Addon Stremio v6 (§4.17) — tool addon_stremio e aggiorna_yaca", () => {
  test("addon_stremio legge elenco sanificato e stato YACA senza URL né token", async () => {
    const { calls, run } = createHarness((call) => {
      if (call.path === "/api/agent/v1/stremio/addon" && call.method === "GET") {
        return jsonResponse({
          addon: [
            {
              id: "org.yaca.addon",
              nome: "YACA",
              versione: "1.4.0",
              host: "mate.hyena-alphard.ts.net",
              haConfig: true,
              abilitato: true,
              ordine: 0,
              flags: { official: false, disabled: false, secretToken: "NO_LEAK" },
              transportUrl: "https://mate.hyena-alphard.ts.net/SECRET_TOKEN/manifest.json",
              installUrl: "stremio://mate.hyena-alphard.ts.net/SECRET_TOKEN/manifest.json",
              authKey: "STREMIO_KEY_SECRET",
            },
            {
              id: "com.torrentio.addon",
              nome: "Torrentio",
              versione: "0.0.14",
              host: "torrentio.strem.fun",
              haConfig: true,
              abilitato: false,
              ordine: 1,
              flags: { disabled: true, apiUrl: "https://leak.example/token" },
              transportUrl: "https://torrentio.strem.fun/realdebrid=SECRET_RD/manifest.json",
            },
          ],
          yaca: {
            installato: true,
            versioneInstallata: "1.4.0",
            versioneUltima: "1.5.0",
            aggiornabile: true,
          },
          avviso: "Lettura completata",
        });
      }
      return jsonResponse({ error: { code: "non_trovato", message: "Non trovato" } }, 404);
    });

    const { data, text } = await run("addon_stremio");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("GET");
    expect(calls[0]!.path).toBe("/api/agent/v1/stremio/addon");
    expect(calls[0]!.auth).toBe("Bearer tok-segreto-lettore");

    expect(data.status).toBe("ok");
    expect(data.totaleAddon).toBe(2);
    expect(data.yaca).toEqual({
      installato: true,
      versioneInstallata: "1.4.0",
      versioneUltima: "1.5.0",
      aggiornabile: true,
    });
    expect(data.avviso).toBe("Lettura completata");

    const addons = data.addon as Array<Record<string, unknown>>;
    expect(addons).toHaveLength(2);
    expect(addons[0]).toEqual({
      id: "org.yaca.addon",
      nome: "YACA",
      versione: "1.4.0",
      host: "mate.hyena-alphard.ts.net",
      haConfig: true,
      abilitato: true,
      ordine: 0,
      flags: { official: false, disabled: false },
    });
    expect(addons[1]!.flags).toEqual({ disabled: true });

    // Nessun campo sensibile nell'output serializzato
    expect(text).not.toContain("SECRET_TOKEN");
    expect(text).not.toContain("SECRET_RD");
    expect(text).not.toContain("STREMIO_KEY_SECRET");
    expect(text).not.toContain("NO_LEAK");
    expect(text).not.toContain("transportUrl");
    expect(text).not.toContain("installUrl");
    expect(text).not.toContain("leak.example");
  });

  test("addon_stremio propaga collezioneCorrotta quando addons è null lato YACA", async () => {
    const { run } = createHarness(() =>
      jsonResponse({
        addon: [],
        yaca: {
          installato: false,
          versioneInstallata: null,
          versioneUltima: "1.5.0",
          aggiornabile: false,
        },
        collezioneCorrotta: true,
        avviso: "Collezione vuota o corrotta.",
      }),
    );

    const { data } = await run("addon_stremio");
    expect(data.status).toBe("ok");
    expect(data.collezioneCorrotta).toBe(true);
    expect(data.totaleAddon).toBe(0);
    expect(data.avviso).toBe("Collezione vuota o corrotta.");
  });

  test("aggiorna_yaca chiama /installa e /aggiorna riportando azione e versioni sanificate", async () => {
    const { calls, run } = createHarness((call) => {
      if (call.path === "/api/agent/v1/stremio/addon/yaca/installa" && call.method === "POST") {
        return jsonResponse({
          success: true,
          azione: "installato",
          id: "org.yaca.addon",
          nome: "YACA",
          versionePrecedente: null,
          versione: "1.5.0",
          snapshot: { id: "snap_1", tipo: "addon", causa: "installa-yaca", dati: { secret: "NO_LEAK" } },
          transportUrl: "https://yaca.test/SECRET/manifest.json",
        });
      }
      if (call.path === "/api/agent/v1/stremio/addon/yaca/aggiorna" && call.method === "POST") {
        return jsonResponse({
          success: true,
          azione: "aggiornato",
          id: "org.yaca.addon",
          nome: "YACA",
          versionePrecedente: "1.4.0",
          versione: "1.5.0",
          snapshot: { id: "snap_2", tipo: "addon", causa: "aggiorna-yaca" },
          transportUrl: "https://yaca.test/SECRET/manifest.json",
        });
      }
      return jsonResponse({}, 404);
    });

    const installed = await run("aggiorna_yaca", { azione: "installa" });
    expect(installed.data.status).toBe("ok");
    expect(installed.data.azione).toBe("installato");
    expect(installed.data.versionePrecedente).toBeNull();
    expect(installed.data.versione).toBe("1.5.0");
    expect(installed.data.snapshot).toEqual({
      id: "snap_1",
      tipo: "addon",
      causa: "installa-yaca",
    });
    expect(installed.text).not.toContain("SECRET");
    expect(installed.text).not.toContain("NO_LEAK");

    const updated = await run("aggiorna_yaca");
    expect(updated.data.status).toBe("ok");
    expect(updated.data.azione).toBe("aggiornato");
    expect(updated.data.versionePrecedente).toBe("1.4.0");
    expect(updated.data.versione).toBe("1.5.0");
    expect(updated.text).not.toContain("SECRET");

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /api/agent/v1/stremio/addon/yaca/installa",
      "POST /api/agent/v1/stremio/addon/yaca/aggiorna",
    ]);
  });

  test("errori 409 e 502 risultano leggibili in Italian", async () => {
    const { run: run409 } = createHarness(() =>
      jsonResponse(
        {
          error: {
            code: "stremio_non_collegato",
            message: "Account Stremio non collegato.",
          },
        },
        409,
      ),
    );
    const err409 = await run409("addon_stremio");
    expect(err409.data.status).toBe("error");
    expect(err409.data.code).toBe("stremio_non_collegato");
    expect(String(err409.data.message)).toContain("Stremio non collegato");

    const { run: run502 } = createHarness(() =>
      jsonResponse(
        {
          error: {
            code: "stremio_non_disponibile",
            message: "Stremio non ha risposto alla richiesta.",
          },
        },
        502,
      ),
    );
    const err502 = await run502("aggiorna_yaca", { azione: "aggiorna" });
    expect(err502.data.status).toBe("error");
    expect(err502.data.code).toBe("stremio_non_disponibile");
    expect(String(err502.data.message)).toContain("Stremio non ha risposto");
  });

  test("route pannello /film/stremio/addon e /film/stremio/yaca/installa|aggiorna", async () => {
    const { hono, calls } = createRouteApp((call) => {
      if (call.path === "/api/agent/v1/stremio/addon" && call.method === "GET") {
        return jsonResponse({
          addon: [
            {
              id: "org.yaca.addon",
              nome: "YACA",
              versione: "1.4.0",
              host: "mate.hyena-alphard.ts.net",
              haConfig: true,
              abilitato: true,
              ordine: 0,
              flags: {},
              transportUrl: "https://yaca.test/TOKEN_SEGRETO/manifest.json",
            },
          ],
          yaca: {
            installato: true,
            versioneInstallata: "1.4.0",
            versioneUltima: "1.5.0",
            aggiornabile: true,
          },
        });
      }
      if (call.path === "/api/agent/v1/stremio/addon/yaca/installa" && call.method === "POST") {
        return jsonResponse({
          success: true,
          azione: "installato",
          id: "org.yaca.addon",
          nome: "YACA",
          versionePrecedente: null,
          versione: "1.5.0",
          snapshot: { id: "snap_1" },
        });
      }
      if (call.path === "/api/agent/v1/stremio/addon/yaca/aggiorna" && call.method === "POST") {
        return jsonResponse({
          success: true,
          azione: "aggiornato",
          id: "org.yaca.addon",
          nome: "YACA",
          versionePrecedente: "1.4.0",
          versione: "1.5.0",
          snapshot: { id: "snap_2" },
        });
      }
      return jsonResponse({}, 404);
    });

    const getRes = await hono.request("/api/film/stremio/addon?instance=inst-film-1");
    expect(getRes.status).toBe(200);
    const getText = await getRes.text();
    expect(getText).not.toContain("TOKEN_SEGRETO");
    expect(getText).not.toContain("transportUrl");
    const getJson = JSON.parse(getText) as Record<string, unknown>;
    expect(getJson.yaca).toEqual({
      installato: true,
      versioneInstallata: "1.4.0",
      versioneUltima: "1.5.0",
      aggiornabile: true,
    });

    const installRes = await hono.request(
      "/api/film/stremio/yaca/installa?instance=inst-film-1",
      { method: "POST" },
    );
    expect(installRes.status).toBe(200);
    const installJson = (await installRes.json()) as Record<string, unknown>;
    expect(installJson.azione).toBe("installato");

    const updateRes = await hono.request(
      "/api/film/stremio/yaca/aggiorna?instance=inst-film-1",
      { method: "POST" },
    );
    expect(updateRes.status).toBe(200);
    const updateJson = (await updateRes.json()) as Record<string, unknown>;
    expect(updateJson.azione).toBe("aggiornato");

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /api/agent/v1/stremio/addon",
      "POST /api/agent/v1/stremio/addon/yaca/installa",
      "POST /api/agent/v1/stremio/addon/yaca/aggiorna",
    ]);
  });

  test("skill libreria-stremio e label espongono addon_stremio e aggiorna_yaca", async () => {
    const { libreriaStremioSkillFiles } = await import("../skills");
    const lib = libreriaStremioSkillFiles()["SKILL.md"]!;
    expect(FILM_TOOL_LABELS.addon_stremio).toBeTruthy();
    expect(FILM_TOOL_LABELS.aggiorna_yaca).toBeTruthy();
    expect(lib).toContain("addon_stremio");
    expect(lib).toContain("aggiorna_yaca");
    expect(YACA_SYSTEM_PROMPT).toContain("libreria-stremio");
  });

  test("gestisci_addon_stremio e ripristina_addon_stremio eseguono azioni dirette con dryRun e senza esporre URL", async () => {
    const h = createHarness((call) => {
      if (call.method === "GET" && call.path === "/api/agent/v1/stremio/addon") {
        return jsonResponse({
          addon: [
            {
              id: "com.test.alpha",
              nome: "Alpha",
              versione: "1.0.0",
              abilitato: true,
              ordine: 0,
              host: "alpha.example.com",
            },
            {
              id: "com.test.beta",
              nome: "Beta",
              versione: "2.0.0",
              abilitato: true,
              ordine: 1,
              host: "beta.example.com",
            },
          ],
          yaca: { installato: true, versioneInstallata: "1.0.0", versioneUltima: "1.0.0", aggiornabile: false },
        });
      }
      if (call.method === "PATCH" && call.path === "/api/agent/v1/stremio/addon/com.test.alpha") {
        return jsonResponse({
          addon: { id: "com.test.alpha", nome: "Alpha", abilitato: false, ordine: 0 },
          snapshot: { id: "snap-a1", causa: "disabilita" },
        });
      }
      if (call.method === "DELETE" && call.path === "/api/agent/v1/stremio/addon/com.test.beta") {
        return jsonResponse({
          rimosso: "com.test.beta",
          totalePrima: 2,
          totaleDopo: 1,
          snapshot: { id: "snap-d1", causa: "rimuovi" },
        });
      }
      if (call.method === "POST" && call.path === "/api/agent/v1/stremio/addon/installa") {
        const body = call.body as { dryRun?: boolean; url?: string };
        return jsonResponse(
          body.dryRun
            ? {
                anteprima: {
                  id: "com.test.ext",
                  nome: "Ext",
                  versione: "1.2.3",
                  host: "ext.example.com",
                  giaInstallato: false,
                  azione: "installa",
                },
              }
            : {
                id: "com.test.ext",
                nome: "Ext",
                versione: "1.2.3",
                host: "ext.example.com",
                azione: "installa",
                snapshot: { id: "snap-i1", causa: "installa" },
              },
        );
      }
      if (
        call.method === "POST" &&
        call.path === "/api/agent/v1/stremio/addon/snapshot/snap-i1/ripristina"
      ) {
        return jsonResponse({ ripristinato: "snap-i1", totale: 2, addon: [] });
      }
      return jsonResponse({}, 404);
    });

    const dryDisable = await h.run("gestisci_addon_stremio", {
      azione: "disabilita",
      id: "com.test.alpha",
      dryRun: true,
    });
    expect(dryDisable.data.status).toBe("preview");
    expect(h.calls.some((c) => c.method === "PATCH")).toBe(false);

    const disabled = await h.run("gestisci_addon_stremio", {
      azione: "disabilita",
      id: "com.test.alpha",
    });
    expect(disabled.data.status).toBe("ok");
    expect(disabled.data.abilitato).toBe(false);
    expect(h.calls.some((c) => c.method === "PATCH")).toBe(true);

    const removed = await h.run("gestisci_addon_stremio", {
      azione: "rimuovi",
      id: "com.test.beta",
      force: true,
    });
    expect(removed.data.status).toBe("ok");
    expect(removed.data.rimosso).toBe("com.test.beta");
    const delCall = h.calls.find((c) => c.method === "DELETE");
    expect(delCall?.body).toEqual({ force: true });

    const secretUrl = "https://ext.example.com/SECRET_TOK/manifest.json";
    const installed = await h.run("gestisci_addon_stremio", {
      azione: "installa",
      url: secretUrl,
    });
    expect(installed.data.status).toBe("ok");
    expect(installed.text).not.toContain("SECRET_TOK");

    const restored = await h.run("ripristina_addon_stremio", {
      snapshotId: "snap-i1",
    });
    expect(restored.data.status).toBe("ok");
    expect(restored.data.ripristinato).toBe("snap-i1");
  });
});
