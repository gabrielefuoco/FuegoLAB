import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";

const baseDir = process.env.SMOKE_DIR ?? "/tmp/pos-smoke";
const agentDir = process.env.AGENT_DIR ?? join(baseDir, "agent-dir");
const cwd = process.env.SANDBOX_DIR ?? join(baseDir, "sandbox");

const modelRuntime = await ModelRuntime.create({
  authPath: join(agentDir, "auth.json"),
  modelsPath: join(agentDir, "models.json"),
  modelsStorePath: join(agentDir, "models-store.json"),
});

const model = modelRuntime.getModel("opencode-go", "deepseek-v4.1-flash");
if (!model) throw new Error("Model not found");

const loader = new DefaultResourceLoader({
  cwd,
  agentDir,
  noExtensions: true,
  systemPromptOverride: () => "Rispondi direttamente senza preamboli.",
  appendSystemPromptOverride: () => [],
});
await loader.reload();

const { session } = await createAgentSession({
  cwd,
  agentDir,
  modelRuntime,
  model,
  thinkingLevel: "off",
  resourceLoader: loader,
  sessionManager: SessionManager.inMemory(cwd),
  noTools: "all",
  tools: [],
});

let textDeltas = 0;
let abortTriggered = false;
let abortPromise: Promise<void> | null = null;
const t0 = performance.now();

const unsubscribe = session.subscribe((event: any) => {
  const dt = (performance.now() - t0).toFixed(0).padStart(5, " ");
  let detail = "";
  if (event.type === "message_update") {
    const ame = event.assistantMessageEvent;
    detail = `(${ame?.type}${ame?.type === "text_delta" ? `:${JSON.stringify(ame.delta)}` : ""})`;
    if (ame?.type === "text_delta" && ++textDeltas >= 3 && !abortTriggered) {
      abortTriggered = true;
      console.log(`TRIGGERING session.abort() at [+${dt}ms] after ${textDeltas} deltas`);
      abortPromise = session.abort();
    }
  } else if (event.type === "message_start" || event.type === "message_end") {
    detail = `(role=${event.message?.role},stopReason=${event.message?.stopReason ?? "-"})`;
  } else if (event.type === "agent_end") {
    detail = `(willRetry=${event.willRetry},msgs=${event.messages?.length})`;
  } else if (event.type === "agent_settled") {
    detail = `(aborted=${event.aborted})`;
  }
  console.log(`[+${dt}ms] ${event.type}${detail ? " " + detail : ""}`);
});

try {
  await session.prompt("Scrivi i numeri da 1 a 50 separati da virgola.");
  console.log("prompt() resolved normally");
  if (abortPromise) await abortPromise;
  console.log("lastAssistantText:", JSON.stringify(session.getLastAssistantText()));
  console.log("contextUsage:", JSON.stringify(session.getContextUsage()));
} finally {
  unsubscribe();
  session.dispose();
}
