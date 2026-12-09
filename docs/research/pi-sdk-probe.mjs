// Probe empirico della superficie API di Pi SDK v1.8.0.
// Eseguito dall'installazione globale (NODE_PATH o node_modules della pi-node).
// NON fa prompt(): crea sessioni e legge i tool attivi, quindi non consuma token.
// Uso: bun docs/research/pi-sdk-probe.mjs   (adattare cwd/agentDir)
import { createAgentSession, DefaultResourceLoader, SessionManager } from "@earendil-works/pi-coding-agent";
import { Type } from "file:///C:/Users/gabri/AppData/Local/pi-node/current/node_modules/@earendil-works/pi-coding-agent/node_modules/typebox/build/index.mjs";

const cwd = "/tmp/pisx/sandbox";
const mk = () => {
  const l = new DefaultResourceLoader({ cwd, agentDir: "/tmp/pisx/agent", systemPromptOverride: () => "t", appendSystemPromptOverride: () => [] });
  return l;
};
const tool = { name: "ping_tool", label: "Ping", description: "test",
  parameters: Type.Object({ x: Type.String() }),
  execute: async (_id, p) => ({ content: [{ type: "text", text: "pong:" + p.x }], details: {} }) };

async function variant(label, opts) {
  const l = mk(); await l.reload();
  const { session } = await createAgentSession({ cwd, agentDir: "/tmp/pisx/agent", resourceLoader: l,
    sessionManager: SessionManager.inMemory(cwd), customTools: [tool], ...opts });
  console.log(label, "→", JSON.stringify(session.getActiveToolNames()), "| callable:", JSON.stringify(session.getCallableToolNames()));
  session.dispose();
}

await variant('A noTools:"all"                     ', { noTools: "all" });
await variant('B noTools:"all" + tools:["ping_tool"]', { noTools: "all", tools: ["ping_tool"] });
await variant('C noTools:"builtin"                 ', { noTools: "builtin" });
await variant('D (default)                         ', {});
