/**
 * Sonda di contratto per `pi-web-access` (ticket 212), eseguita in un **processo a parte**
 * dal test: l'estensione legge `<PI_CODING_AGENT_DIR>/web-search.json` una volta sola
 * all'import, quindi il processo deve partire pulito. Niente rete: il "provider" è un
 * SearXNG finto su 127.0.0.1.
 *
 * Stampa una sola riga JSON con l'esito; le chiavi non compaiono mai nell'output.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PiSessionHost } from "../../../providers/pi/adapter";
import type { BackendAgentDefinition, ToolContext } from "../../../registry/types";

const logs: string[] = [];
const original = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error,
};
function capture(level: keyof typeof original) {
  console[level] = (...args: unknown[]) => {
    logs.push(args.map((arg) => (typeof arg === "string" ? arg : String(arg))).join(" "));
  };
}
capture("log");
capture("info");
capture("warn");
capture("error");

function finish(payload: Record<string, unknown>): void {
  console.log = original.log;
  console.info = original.info;
  console.warn = original.warn;
  console.error = original.error;
  process.stdout.write(JSON.stringify(payload));
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-web-probe-"));
const queries: string[] = [];
const fakeSearxng = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const url = new URL(req.url);
    queries.push(url.searchParams.get("q") ?? "");
    return Response.json({
      results: [
        {
          title: "Risultato finto",
          url: "https://example.org/finto",
          content: "contenuto finto di prova",
        },
      ],
      answers: [],
    });
  },
});

// L'ambiente è quello che il server vedrebbe da `.env`: solo il provider finto è locale.
delete process.env.PI_CODING_AGENT_DIR;
for (let slot = 1; slot <= 20; slot++) delete process.env[`TAVILY_API_KEY_${slot}`];
delete process.env.TAVILY_API_KEY;
delete process.env.BRAVE_API_KEY;
process.env.SEARXNG_BASE_URL = `http://127.0.0.1:${fakeSearxng.port}`;

const agent: BackendAgentDefinition & { toolNames?: string[] } = {
  id: "librarian",
  name: "Libraio",
  systemPrompt: "Sei il libraio.",
  toolbox: { workspace: true, sandbox: false, skills: "readonly" },
  createTools: () => [],
};

const host = new PiSessionHost({
  dataDir,
  llmProvider: "opencode-go",
  llmModel: "deepseek-v4.1-flash",
  opencodeApiKey: "fake-llm-key",
  sandboxConfig: null,
});

try {
  const policy = host.inspectAgentPolicy(agent);
  const toolCtx: ToolContext = {
    userId: "user-a",
    appId: "books",
    agentId: agent.id,
    chatId: "chat-1",
    turnId: "turn-1",
    assistantMessageId: undefined,
    emitHitlProposed: () => {},
  } as unknown as ToolContext;
  const input = {
    userId: "user-a",
    appId: "books",
    agent,
    chatId: "chat-1",
    toolCtx,
    allowedToolNames: [...policy.allowedToolNames],
    customTools: [],
    sessionsDir: path.join(dataDir, "sessions"),
    sandboxDir: path.join(dataDir, "sandbox"),
    agentDir: path.join(dataDir, "pi-home"),
  };
  const raw = await (
    host as unknown as {
      createDefaultSession(i: typeof input): Promise<{
        getActiveToolNames(): string[];
        getAllTools(): Array<{ name: string }>;
        getToolDefinition(name: string):
          | {
              execute: (
                callId: string,
                args: Record<string, unknown>,
                signal: AbortSignal | undefined,
                onUpdate: undefined,
                ctx: unknown,
              ) => Promise<{ content: Array<{ type: string; text?: string }> }>;
            }
          | undefined;
        dispose(): void;
      }>;
    }
  ).createDefaultSession(input);

  try {
    const definition = raw.getToolDefinition("web_search");
    const result = definition
      ? await definition.execute(
          "call-1",
          { query: "cerca qualcosa", workflow: "none" },
          undefined,
          undefined,
          { hasUI: false, cwd: input.sandboxDir },
        )
      : null;
    const configPath = path.join(dataDir, "pi-home", "web-search.json");
    finish({
      ok: true,
      activeTools: raw.getActiveToolNames(),
      allTools: raw.getAllTools().map((tool) => tool.name),
      policyWebTools: policy.webToolNames,
      queries,
      resultText: result
        ? result.content.map((part) => part.text ?? "").join("\n")
        : "",
      configPathExists: fs.existsSync(configPath),
      configRaw: fs.existsSync(configPath)
        ? fs.readFileSync(configPath, "utf8")
        : "",
      tavilySlotSet: Boolean(process.env.TAVILY_API_KEY_1),
      logs,
    });
  } finally {
    raw.dispose();
  }
} catch (error) {
  finish({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    logs,
  });
} finally {
  host.disposeAll();
  fakeSearxng.stop(true);
  fs.rmSync(dataDir, { recursive: true, force: true });
}
