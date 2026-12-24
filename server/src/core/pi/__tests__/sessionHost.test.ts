import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { Type } from "typebox";
import type { BackendAgentDefinition, ToolContext } from "../../registry/types";
import {
  FakeAgentSession,
  fakeAgentSettledEvent,
  fakeCompactionEndEvent,
  fakeCompactionStartEvent,
  fakeTextDeltaEvent,
  fakeToolExecutionEndEvent,
  fakeToolExecutionStartEvent,
} from "../fakeSession";
import { sessionsDirFor } from "../paths";
import {
  ActiveToolsMismatchError,
  ChatBusyError,
  ModelResolutionError,
  PiProviderSession,
  PiSessionHost,
  SessionStorageError,
  resolveAgentModelChoice,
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
const hosts: PiSessionHost[] = [];

function mkTempDir(prefix = "pos-pi-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeHost(options: ConstructorParameters<typeof PiSessionHost>[0] = {}) {
  const host = new PiSessionHost(options);
  hosts.push(host);
  return host;
}

afterEach(() => {
  while (hosts.length > 0) {
    hosts.pop()!.disposeAll();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("PiSessionHost: una sessione per turno, niente pool", () => {
  test("(a) un secondo turno sulla stessa chat prende CHAT_BUSY, utenti diversi sono isolati, e il turno dopo il release crea una sessione nuova", async () => {
    const dataDir = mkTempDir();
    const createdSessions: FakeAgentSession[] = [];
    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        const s = new FakeAgentSession({ activeToolNames: allowedToolNames });
        createdSessions.push(s);
        return s;
      },
    });

    const agent = makeAgent();
    const first = await host.openSession({
      userId: "user-a",
      appId: "books",
      agent,
      chatId: "chat-1",
    });
    expect(host.isBusy("user-a", "chat-1")).toBe(true);
    expect(host.getActiveTurnCount()).toBe(1);

    await expect(
      host.openSession({
        userId: "user-a",
        appId: "books",
        agent,
        chatId: "chat-1",
      }),
    ).rejects.toThrow(ChatBusyError);

    try {
      await host.openSession({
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
    const otherUser = await host.openSession({
      userId: "user-b",
      appId: "books",
      agent,
      chatId: "chat-1",
    });
    expect(host.getActiveTurnCount()).toBe(2);
    expect(createdSessions).toHaveLength(2);

    // Nessun riuso: dopo release() la sessione è disposta e il turno dopo la ricrea.
    first.release();
    // La sessione aperta è la faccia neutra del provider (ticket 155): il cast scende al
    // tipo concreto solo per leggere lo stato interno del fake. L'asserzione non cambia.
    expect((first.session as unknown as FakeAgentSession).disposed).toBe(true);
    expect(host.isBusy("user-a", "chat-1")).toBe(false);
    expect(host.getActiveTurnCount()).toBe(1);

    const second = await host.openSession({
      userId: "user-a",
      appId: "books",
      agent,
      chatId: "chat-1",
    });
    expect(second.session).not.toBe(first.session);
    expect(createdSessions).toHaveLength(3);
    expect((first.session as unknown as FakeAgentSession).disposed).toBe(true);

    second.release();
    otherUser.release();
    expect(host.getActiveTurnCount()).toBe(0);
    expect(createdSessions.every((s) => s.disposed)).toBe(true);
  });

  test("openSession concorrenti in-flight sulla stessa chat non creano due sessioni (il secondo riceve CHAT_BUSY)", async () => {
    const dataDir = mkTempDir();
    let factoryCalls = 0;
    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        factoryCalls += 1;
        await Bun.sleep(20);
        return new FakeAgentSession({ activeToolNames: allowedToolNames });
      },
    });

    const agent = makeAgent();
    const p1 = host.openSession({
      userId: "user-a",
      appId: "books",
      agent,
      chatId: "chat-race",
    });
    const p2 = host.openSession({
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
    expect(host.getActiveTurnCount()).toBe(0);
  });

  test("durante l'apertura la chat è già occupata (CHAT_BUSY al secondo turno) e steer/abort rispondono no_session", async () => {
    const dataDir = mkTempDir();
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    let fake!: FakeAgentSession;
    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        await gate;
        fake = new FakeAgentSession({ activeToolNames: allowedToolNames });
        return fake;
      },
    });

    const opened = host.openSession({
      userId: "user-a",
      appId: "books",
      agent: makeAgent(),
      chatId: "chat-opening",
      turnRuntime: { turnId: "turn-opening", emitHitlProposed: () => {} },
    });

    // Il registro c'è già: la chat è occupata e il turnId è leggibile.
    expect(host.isBusy("user-a", "chat-opening")).toBe(true);
    expect(host.getActiveTurnId("user-a", "chat-opening")).toBe("turn-opening");
    // Stessa semantica di prima: la sessione non è ancora pronta, quindi niente steer.
    expect(await host.steer("user-a", "chat-opening", "troppo presto")).toBe(
      "no_session",
    );
    expect(await host.abort("user-a", "chat-opening")).toBe(false);

    openGate();
    const acquired = await opened;

    expect(await host.steer("user-a", "chat-opening", "adesso sì")).toBe(
      "queued",
    );
    expect(fake.steerHistory).toEqual([{ text: "adesso sì" }]);

    acquired.release();
  });

  test("release() dispone la sessione, svuota il registro ed è idempotente", async () => {
    const dataDir = mkTempDir();
    const fake = new FakeAgentSession({
      activeToolNames: [
        "ping_tool",
        "read",
        "hitl_status",
        "hitl_wait",
        "propose_form",
        "notify_user",
        "enrich_places",
        "geocode_place",
        "google_maps_place",
      ],
    });
    const host = makeHost({
      dataDir,
      sessionFactory: async () => fake,
    });

    const acq = await host.openSession({
      userId: "user-a",
      appId: "books",
      agent: makeAgent(),
      chatId: "chat-dispose",
    });
    expect(host.isBusy("user-a", "chat-dispose")).toBe(true);

    acq.release();
    expect(fake.disposed).toBe(true);
    expect(host.isBusy("user-a", "chat-dispose")).toBe(false);
    expect(host.getActiveTurnCount()).toBe(0);
    expect(await host.steer("user-a", "chat-dispose", "ciao")).toBe("no_session");
    expect(await host.abort("user-a", "chat-dispose")).toBe(false);

    // seconda chiamata: nessun errore, nessun doppio dispose osservabile
    acq.release();
    expect(host.getActiveTurnCount()).toBe(0);
  });

  test("dispose(userId, chatId) chiude la sessione attiva; disposeAll non lancia su sessioni già disposte", async () => {
    const dataDir = mkTempDir();
    const fake = new FakeAgentSession({
      activeToolNames: [
        "ping_tool",
        "read",
        "hitl_status",
        "hitl_wait",
        "propose_form",
        "notify_user",
        "enrich_places",
        "geocode_place",
        "google_maps_place",
      ],
    });
    const host = makeHost({ dataDir, sessionFactory: async () => fake });

    await host.openSession({
      userId: "user-a",
      appId: "books",
      agent: makeAgent(),
      chatId: "chat-kill",
    });

    expect(host.dispose("chat-kill")).toBe(true);
    expect(fake.disposed).toBe(true);
    expect(host.getActiveTurnCount()).toBe(0);
    expect(host.dispose("chat-kill")).toBe(false);

    // disposeAll su registro vuoto e ripetuto: idempotente.
    host.disposeAll();
    host.disposeAll();
    expect(host.getActiveTurnCount()).toBe(0);
  });

  test("errore nel turno: release() nel finally dispone comunque la sessione e svuota il registro", async () => {
    const dataDir = mkTempDir();
    let fake!: FakeAgentSession;
    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        fake = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          turns: [
            {
              onPrompt: async () => {
                throw new Error("provider esploso");
              },
            },
          ],
        });
        return fake;
      },
    });

    const acq = await host.openSession({
      userId: "user-a",
      appId: "books",
      agent: makeAgent(),
      chatId: "chat-error",
      turnRuntime: { turnId: "turn-error", emitHitlProposed: () => {} },
    });

    try {
      await host.runTurn(acq.session, "ciao");
      throw new Error("Atteso il rigetto del turno");
    } catch (err) {
      expect((err as Error).message).toContain("provider esploso");
    } finally {
      acq.release();
    }

    expect(fake.disposed).toBe(true);
    expect(host.getActiveTurnCount()).toBe(0);
    expect(host.getActiveTurnId("user-a", "chat-error")).toBeNull();
  });

  test("timeout del turno: la sessione viene disposta e il registro resta vuoto", async () => {
    const dataDir = mkTempDir();
    let fake!: FakeAgentSession;
    const host = makeHost({
      dataDir,
      turnTimeoutMs: 20,
      sessionFactory: async ({ allowedToolNames }) => {
        fake = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("parziale")],
          hangUntilAbort: true,
        });
        return fake;
      },
    });

    const acq = await host.openSession({
      userId: "user-a",
      appId: "books",
      agent: makeAgent(),
      chatId: "chat-timeout",
    });

    try {
      const result = await host.runTurn(acq.session, "scrivi molto");
      expect(result.timedOut).toBe(true);
    } finally {
      acq.release();
    }

    expect(fake.disposed).toBe(true);
    expect(host.getActiveTurnCount()).toBe(0);
    expect(host.isBusy("user-a", "chat-timeout")).toBe(false);
  });

  test("steer/abort raggiungono la sessione viva del turno (e non una sessione di ieri)", async () => {
    const dataDir = mkTempDir();
    const created: FakeAgentSession[] = [];
    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        const s = new FakeAgentSession({
          activeToolNames: allowedToolNames,
          events: [fakeTextDeltaEvent("in corso")],
          hangUntilAbort: true,
        });
        created.push(s);
        return s;
      },
    });
    const agent = makeAgent();

    expect(await host.steer("u1", "c-steer", "ciao")).toBe("no_session");
    expect(host.getActiveTurnId("u1", "c-steer")).toBeNull();
    expect(await host.abort("u1", "c-steer")).toBe(false);

    const acq = await host.openSession({
      userId: "u1",
      appId: "books",
      agent,
      chatId: "c-steer",
      turnRuntime: {
        turnId: "turn-active-1",
        emitHitlProposed: () => {},
      },
    });
    const live = created[0]!;
    const turn = host.runTurn(acq.session, "prima richiesta");

    expect(host.getActiveTurnId("u1", "c-steer")).toBe("turn-active-1");
    expect(await host.steer("u1", "c-steer", "aggiungi dettagli")).toBe("queued");
    expect(live.steerHistory).toEqual([{ text: "aggiungi dettagli" }]);

    live.setSteerDisposition("handled");
    expect(await host.steer("u1", "c-steer", "/cmd")).toBe("handled");

    expect(await host.abort("u1", "c-steer")).toBe(true);
    expect(live.abortCount).toBe(1);
    await turn;

    acq.release();
    expect(host.getActiveTurnId("u1", "c-steer")).toBeNull();
    expect(await host.steer("u1", "c-steer", "dopo release")).toBe("no_session");
    expect(await host.abort("u1", "c-steer")).toBe(false);
  });

  test("ToolContext chiude userId nella closure, turnId è getter su turnRef e release() azzera turnRef", async () => {
    const dataDir = mkTempDir();
    const ctxs: ToolContext[] = [];
    const agent = makeAgent({
      createTools: (ctx) => {
        ctxs.push(ctx);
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

    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) =>
        new FakeAgentSession({ activeToolNames: allowedToolNames }),
    });

    const emitted: PendingAction[] = [];
    const acq1 = await host.openSession({
      userId: "user-locked",
      appId: "books",
      agent,
      chatId: "chat-ctx",
      turnRuntime: {
        turnId: "turn-1",
        emitHitlProposed: (a) => emitted.push(a),
      },
    });

    const ctx1 = ctxs[0]!;
    expect(ctx1).toBeDefined();
    expect(ctx1.userId).toBe("user-locked");
    expect(Object.isFrozen(ctx1)).toBe(true);
    expect(ctx1.turnId).toBe("turn-1");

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
    ctx1.emitHitlProposed(sampleAction);
    expect(emitted).toHaveLength(1);

    acq1.release();
    expect(ctx1.turnId).toBe("");
    // Dopo release, emitHitlProposed è no-op.
    ctx1.emitHitlProposed(sampleAction);
    expect(emitted).toHaveLength(1);

    // Il turno successivo ha un ToolContext nuovo (sessione nuova) con il suo turnId.
    const emitted2: PendingAction[] = [];
    const acq2 = await host.openSession({
      userId: "user-locked",
      appId: "books",
      agent,
      chatId: "chat-ctx",
      turnRuntime: {
        turnId: "turn-2",
        emitHitlProposed: (a) => emitted2.push(a),
      },
    });
    const ctx2 = ctxs[1]!;
    expect(ctx2).not.toBe(ctx1);
    expect(ctx2.turnId).toBe("turn-2");
    ctx2.emitHitlProposed(sampleAction);
    expect(emitted2).toHaveLength(1);
    // Il vecchio contesto resta muto: nessuna azione HITL finisce nel turno sbagliato.
    expect(emitted).toHaveLength(1);

    acq2.release();
  });

  test("rifiuta sessioni i cui tool attivi non corrispondono esattamente all'allowlist", async () => {
    const dataDir = mkTempDir();
    const fake = new FakeAgentSession({
      activeToolNames: ["ping_tool", "bash"],
    });
    const host = makeHost({
      dataDir,
      sessionFactory: async () => fake,
    });

    await expect(
      host.openSession({
        userId: "u1",
        appId: "books",
        agent: makeAgent(),
        chatId: "c1",
      }),
    ).rejects.toThrow(ActiveToolsMismatchError);
    expect(fake.disposed).toBe(true);
    expect(host.getActiveTurnCount()).toBe(0);
    expect(host.isBusy("u1", "c1")).toBe(false);
  });

  test("50 turni sulla stessa chat: nessuna sessione residua nel registro", async () => {
    const dataDir = mkTempDir();
    const created: FakeAgentSession[] = [];
    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        const s = new FakeAgentSession({ activeToolNames: allowedToolNames });
        created.push(s);
        return s;
      },
    });
    const agent = makeAgent();

    for (let i = 0; i < 50; i += 1) {
      const acq = await host.openSession({
        userId: "u1",
        appId: "books",
        agent,
        chatId: "chat-lunga",
        turnRuntime: { turnId: `turn-${i}`, emitHitlProposed: () => {} },
      });
      try {
        await host.runTurn(acq.session, `messaggio ${i}`);
      } finally {
        acq.release();
      }
      expect(host.getActiveTurnCount()).toBe(0);
    }

    expect(created).toHaveLength(50);
    expect(created.every((s) => s.disposed)).toBe(true);
    expect(host.getActiveTurnCount()).toBe(0);
    expect(host.isBusy("u1", "chat-lunga")).toBe(false);
  });

  test("sessione Pi SDK reale (offline, 0 token): il JSONL resta uno, e dopo il release nessuna sessione o file resta aperto", async () => {
    const dataDir = mkTempDir();
    const agent = makeAgent();
    const host = makeHost({
      dataDir,
      llmProvider: "opencode-go",
      llmModel: "deepseek-v4.1-flash",
    });
    const sessionsDir = sessionsDirFor("u1", "books", agent.id, "c-real-offline", dataDir);
    const sandboxDir = path.join(dataDir, "sandbox");
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.mkdirSync(sandboxDir, { recursive: true });

    // Una conversazione già su disco: il turno la rilegge a ogni apertura e continua lo
    // **stesso** file (il Pi SDK non crea un JSONL finché non c'è un messaggio).
    const manager = SessionManager.create(sandboxDir, sessionsDir);
    for (let i = 0; i < 4; i += 1) {
      manager.appendMessage({
        role: "user",
        content: [{ type: "text", text: `messaggio ${i}` }],
        timestamp: Date.now(),
      });
    }
    expect(manager.getSessionFile()).toBeString();

    // Tre turni consecutivi: ogni turno apre e chiude una sessione sul medesimo JSONL.
    for (let i = 0; i < 3; i += 1) {
      const acq = await host.openSession({
        userId: "u1",
        appId: "books",
        agent,
        chatId: "c-real-offline",
        turnRuntime: { turnId: `turn-real-${i}`, emitHitlProposed: () => {} },
      });
      try {
        // i tool del plugin più quelli che il core aggiunge sempre
        expect(acq.session.getActiveToolNames()).toEqual([
          "ping_tool",
          "read",
          "hitl_status",
          "hitl_wait",
          "propose_form",
          "notify_user",
          "enrich_places",
          "geocode_place",
          "google_maps_place",
        ]);
      } finally {
        acq.release();
      }
      expect(host.getActiveTurnCount()).toBe(0);
    }

    const jsonlFiles = fs
      .readdirSync(sessionsDir)
      .filter((name) => name.endsWith(".jsonl"));
    expect(jsonlFiles).toHaveLength(1);

    // Su Windows un handle ancora aperto impedisce la rimozione: se il dispose ha
    // chiuso il JSONL, rimuovere la cartella non lancia.
    expect(() => fs.rmSync(dataDir, { recursive: true, force: true })).not.toThrow();
  });

  test("(e) FakeAgentSession emette eventi in ordine (delta, tool start/end, agent_settled)", async () => {
    const fake = new FakeAgentSession({
      activeToolNames: ["ping_tool", "read"],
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

  test("risoluzione modello: quello dell'agente vince, senza dichiarazione vale il globale", () => {
    expect(
      resolveAgentModelChoice(undefined, "opencode-go", "deepseek-v4.1-flash"),
    ).toEqual({
      provider: "opencode-go",
      modelId: "deepseek-v4.1-flash",
      source: "global",
    });
    expect(
      resolveAgentModelChoice("qwen3.8-flash", "opencode-go", "deepseek-v4.1-flash"),
    ).toEqual({
      provider: "opencode-go",
      modelId: "qwen3.8-flash",
      source: "agent",
    });
    expect(
      resolveAgentModelChoice("openai/gpt-5", "opencode-go", "deepseek-v4.1-flash"),
    ).toEqual({ provider: "openai", modelId: "gpt-5", source: "agent" });
  });

  test("il modello dell'agente arriva alla sessione Pi; senza model usa il globale; un nome sbagliato fallisce leggibile", async () => {
    const dataDir = mkTempDir();
    const host = makeHost({
      dataDir,
      llmProvider: "opencode-go",
      llmModel: "deepseek-v4.1-flash",
    });
    const logs: string[] = [];
    const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });

    try {
      const withModel = await host.openSession({
        userId: "u-model",
        appId: "books",
        agent: makeAgent({ model: "qwen3.8-flash" }),
        chatId: "c-modello-agente",
      });
      try {
        const raw = (withModel.session as PiProviderSession).raw;
        expect(raw.model?.provider).toBe("opencode-go");
        expect(raw.model?.id).toBe("qwen3.8-flash");
      } finally {
        withModel.release();
      }
      expect(logs).toContain(
        "[model] books/librarian: opencode-go/qwen3.8-flash (agente)",
      );

      const withoutModel = await host.openSession({
        userId: "u-model",
        appId: "books",
        agent: makeAgent(),
        chatId: "c-modello-globale",
      });
      try {
        const raw = (withoutModel.session as PiProviderSession).raw;
        expect(raw.model?.provider).toBe("opencode-go");
        expect(raw.model?.id).toBe("deepseek-v4.1-flash");
      } finally {
        withoutModel.release();
      }
      expect(logs).toContain(
        "[model] books/librarian: opencode-go/deepseek-v4.1-flash (globale)",
      );

      await expect(
        host.openSession({
          userId: "u-model",
          appId: "books",
          agent: makeAgent({ model: "modello-inesistente-209" }),
          chatId: "c-modello-sbagliato",
        }),
      ).rejects.toThrow("opencode-go/modello-inesistente-209");
    } finally {
      spy.mockRestore();
    }
  });

  test("fail-fast su modello non risolvibile include il nome del modello", async () => {
    const dataDir = mkTempDir();
    const host = makeHost({
      dataDir,
      llmProvider: "opencode-go",
      llmModel: "modello-che-non-esiste-999",
    });

    await expect(host.init()).rejects.toThrow(ModelResolutionError);
    await expect(host.init()).rejects.toThrow("opencode-go/modello-che-non-esiste-999");
  });

  test("JSONL corrotto fallisce con messaggio che indica il file esatto", async () => {
    const dataDir = mkTempDir();
    const agent = makeAgent();
    const sDir = sessionsDirFor("u1", "books", agent.id, "c-corrupt", dataDir);
    fs.mkdirSync(sDir, { recursive: true });
    const corruptFile = path.join(sDir, "corrupt-session.jsonl");
    fs.writeFileSync(corruptFile, "{non è json valido\n", "utf8");

    const host = makeHost({
      dataDir,
      llmProvider: "opencode-go",
      llmModel: "deepseek-v4.1-flash",
    });

    try {
      await host.openSession({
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
      // l'apertura fallita non lascia prenotazioni appese
      expect(host.getActiveTurnCount()).toBe(0);
    }
  });
});

describe("PiSessionHost: compaction nativa (ticket 147)", () => {
  test("la sessione del turno ha l'auto-compaction attiva (setAutoCompactionEnabled(true) chiamato dal host)", async () => {
    const dataDir = mkTempDir();
    let created: FakeAgentSession | undefined;
    const host = makeHost({
      dataDir,
      sessionFactory: async ({ allowedToolNames }) => {
        created = new FakeAgentSession({ activeToolNames: allowedToolNames });
        // Prima della chiamata del host il fake è spento: la differenza è la prova.
        expect(created.autoCompactionEnabled).toBe(false);
        return created;
      },
    });

    const acquired = await host.openSession({
      userId: "u1",
      appId: "books",
      agent: makeAgent(),
      chatId: "c-compaction",
    });

    expect(acquired.session.autoCompactionEnabled).toBe(true);
    expect(created!.autoCompactionEnabled).toBe(true);
    acquired.release();
  });

  test("runTurn sospende il timeout durante la compaction e lo riarma pieno alla fine", async () => {
    const fake = new FakeAgentSession({
      onPrompt: async ({ emit }) => {
        emit(fakeCompactionStartEvent("threshold"));
        // Tre volte il timeout: senza la sospensione il turno morirebbe qui.
        await Bun.sleep(90);
        emit(
          fakeCompactionEndEvent({
            reason: "threshold",
            tokensBefore: 120_000,
            tokensAfter: 9_000,
          }),
        );
        // Il turno prosegue normalmente dopo la compaction.
        emit(fakeTextDeltaEvent("contesto compattato, procedo"));
      },
    });

    let timeouts = 0;
    const result = await runTurn(fake, "ciao", {
      timeoutMs: 30,
      onTimeout: () => {
        timeouts += 1;
      },
    });

    expect(result.timedOut).toBe(false);
    expect(timeouts).toBe(0);
    expect(fake.abortCount).toBe(0);
    expect(result.partialText).toBe("contesto compattato, procedo");
  });

  test("dopo compaction_end il timer riparte: un turno che resta appeso scade comunque", async () => {
    const fake = new FakeAgentSession({
      onPrompt: async ({ emit }) => {
        emit(fakeCompactionStartEvent("overflow"));
        await Bun.sleep(60);
        emit(fakeCompactionEndEvent({ reason: "overflow", tokensBefore: 200_000 }));
        // Da qui in poi niente eventi: deve scattare il timer riarmato.
        await Bun.sleep(160);
      },
    });

    let timeouts = 0;
    const result = await runTurn(fake, "turno appeso dopo la compaction", {
      timeoutMs: 30,
      onTimeout: () => {
        timeouts += 1;
      },
    });

    expect(timeouts).toBe(1);
    expect(result.timedOut).toBe(true);
    expect(fake.abortCount).toBe(1);
  });

  test("compact() della sessione emette compaction_start/end e riporta i token", async () => {
    const fake = new FakeAgentSession();
    fake.setAutoCompactionEnabled(true);

    const events: string[] = [];
    fake.subscribe((ev) => {
      if (ev.type === "compaction_start" || ev.type === "compaction_end") {
        events.push(ev.type);
      }
    });

    const result = await fake.compact("riassumi le decisioni");
    expect(fake.compactHistory).toEqual([{ instructions: "riassumi le decisioni" }]);
    expect(events).toEqual(["compaction_start", "compaction_end"]);
    expect(result.tokensBefore).toBe(120_000);
    expect(result.estimatedTokensAfter).toBe(8_000);
  });
});
