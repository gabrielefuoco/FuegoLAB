import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { BackendAgentDefinition } from "../../registry/types";
import {
  WEB_ACCESS_PROVIDERS,
  WEB_SEARCH_CONFIG_FILE,
  BraveKeyRelay,
  KeyRing,
  applyWebAccessEnv,
  buildWebSearchConfig,
  parseWebAccessEnv,
  parseKeyList,
  prepareWebAccess,
} from "../webAccess";
import { WEB_ACCESS_TOOL_NAMES, resolveAgentToolPolicy } from "../toolPolicy";
import { PiSessionHost } from "../../providers/pi/adapter";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.();
  }
});

function tempDir(prefix = "pos-web-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function agentDef(
  overrides: Partial<BackendAgentDefinition & { toolNames?: string[] }> = {},
): BackendAgentDefinition & { toolNames?: string[] } {
  return {
    id: "librarian",
    name: "Libraio",
    systemPrompt: "Sei il libraio.",
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    createTools: () => [],
    ...overrides,
  };
}

/** Cattura console.* per dimostrare che le chiavi non finiscono nei log. */
function captureConsole(): { output: string[]; restore: () => void } {
  const output: string[] = [];
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };
  const record =
    (...args: unknown[]) =>
    () => {
      output.push(args.map((arg) => (typeof arg === "string" ? arg : String(arg))).join(" "));
    };
  console.log = record();
  console.info = record();
  console.warn = record();
  console.error = record();
  return {
    output,
    restore: () => {
      console.log = original.log;
      console.info = original.info;
      console.warn = original.warn;
      console.error = original.error;
    },
  };
}

describe("configurazione web-search.json generata da .env", () => {
  test("ordine fornitori SearXNG → Brave → Tavily → Exa, ssrf come l'harness, niente comandi", () => {
    const parsed = parseWebAccessEnv({
      SEARXNG_BASE_URL: "http://127.0.0.1:8080",
      BRAVE_API_KEYS: "brave-1,brave-2",
      TAVILY_API_KEYS: "tavily-1, tavily-2",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const config = buildWebSearchConfig({ webAccess: parsed.value });
    expect(config.searchRouting).toEqual({
      providers: [...WEB_ACCESS_PROVIDERS],
      fallbackOn: ["transient", "quota", "network", "invalid-response"],
    });
    expect(
      (config.searchRouting as { providers: string[] }).providers,
    ).toEqual(["searxng", "brave", "tavily", "exa"]);
    expect(config.ssrf).toEqual({ allowRanges: ["127.0.0.0/8"] });
    expect(config.workflow).toBe("none");
    expect(config.autoOpenBrowser).toBe(false);
    expect(config.toolActivation).toBe("eager");
    expect(config.searxngBaseUrl).toBe("http://127.0.0.1:8080");
    // L'estensione porta comandi slash: qui restano spenti.
    expect(config.commands).toEqual({
      websearch: { enabled: false },
      curator: { enabled: false },
      search: { enabled: false },
      "google-account": { enabled: false },
    });
    // Nessuna chiave nel file di configurazione.
    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain("brave-1");
    expect(serialized).not.toContain("brave-2");
    expect(serialized).not.toContain("tavily-1");
  });

  test("parseKeyList accetta virgole/spazi, scarta vuoti e duplicati", () => {
    expect(parseKeyList(" a, b,,a  c ")).toEqual(["a", "b", "c"]);
    expect(parseKeyList(undefined)).toEqual([]);
  });

  test("un SEARXNG_BASE_URL non valido è un errore senza echiare il valore", () => {
    const parsed = parseWebAccessEnv({
      SEARXNG_BASE_URL: "ftp://127.0.0.1:8080",
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.some((e) => e.includes("SEARXNG_BASE_URL"))).toBe(true);
    expect(parsed.errors.join(" ")).not.toContain("ftp://");
  });

  test("env.ts accetta la config web senza renderla obbligatoria", async () => {
    const { parseEnv } = await import("../../env");
    const parsed = parseEnv({
      BETTER_AUTH_SECRET: "segreto-di-test-lungo-almeno-32-byte!!",
      SIGNUP_MODE: "open",
      LLM_PROVIDER: "opencode-go",
      LLM_MODEL: "deepseek-v4.1-flash",
      OPENCODE_API_KEY: "test",
      SEARXNG_BASE_URL: "http://fuegolab-searxng:8080",
      BRAVE_API_KEYS: "b1,b2",
      TAVILY_API_KEYS: "t1",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.webAccess.searxngBaseUrl).toBe(
      "http://fuegolab-searxng:8080",
    );
    expect(parsed.value.webAccess.braveApiKeys).toEqual(["b1", "b2"]);
    expect(parsed.value.webAccess.tavilyApiKeys).toEqual(["t1"]);
  });
});

describe("tool policy: i tool del web sono di tutti gli agenti con workspace", () => {
  test("web_search, source_check, fetch_content, get_search_content entrano in policy", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef(),
      coreToolNames: ["read", "write", "deliver_file"],
      pluginToolNames: ["get_library"],
    });
    expect(policy.webToolNames).toEqual([...WEB_ACCESS_TOOL_NAMES]);
    for (const name of WEB_ACCESS_TOOL_NAMES) {
      expect(policy.allowedToolNames).toContain(name);
    }
  });

  test("senza workspace nessun tool web (agente di sola chat)", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef({ toolbox: {} }),
      coreToolNames: ["read"],
    });
    expect(policy.webToolNames).toEqual([]);
    expect(policy.allowedToolNames).toEqual(["read"]);
  });

  test("l'agente può escluderli con policy.webAccess: false", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef({ policy: { webAccess: false } }),
      coreToolNames: ["read", "write", "deliver_file"],
    });
    expect(policy.webToolNames).toEqual([]);
    expect(policy.allowedToolNames).not.toContain("web_search");
  });

  test("estensione non installata: nessun tool web in policy (nessuna sessione rotta)", () => {
    const policy = resolveAgentToolPolicy({
      agent: agentDef(),
      coreToolNames: ["read"],
      webAccessAvailable: false,
    });
    expect(policy.webToolNames).toEqual([]);
    expect(policy.allowedToolNames).toEqual(["read"]);
  });

  test("inspectAgentPolicy racconta gli stessi tool del turno", () => {
    const dataDir = tempDir();
    const host = new PiSessionHost({ dataDir, sandboxConfig: null });
    cleanups.push(() => host.disposeAll());
    const policy = host.inspectAgentPolicy(agentDef());
    expect(policy.coreToolNames).toEqual([
      "read",
      "hitl_status",
      "hitl_wait",
      "propose_form",
      "notify_user",
      "enrich_places",
      "geocode_place",
      "google_maps_place",
            "write",
      "append_file",
      "move_file",
      "delete_file",
      "deliver_file",
      "save_artifact",
    ]);
    expect(policy.webToolNames).toEqual([...WEB_ACCESS_TOOL_NAMES]);
    expect(policy.allowedToolNames).toContain("web_search");
    expect(policy.allowedToolNames).toContain("fetch_content");
  });
});

describe("rotazione delle chiavi", () => {
  test("KeyRing: la chiave corrente resta finché è a secco, poi passa alla prossima", () => {
    let now = 0;
    const ring = new KeyRing(["k1", "k2"], { cooldownMs: 1_000, now: () => now });
    expect(ring.candidates().map((i) => ring.keyAt(i))).toEqual(["k1", "k2"]);
    ring.markExhausted(0);
    expect(ring.candidates().map((i) => ring.keyAt(i))).toEqual(["k2"]);
    ring.use(1);
    expect(ring.candidates().map((i) => ring.keyAt(i))).toEqual(["k2"]);
    // Passato il cooldown, la prima torna disponibile in coda.
    now = 1_000;
    expect(ring.candidates().map((i) => ring.keyAt(i))).toEqual(["k2", "k1"]);
  });

  test("BraveKeyRelay: la seconda chiave si usa quando la prima è a secco (429)", async () => {
    const seenKeys: string[] = [];
    let failFirstKey = true;
    const upstream = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const key = req.headers.get("x-subscription-token") ?? "";
        seenKeys.push(key);
        if (failFirstKey && key === "brave-secret-1") {
          return new Response(JSON.stringify({ error: "rate limited" }), {
            status: 429,
            headers: { "content-type": "application/json", "retry-after": "1" },
          });
        }
        return Response.json({
          web: { results: [{ title: "ok", url: "https://example.org", description: "da brave" }] },
        });
      },
    });
    cleanups.push(() => upstream.stop(true));

    const relay = new BraveKeyRelay({
      keys: ["brave-secret-1", "brave-secret-2"],
      upstreamBaseUrl: `http://127.0.0.1:${upstream.port}/res/v1`,
    });
    const baseUrl = await relay.start();
    cleanups.push(() => relay.close());

    const first = await fetch(`${baseUrl}/web/search?q=test`, {
      headers: { "X-Subscription-Token": "fuegolab-rotating" },
    });
    expect(first.status).toBe(200);
    expect(await first.text()).toContain("da brave");
    expect(seenKeys).toEqual(["brave-secret-1", "brave-secret-2"]);

    // La chiave a secco resta a riposo: la prossima richiesta va dritta alla seconda.
    failFirstKey = false;
    const second = await fetch(`${baseUrl}/web/search?q=test2`, {
      headers: { "X-Subscription-Token": "fuegolab-rotating" },
    });
    expect(second.status).toBe(200);
    expect(seenKeys).toEqual([
      "brave-secret-1",
      "brave-secret-2",
      "brave-secret-2",
    ]);
  });

  test("prepareWebAccess: config su disco, chiavi fuori da file e log, Tavily in pool env", async () => {
    const agentDir = tempDir("pos-web-agentdir-");
    const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
    const captured = captureConsole();
    let runtime:
      | Awaited<ReturnType<typeof prepareWebAccess>>
      | undefined;
    try {
      runtime = await prepareWebAccess({
        agentDir,
        webAccess: {
          searxngBaseUrl: "http://127.0.0.1:8080",
          braveApiKeys: ["brave-SEGRETA-1", "brave-SEGRETA-2"],
          tavilyApiKeys: ["tavily-SEGRETA-1", "tavily-SEGRETA-2"],
          ssrfAllowRanges: [],
        },
      });
    } finally {
      captured.restore();
    }
    cleanups.push(async () => {
      await runtime?.close();
      delete process.env.TAVILY_API_KEY_1;
      delete process.env.TAVILY_API_KEY_2;
      if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
    });

    expect(runtime?.extensionPath).toBeTruthy();
    const configPath = path.join(agentDir, WEB_SEARCH_CONFIG_FILE);
    expect(fs.existsSync(configPath)).toBe(true);
    const raw = fs.readFileSync(configPath, "utf8");
    expect(raw).not.toContain("SEGRETA");
    expect(raw).toContain("braveBaseUrl");
    expect(raw).toContain("http://127.0.0.1:");
    expect(raw).not.toContain("api.search.brave.com");
    expect(captured.output.join("\n")).not.toContain("SEGRETA");

    // Tavily: la pool che l'estensione legge a ogni richiesta.
    expect(process.env.TAVILY_API_KEY_1).toBe("tavily-SEGRETA-1");
    expect(process.env.TAVILY_API_KEY_2).toBe("tavily-SEGRETA-2");
    expect(process.env.PI_CODING_AGENT_DIR).toBe(agentDir);
  });

  test("applyWebAccessEnv non lascia slot Tavily stantii", () => {
    process.env.TAVILY_API_KEY_1 = "vecchia";
    process.env.TAVILY_API_KEY_2 = "vecchia-2";
    cleanups.push(() => {
      delete process.env.TAVILY_API_KEY_1;
      delete process.env.TAVILY_API_KEY_2;
    });
    applyWebAccessEnv(tempDir("pos-web-agentdir-"), {
      braveApiKeys: [],
      tavilyApiKeys: ["nuova"],
      ssrfAllowRanges: [],
    });
    expect(process.env.TAVILY_API_KEY_1).toBe("nuova");
    expect(process.env.TAVILY_API_KEY_2).toBeUndefined();
  });
});

describe("contratto con l'estensione pi-web-access (provider finto, niente rete)", () => {
  test("in un processo pulito: estensione caricata, tool attivi, ricerca dal provider finto, chiavi mai stampate", () => {
    const fixture = path.join(import.meta.dir, "fixtures", "webSearchProbe.ts");
    const proc = Bun.spawnSync(["bun", "run", fixture], {
      cwd: path.resolve(import.meta.dir, "..", "..", "..", ".."),
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        BRAVE_API_KEYS: "brave-SEGRETA-NEI-LOG-1,brave-SEGRETA-NEI-LOG-2",
        TAVILY_API_KEYS: "tavily-SEGRETA-NEI-LOG-1,tavily-SEGRETA-NEI-LOG-2",
      },
    });
    const stdout = new TextDecoder().decode(proc.stdout);
    const stderr = new TextDecoder().decode(proc.stderr);
    expect(proc.exitCode).toBe(0);
    // Nessuna chiave nell'output del processo, qualunque cosa sia successa.
    expect(`${stdout}\n${stderr}`).not.toContain("SEGRETA");

    const payload = JSON.parse(stdout) as {
      ok: boolean;
      error?: string;
      activeTools: string[];
      allTools: string[];
      policyWebTools: string[];
      queries: string[];
      resultText: string;
      configPathExists: boolean;
      configRaw: string;
      tavilySlotSet: boolean;
      logs: string[];
    };
    expect(payload.ok).toBe(true);
    expect(payload.error).toBeUndefined();

    for (const name of WEB_ACCESS_TOOL_NAMES) {
      expect(payload.activeTools).toContain(name);
      expect(payload.policyWebTools).toContain(name);
    }
    // toolActivation "eager": niente tool-caricatore dinamico né prompt delle capability.
    expect(payload.activeTools).not.toContain("web_enable");
    expect(payload.allTools).not.toContain("web_enable");

    // La ricerca è passata dal provider finto (SearXNG locale), non dalla rete.
    expect(payload.queries).toEqual(["cerca qualcosa"]);
    expect(payload.resultText).toContain("Risultato finto");
    expect(payload.resultText).toContain("https://example.org/finto");

    // Config seminata nell'agentDir del server (`data/pi-home`), senza segreti.
    expect(payload.configPathExists).toBe(true);
    expect(payload.configRaw).toContain("searxngBaseUrl");
    expect(payload.configRaw).toContain("braveBaseUrl");
    expect(payload.configRaw).not.toContain("api.search.brave.com");
    expect(payload.configRaw).not.toContain("SEGRETA");
    expect(JSON.stringify(payload.logs)).not.toContain("SEGRETA");

    // Le chiavi sono state lette: Tavily nella pool env che l'estensione ruota da sé.
    expect(payload.tavilySlotSet).toBe(true);
  }, 30_000);
});
