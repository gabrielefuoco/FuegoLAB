import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const baseDir = process.env.SMOKE_DIR ?? "/tmp/pos-smoke";
const agentDir = process.env.AGENT_DIR ?? join(baseDir, "agent-dir");
const cwd = process.env.SANDBOX_DIR ?? join(baseDir, "sandbox");

const modelRuntime = await ModelRuntime.create({
  authPath: join(agentDir, "auth.json"),
  modelsPath: join(agentDir, "models.json"),
  modelsStorePath: join(agentDir, "models-store.json"),
});

const model = modelRuntime.getModel("opencode-go", "deepseek-v4.1-flash");
if (!model) throw new Error("Model opencode-go/deepseek-v4.1-flash not found");

const loader = new DefaultResourceLoader({
  cwd,
  agentDir,
  noExtensions: true,
  systemPromptOverride: () => "Sei un assistente minimale. Usa i tool richiesti e rispondi in una riga.",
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
    details: { echo: params.x },
  }),
};

const { session } = await createAgentSession({
  cwd,
  agentDir,
  modelRuntime,
  model,
  thinkingLevel: "off",
  resourceLoader: loader,
  sessionManager: SessionManager.inMemory(cwd),
  noTools: "all",
  tools: ["ping_tool"],
  customTools: [pingTool],
});

console.log("activeTools:", JSON.stringify(session.getActiveToolNames()));
console.log("model:", `${session.model?.provider}/${session.model?.id}`);

const t0 = performance.now();
let seq = 0;
let settledCount = 0;

const unsubscribe = session.subscribe((event: any) => {
  const dt = (performance.now() - t0).toFixed(0).padStart(5, " ");
  let detail = "";
  if (event.type === "message_update") {
    const ame = event.assistantMessageEvent;
    detail = `(${ame?.type}${ame?.type === "text_delta" ? `:${JSON.stringify(ame.delta)}` : ""})`;
  } else if (event.type === "message_start" || event.type === "message_end") {
    detail = `(role=${event.message?.role})`;
  } else if (event.type === "tool_execution_start" || event.type === "tool_execution_end") {
    detail = `(tool=${event.toolName}${event.type === "tool_execution_end" ? `,isError=${event.isError}` : ""})`;
  } else if (event.type === "agent_end") {
    detail = `(willRetry=${event.willRetry},msgs=${event.messages?.length})`;
  } else if (event.type === "agent_settled") {
    settledCount++;
    detail = `(aborted=${event.aborted})`;
  }
  console.log(`${String(++seq).padStart(2, "0")} [+${dt}ms] ${event.type}${detail ? " " + detail : ""}`);
});

try {
  await session.prompt('Usa ping_tool con x="ciao" e dimmi cosa restituisce.');
  const dt = (performance.now() - t0).toFixed(0).padStart(5, " ");
  console.log(`PROMPT_RESOLVED [+${dt}ms]`);
  console.log("settledCount:", settledCount);
  console.log("lastAssistantText:", JSON.stringify(session.getLastAssistantText()));
  console.log("contextUsage:", JSON.stringify(session.getContextUsage()));
} finally {
  unsubscribe();
  session.dispose();
}
