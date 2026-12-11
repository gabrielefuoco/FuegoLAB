/**
 * Bench: costo di aprire una sessione Pi per turno (niente pool).
 * Chat con ~100 messaggi già nel JSONL. Nessuna chiamata al modello: misura solo
 * costruzione sessione (ModelRuntime, loader skill, lettura JSONL, tool).
 *
 * Uso: bun run <questo file> (dalla root del repo)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { PiSessionHost } from "../src/core/pi/sessionHost";
import { sessionsDirFor, sandboxDirFor } from "../src/core/pi/paths";
import type { BackendAgentDefinition } from "../src/core/registry/types";

const AGENT: BackendAgentDefinition & { toolNames?: string[] } = {
  id: "librarian",
  name: "Librarian",
  systemPrompt: "Sei un bibliotecario di test.",
  thinkingLevel: "low",
  createTools: () => [],
};

const MESSAGES = Number(process.env.BENCH_MESSAGES ?? 100);
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 5);

function seedJsonl(sessionsDir: string, sandboxDir: string): string {
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(sandboxDir, { recursive: true });
  const manager = SessionManager.create(sandboxDir, sessionsDir);
  for (let i = 0; i < MESSAGES; i += 1) {
    const role = i % 2 === 0 ? "user" : "assistant";
    const text = `Messaggio ${i}: ${"lorem ipsum dolor sit amet ".repeat(20)}`;
    manager.appendMessage(
      role === "user"
        ? {
            role: "user",
            content: [{ type: "text", text }],
            timestamp: Date.now(),
          }
        : {
            role: "assistant",
            content: [{ type: "text", text }],
            api: "openai-completions",
            provider: "fake",
            model: "fake-model",
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: "stop",
            timestamp: Date.now(),
          },
    );
  }
  const file = manager.getSessionFile();
  if (!file) throw new Error("nessun file sessione scritto");
  return file;
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bench-open-session-"));
const sandboxDir = sandboxDirFor(dataDir);
const sessionsDir = sessionsDirFor("u-bench", "books", AGENT.id, "chat-bench", dataDir);
const jsonl = seedJsonl(sessionsDir, sandboxDir);
const sizeKb = Math.round(fs.statSync(jsonl).size / 1024);

const host = new PiSessionHost({
  dataDir,
  llmProvider: "opencode-go",
  llmModel: "deepseek-v4.1-flash",
});

// warm-up (runtime modelli, prima lettura del JSONL)
const warm = await host.openSession({ userId: "u-bench", appId: "books", agent: AGENT, chatId: "chat-bench" });
warm.release();

const samples: number[] = [];
for (let i = 0; i < ROUNDS; i += 1) {
  const t0 = performance.now();
  const opened = await host.openSession({
    userId: "u-bench",
    appId: "books",
    agent: AGENT,
    chatId: "chat-bench",
    turnRuntime: { turnId: `t-${i}`, emitHitlProposed: () => {} },
  });
  const dt = performance.now() - t0;
  samples.push(dt);
  opened.release();
}

const sorted = [...samples].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)]!;
const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
console.log(JSON.stringify({
  jsonl,
  fileKb: sizeKb,
  messages: MESSAGES,
  rounds: ROUNDS,
  samplesMs: samples.map((n) => Math.round(n * 100) / 100),
  medianMs: Math.round(median * 100) / 100,
  p95Ms: Math.round(p95 * 100) / 100,
  minMs: Math.round(sorted[0]! * 100) / 100,
  maxMs: Math.round(sorted[sorted.length - 1]! * 100) / 100,
  activeTurnsAfter: host.getActiveTurnCount(),
}, null, 2));

host.disposeAll();
fs.rmSync(dataDir, { recursive: true, force: true });
