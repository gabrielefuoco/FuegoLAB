import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  readStoredCredential,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const agentDir = process.env.AGENT_DIR ?? "/agent-dir";
const cwd = process.env.SANDBOX_DIR ?? "/tmp/sandbox";
const sessionsDir = join(cwd, "sessions");
mkdirSync(sessionsDir, { recursive: true });

console.log("env:", JSON.stringify({
  platform: process.platform,
  arch: process.arch,
  bun: Bun.version,
  homedir: homedir(),
  HOME: process.env.HOME ?? null,
  USERPROFILE: process.env.USERPROFILE ?? null,
  uid: typeof process.getuid === "function" ? process.getuid() : null,
}));

const db = new Database(join(cwd, "sqlite-check.db"));
db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
console.log("sqlite:", JSON.stringify({
  jm: db.query("PRAGMA journal_mode").get(),
  fk: db.query("PRAGMA foreign_keys").get(),
  bt: db.query("PRAGMA busy_timeout").get(),
}));
db.close();

// modelsPath: null evita FileModelsStore + lockfile su agentDir montato :ro
const modelRuntime = await ModelRuntime.create({
  authPath: "/tmp/runtime-auth.json",
  modelsPath: null,
});

const cred = readStoredCredential("opencode-go", join(agentDir, "auth.json"));
if (cred?.type === "api_key" && cred.key) {
  await modelRuntime.setRuntimeApiKey("opencode-go", cred.key);
}

const model = modelRuntime.getModel("opencode-go", "deepseek-v4.1-flash");
if (!model) throw new Error("Model opencode-go/deepseek-v4.1-flash not found");
console.log("hasAuth:", modelRuntime.hasConfiguredAuth("opencode-go"));

const loader = new DefaultResourceLoader({
  cwd,
  agentDir,
  noExtensions: true,
  systemPromptOverride: () => "Usa i tool richiesti e rispondi in una riga.",
  appendSystemPromptOverride: () => [],
});
await loader.reload();

const pingTool = {
  name: "ping_tool",
  label: "Ping",
  description: "Restituisce pong:<x>",
  parameters: Type.Object({ x: Type.String() }),
  execute: async (_id: string, params: { x: string }) => ({
    content: [{ type: "text" as const, text: `pong:${params.x}` }],
    details: {},
  }),
};

const { session } = await createAgentSession({
  cwd,
  agentDir,
  modelRuntime,
  model,
  thinkingLevel: "off",
  resourceLoader: loader,
  sessionManager: SessionManager.create(cwd, sessionsDir),
  noTools: "all",
  tools: ["ping_tool"],
  customTools: [pingTool],
});

console.log("activeTools:", JSON.stringify(session.getActiveToolNames()));
console.log("sessionFile:", session.sessionFile);
console.log("contextUsageBefore:", JSON.stringify(session.getContextUsage()));

if (process.env.RUN_PROMPT === "1") {
  const seq: string[] = [];
  const unsub = session.subscribe((e: any) => {
    if (e.type === "agent_settled") seq.push(`agent_settled(aborted=${e.aborted})`);
    else if (e.type === "tool_execution_end") seq.push(`tool_execution_end(${e.toolName})`);
    else if (e.type === "agent_end") seq.push("agent_end");
  });
  try {
    await session.prompt('Usa ping_tool con x="ciao" e dimmi cosa restituisce.');
    seq.push("PROMPT_RESOLVED");
    console.log("milestones:", seq.join(" -> "));
    console.log("lastAssistantText:", JSON.stringify(session.getLastAssistantText()));
    console.log("contextUsageAfter:", JSON.stringify(session.getContextUsage()));
  } finally {
    unsub();
  }
}

session.dispose();
