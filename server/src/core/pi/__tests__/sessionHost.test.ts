import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { PendingAction } from "@personal-os/shared/hitl";
import { Type } from "typebox";
import type { BackendAgentDefinition, ToolContext } from "../../registry/types";
import {
  FakeAgentSession,
  fakeAgentSettledEvent,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../fakeSession";
import { sessionsDirFor } from "../paths";
import {
  ActiveToolsMismatchError,
  ChatBusyError,
  ModelResolutionError,
  PiSessionHost,
  SessionStorageError,
  runTurn,
} from "../sessionHost";

function makeAgent(
  overrides: Partial<BackendAgentDefinition & { toolNames?: string[] }> = {},
): BackendAgentDefinition & { toolNames?: string[] } {
  return {
    id: "librarian",
    name: "Librarian",
    systemPrompt: "Sei un assistente di test.",
    thinkingLevel: "low",
    createTools: () => [
      {
        name: "ping_tool",
        label: "Ping",
        description: "Restituisce pong",
        parameters: Type.Object({ x: Type.String() }),
        execute: async (_id, params: { x: string }) => ({
          content: [{ type: "text", text: `pong:${params.x}` }],
          details: {},
        }),
      },
    ],
    ...overrides,
  };
}

const tempDirs: string[] = [];
function mkTempDir(prefix = "pos-pi-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("PiSessionHost", () => {
  test("(a) due acquire sulla stessa chat lanciano CHAT_BUSY e utenti diversi con stesso chatId sono isolati", async () => {
    const dataDir = mkTempDir();
    const createdSessions: FakeAgentSession[] = [];
    const host = new PiSessionHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        const s = new FakeAgentSession({ activeToolNames: allowedToolNames });
        createdSessions.push(s);
        return s;
      },
    });

    const agent = makeAgent();
    const first = await host.acquire({
      userId: "user-a",
      appId: "books",
      agent,
      chatId: "chat-1",
    });

    await expect(
      host.acquire({
        userId: "user-a",
        appId: "books",
        agent,
        chatId: "chat-1",
      }),
    ).rejects.toThrow(ChatBusyError);

    try {
      await host.acquire({
        userId: "user-a",
        appId: "books",
        agent,
        chatId: "chat-1",
      });
    } catch (err) {
      expect(err).toBeInstanceOf(ChatBusyError);
      expect((err as ChatBusyError).code).toBe("CHAT_BUSY");
    }

    // Utente diverso con stesso chatId non collide (chiave `${userId}:${chatId}`).
    const otherUser = await host.acquire({
      userId: "user-b",
      appId: "books",
      agent,
      chatId: "chat-1",
    });
    expect(host.getPoolSize()).toBe(2);
    expect(createdSessions).toHaveLength(2);

    // Dopo release() la sessione di user-a è riusabile senza ricrearla.
    first.release();
    const reused = await host.acquire({
      userId: "user-a",
      appId: "books",
      agent,
      chatId: "chat-1",
    });
    expect(reused.session).toBe(first.session);
    expect(createdSessions).toHaveLength(2);

    reused.release();
    otherUser.release();
    host.disposeAll();
  });

  test("acquire concorrenti in-flight sulla stessa chat non creano due sessioni (secondo riceve CHAT_BUSY)", async () => {
    const dataDir = mkTempDir();
    let factoryCalls = 0;
    const host = new PiSessionHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        factoryCalls += 1;
        await Bun.sleep(20);
        return new FakeAgentSession({ activeToolNames: allowedToolNames });
      },
    });

    const agent = makeAgent();
    const p1 = host.acquire({
      userId: "user-a",
      appId: "books",
      agent,
      chatId: "chat-race",
    });
    const p2 = host.acquire({
      userId: "user-a",
      appId: "books",
      agent,
      chatId: "chat-race",
    });

    const results = await Promise.allSettled([p1, p2]);
    expect(results[0]!.status).toBe("fulfilled");
    expect(results[1]!.status).toBe("rejected");
    if (results[1]!.status === "rejected") {
      expect(results[1]!.reason).toBeInstanceOf(ChatBusyError);
    }
    expect(factoryCalls).toBe(1);

    if (results[0]!.status === "fulfilled") {
      results[0]!.value.release();
    }
    host.disposeAll();
  });

  test("(b) dispose rimuove la voce dal pool e chiama session.dispose()", async () => {
    const dataDir = mkTempDir();
    const fake = new FakeAgentSession({ activeToolNames: ["ping_tool", "read_attachment"] });
    const host = new PiSessionHost({
      dataDir,
      sessionFactory: async () => fake,
    });

    const acq = await host.acquire({
      userId: "user-a",
      appId: "books",
      agent: makeAgent(),
      chatId: "chat-dispose",
    });
    acq.release();
    expect(host.getPoolSize()).toBe(1);

    const removed = host.dispose("chat-dispose");
    expect(removed).toBe(true);
    expect(fake.disposed).toBe(true);
    expect(host.getPoolSize()).toBe(0);
    expect(host.hasSession("user-a", "chat-dispose")).toBe(false);

    host.disposeAll();
  });

  test("(d) eviction TTL e LRU liberano solo sessioni non busy", async () => {
    const dataDir = mkTempDir();
    let clock = 1_000_000;
    const sessions = new Map<string, FakeAgentSession>();

    const host = new PiSessionHost({
      dataDir,
      ttlMs: 10 * 60 * 1000,
      maxSessions: 2,
      now: () => clock,
      sessionFactory: async ({ chatId, allowedToolNames }) => {
        const s = new FakeAgentSession({ activeToolNames: allowedToolNames });
        sessions.set(chatId, s);
        return s;
      },
    });

    const agent = makeAgent();
    const s1 = await host.acquire({ userId: "u1", appId: "books", agent, chatId: "c1" });
    clock += 1000;
    const s2 = await host.acquire({ userId: "u1", appId: "books", agent, chatId: "c2" });

    // s1 è rilasciata (idle), s2 rimane busy.
    s1.release();

    // Avanza oltre il TTL (10 min): evictIdle deve liberare SOLO c1 (non busy).
    clock += 11 * 60 * 1000;
    const evicted = host.evictIdle();
    expect(evicted).toBe(1);
    expect(sessions.get("c1")!.disposed).toBe(true);
    expect(sessions.get("c2")!.disposed).toBe(false);
    expect(host.hasSession("u1", "c1")).toBe(false);
    expect(host.hasSession("u1", "c2")).toBe(true);

    // LRU test con maxSessions=2: c2 è busy, c3 diventa idle, poi arriva c4 -> c3 (idle LRU) viene evictata, c2 resta.
    clock += 1000;
    const s3 = await host.acquire({ userId: "u1", appId: "books", agent, chatId: "c3" });
    s3.release();
    expect(host.getPoolSize()).toBe(2);

    clock += 1000;
    const s4 = await host.acquire({ userId: "u1", appId: "books", agent, chatId: "c4" });
    expect(sessions.get("c3")!.disposed).toBe(true);
    expect(sessions.get("c2")!.disposed).toBe(false);
    expect(host.hasSession("u1", "c3")).toBe(false);
    expect(host.hasSession("u1", "c2")).toBe(true);
    expect(host.hasSession("u1", "c4")).toBe(true);

    s2.release();
    s4.release();
    host.disposeAll();
  });

  test("ToolContext chiude userId nella closure, turnId è getter su turnRef e release() azzera turnRef", async () => {
    const dataDir = mkTempDir();
    let capturedCtx: ToolContext | undefined;
    const agent = makeAgent({
      createTools: (ctx) => {
        capturedCtx = ctx;
        return [
          {
            name: "ping_tool",
            label: "Ping",
            description: "Ping",
            parameters: Type.Object({ x: Type.String() }),
            execute: async () => ({
              content: [{ type: "text", text: "ok" }],
              details: {},
            }),
          },
        ];
      },
    });

    const host = new PiSessionHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({ activeToolNames: allowedToolNames }),
    });

    const emitted: PendingAction[] = [];
    const acq1 = await host.acquire({
      userId: "user-locked",
      appId: "books",
      agent,
      chatId: "chat-ctx",
      turnRuntime: {
        turnId: "turn-1",
        emitHitlProposed: (a) => emitted.push(a),
      },
    });

    expect(capturedCtx).toBeDefined();
    expect(capturedCtx!.userId).toBe("user-locked");
    expect(Object.isFrozen(capturedCtx)).toBe(true);
    expect(capturedCtx!.turnId).toBe("turn-1");

    const sampleAction: PendingAction = {
      id: "act-1",
      appId: "books",
      chatId: "chat-ctx",
      turnId: "turn-1",
      actionType: "add_book",
      status: "pending",
      payload: {},
      createdAt: new Date().toISOString(),
    };
    capturedCtx!.emitHitlProposed(sampleAction);
    expect(emitted).toHaveLength(1);

    acq1.release();
    expect(capturedCtx!.turnId).toBe("");
    // Dopo release, emitHitlProposed è no-op.
    capturedCtx!.emitHitlProposed(sampleAction);
    expect(emitted).toHaveLength(1);

    // Secondo turno riusa la sessione e aggiorna turnId tramite turnRef.
    const emitted2: PendingAction[] = [];
    const acq2 = await host.acquire({
      userId: "user-locked",
      appId: "books",
      agent,
      chatId: "chat-ctx",
      turnRuntime: {
        turnId: "turn-2",
        emitHitlProposed: (a) => emitted2.push(a),
      },
    });
    expect(capturedCtx!.turnId).toBe("turn-2");
    capturedCtx!.emitHitlProposed(sampleAction);
    expect(emitted2).toHaveLength(1);

    acq2.release();
    host.disposeAll();
  });

  test("(e) FakeAgentSession emette eventi in ordine (delta, tool start/end, agent_settled)", async () => {
    const fake = new FakeAgentSession({
      activeToolNames: ["ping_tool", "read_attachment"],
      events: [
        fakeToolExecutionStartEvent("tc-1", "ping_tool", { x: "ciao" }),
        fakeToolExecutionEndEvent("tc-1", "ping_tool", { pong: "ciao" }, false),
        fakeTextDeltaEvent("Ciao "),
        fakeTextDeltaEvent("mondo!"),
        fakeAgentSettledEvent(false),
      ],
    });

    const received: string[] = [];
    const unsub = fake.subscribe((ev: AgentSessionEvent) => {
      if (ev.type === "message_update" && ev.assistantMessageEvent.type === "text_delta") {
        received.push(`delta:${ev.assistantMessageEvent.delta}`);
      } else if (ev.type === "tool_execution_start") {
        received.push(`tool_start:${ev.toolName}`);
      } else if (ev.type === "tool_execution_end") {
        received.push(`tool_end:${ev.toolName}`);
      } else if (ev.type === "agent_settled") {
        received.push(`settled:${ev.aborted}`);
      }
    });

    await fake.prompt("ping");
    unsub();

    expect(received).toEqual([
      "tool_start:ping_tool",
      "tool_end:ping_tool",
      "delta:Ciao ",
      "delta:mondo!",
      "settled:false",
    ]);
    expect(fake.getLastAssistantText()).toBe("Ciao mondo!");
  });

  test("runTurn scade dopo timeoutMs, chiama abort(), non rigetta e conserva il parziale", async () => {
    const fake = new FakeAgentSession({
      events: [fakeTextDeltaEvent("Testo parziale ")],
      hangUntilAbort: true,
    });

    let onTimeoutCalled = false;
    const result = await runTurn(fake, "scrivi molto", {
      timeoutMs: 25,
      onTimeout: () => {
        onTimeoutCalled = true;
      },
    });

    expect(onTimeoutCalled).toBe(true);
    expect(fake.abortCount).toBe(1);
    expect(result.timedOut).toBe(true);
    expect(result.aborted).toBe(true);
    expect(result.partialText).toBe("Testo parziale ");
  });

  test("rifiuta sessioni i cui tool attivi non corrispondono esattamente all'allowlist", async () => {
    const dataDir = mkTempDir();
    const fake = new FakeAgentSession({
      activeToolNames: ["ping_tool", "bash"],
    });
    const host = new PiSessionHost({
      dataDir,
      sessionFactory: async () => fake,
    });

    await expect(
      host.acquire({
        userId: "u1",
        appId: "books",
        agent: makeAgent(),
        chatId: "c1",
      }),
    ).rejects.toThrow(ActiveToolsMismatchError);
    expect(fake.disposed).toBe(true);
    expect(host.getPoolSize()).toBe(0);
    host.disposeAll();
  });

  test("fail-fast su modello non risolvibile include il nome del modello", async () => {
    const dataDir = mkTempDir();
    const host = new PiSessionHost({
      dataDir,
      llmProvider: "opencode-go",
      llmModel: "modello-che-non-esiste-999",
    });

    await expect(host.init()).rejects.toThrow(ModelResolutionError);
    await expect(host.init()).rejects.toThrow("opencode-go/modello-che-non-esiste-999");
    host.disposeAll();
  });

  test("JSONL corrotto fallisce con messaggio che indica il file esatto", async () => {
    const dataDir = mkTempDir();
    const agent = makeAgent();
    const sDir = sessionsDirFor("u1", "books", agent.id, "c-corrupt", dataDir);
    fs.mkdirSync(sDir, { recursive: true });
    const corruptFile = path.join(sDir, "corrupt-session.jsonl");
    fs.writeFileSync(corruptFile, "{non è json valido\n", "utf8");

    const host = new PiSessionHost({
      dataDir,
      llmProvider: "opencode-go",
      llmModel: "deepseek-v4.1-flash",
    });

    try {
      await host.acquire({
        userId: "u1",
        appId: "books",
        agent,
        chatId: "c-corrupt",
      });
      throw new Error("Atteso SessionStorageError");
    } catch (err) {
      expect(err).toBeInstanceOf(SessionStorageError);
      expect((err as Error).message).toContain(corruptFile);
    } finally {
      host.disposeAll();
    }
  });

  test("sessione Pi SDK reale (offline, 0 token) espone esattamente i customTools e disattiva auto-compaction", async () => {
    const dataDir = mkTempDir();
    const host = new PiSessionHost({
      dataDir,
      llmProvider: "opencode-go",
      llmModel: "deepseek-v4.1-flash",
    });

    const acq = await host.acquire({
      userId: "u1",
      appId: "books",
      agent: makeAgent(),
      chatId: "c-real-offline",
    });

    try {
      // i tool del plugin più quello che il core aggiunge sempre
      expect(acq.session.getActiveToolNames()).toEqual([
        "ping_tool",
        "read_attachment",
      ]);
    } finally {
      acq.release();
      host.disposeAll();
    }
  });

  test("steer() ritorna no_session se assente o idle, delega a session.steer() se busy, e getActiveTurnId riflette il turno attivo", async () => {
    const dataDir = mkTempDir();
    const fake = new FakeAgentSession({ activeToolNames: ["ping_tool", "read_attachment"] });
    const host = new PiSessionHost({
      dataDir,
      sessionFactory: async () => fake,
    });

    expect(await host.steer("u1", "c-steer", "ciao")).toBe("no_session");
    expect(host.getActiveTurnId("u1", "c-steer")).toBeNull();

    const acq = await host.acquire({
      userId: "u1",
      appId: "books",
      agent: makeAgent(),
      chatId: "c-steer",
      turnRuntime: {
        turnId: "turn-active-1",
        emitHitlProposed: () => {},
      },
    });

    expect(host.getActiveTurnId("u1", "c-steer")).toBe("turn-active-1");
    expect(await host.steer("u1", "c-steer", "aggiungi dettagli")).toBe("queued");
    expect(fake.steerHistory).toEqual([{ text: "aggiungi dettagli" }]);

    fake.setSteerDisposition("handled");
    expect(await host.steer("u1", "c-steer", "/cmd")).toBe("handled");

    acq.release();
    expect(host.getActiveTurnId("u1", "c-steer")).toBeNull();
    expect(await host.steer("u1", "c-steer", "dopo release")).toBe("no_session");

    host.disposeAll();
  });
});
