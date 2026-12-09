import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  readStoredCredential,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const sourceAgentDir =
  process.env.AGENT_DIR?.trim() || path.join(os.homedir(), ".pi", "agent");
const llmProvider = process.env.LLM_PROVIDER?.trim() || "opencode-go";
const llmModel = process.env.LLM_MODEL?.trim() || "deepseek-v4.1-flash";

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pos-smoke-"));
const copiedAgentDir = path.join(tempRoot, "agent-dir");
const sandboxDir = path.join(tempRoot, "sandbox");
const sessionsDir = path.join(tempRoot, "sessions");
fs.mkdirSync(copiedAgentDir, { recursive: true });
fs.mkdirSync(sandboxDir, { recursive: true });
fs.mkdirSync(sessionsDir, { recursive: true });

for (const fileName of [
  "auth.json",
  "models.json",
  "models-store.json",
]) {
  const src = path.join(sourceAgentDir, fileName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(copiedAgentDir, fileName));
  }
}

try {
  const modelRuntime = await ModelRuntime.create({
    authPath: path.join(copiedAgentDir, "auth.json"),
    modelsPath: null,
  });

  const envApiKey = process.env.OPENCODE_API_KEY?.trim();
  if (envApiKey) {
    await modelRuntime.setRuntimeApiKey(llmProvider, envApiKey);
  } else {
    const cred = readStoredCredential(
      llmProvider,
      path.join(copiedAgentDir, "auth.json"),
    );
    if (cred?.type === "api_key" && cred.key) {
      await modelRuntime.setRuntimeApiKey(llmProvider, cred.key);
    }
  }

  if (!modelRuntime.hasConfiguredAuth(llmProvider)) {
    throw new Error(
      `Credenziali mancanti per provider "${llmProvider}". Imposta OPENCODE_API_KEY o AGENT_DIR con auth.json valido.`,
    );
  }

  const model = modelRuntime.getModel(llmProvider, llmModel);
  if (!model) {
    throw new Error(`Modello ${llmProvider}/${llmModel} non trovato`);
  }

  const loader = new DefaultResourceLoader({
    cwd: sandboxDir,
    agentDir: copiedAgentDir,
    noExtensions: true,
    systemPromptOverride: () =>
      "Sei un assistente minimale. Chiama ping_tool con x='ciao' e rispondi in massimo 5 parole.",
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
    cwd: sandboxDir,
    agentDir: copiedAgentDir,
    modelRuntime,
    model,
    thinkingLevel: "off",
    resourceLoader: loader,
    sessionManager: SessionManager.create(sandboxDir, sessionsDir),
    noTools: "all",
    tools: ["ping_tool"],
    customTools: [pingTool],
  });

  const activeTools = session.getActiveToolNames();
  console.log("activeTools:", JSON.stringify(activeTools));
  if (activeTools.length !== 1 || activeTools[0] !== "ping_tool") {
    throw new Error(
      `Attesi tool attivi ["ping_tool"], ottenuti ${JSON.stringify(activeTools)}`,
    );
  }

  const t0 = performance.now();
  const milestones: string[] = [];
  let toolEndCount = 0;
  let lastToolEndIndex = -1;
  let settledCount = 0;
  let settledIndex = -1;

  const unsubscribe = session.subscribe((event: any) => {
    if (event.type === "tool_execution_end") {
      toolEndCount += 1;
      lastToolEndIndex = milestones.length;
      milestones.push(`tool_execution_end(${event.toolName},isError=${Boolean(event.isError)})`);
    } else if (event.type === "agent_end") {
      milestones.push("agent_end");
    } else if (event.type === "agent_settled") {
      settledCount += 1;
      settledIndex = milestones.length;
      milestones.push(`agent_settled(aborted=${Boolean(event.aborted)})`);
    }
  });

  try {
    await session.prompt('Usa ping_tool con x="ciao" e dimmi cosa restituisce.');
    milestones.push("PROMPT_RESOLVED");
    const elapsedMs = Math.round(performance.now() - t0);

    console.log("milestones:", milestones.join(" -> "));
    console.log("settledCount:", settledCount);
    console.log("toolEndCount:", toolEndCount);
    console.log("lastAssistantText:", JSON.stringify(session.getLastAssistantText()));
    console.log("contextUsage:", JSON.stringify(session.getContextUsage()));
    console.log(`durationMs: ${elapsedMs}`);

    if (toolEndCount < 1) {
      throw new Error(`Atteso almeno 1 tool_execution_end, ottenuti ${toolEndCount}`);
    }
    if (settledCount !== 1) {
      throw new Error(`Atteso esattamente 1 agent_settled, ottenuti ${settledCount}`);
    }
    if (settledIndex <= lastToolEndIndex) {
      throw new Error(
        `Ordine invalido: agent_settled (${settledIndex}) prima di tool_execution_end (${lastToolEndIndex})`,
      );
    }
    if (milestones.at(-1) !== "PROMPT_RESOLVED") {
      throw new Error("prompt() non ha risolto dopo agent_settled");
    }

    console.log("SMOKE PASS: agent_settled arrivato 1 volta dopo tool_execution_end e prima di prompt() resolve.");
  } finally {
    unsubscribe();
    session.dispose();
  }
} finally {
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // ignore temp cleanup errors
  }
}
