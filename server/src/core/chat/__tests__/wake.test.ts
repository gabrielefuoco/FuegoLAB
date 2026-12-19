/**
 * Risveglio esclavo/HITL: niente bolla utente, niente titolo dal wake, messaggio custom Pi e
 * correzione della race sul `draining` della coda.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { chatMessages, chatQueue, chatSessions } from "../../db/schema";
import { FakeAgentSession, fakeTextDeltaEvent } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { QueueDrainDeps } from "../queueDrain";
import { afterTurnDrain, drainChatQueue, resetQueueDrainState } from "../queueDrain";
import { enqueueChatMessage } from "../queue";
import { finishDurableTurn, startDurableTurn } from "../turns";
import type { BackendAppDefinition } from "../../registry/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  resetQueueDrainState();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const APP_ID = "wake";
const AGENT_ID = "worker";

const appDef: BackendAppDefinition = {
  id: APP_ID,
  agents: {
    [AGENT_ID]: {
      id: AGENT_ID,
      name: "Worker",
      systemPrompt: "Test",
      createTools: () => [],
    },
  },
  hitlHandlers: {},
  mountRoutes: () => {},
};

function seedChat(tdb: TempTestDb, chatId = "c-1", title = "Nuova chat"): void {
  const now = new Date();
  tdb.db
    .insert(chatSessions)
    .values({
      id: chatId,
      userId: "u1",
      appId: APP_ID,
      agentId: AGENT_ID,
      title,
      piSessionPath: `u1/${APP_ID}/${AGENT_ID}/${chatId}`,
      archived: false,
      lastSeq: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error("waitFor: condizione non raggiunta entro il timeout");
}

interface WakeHarness {
  tdb: TempTestDb;
  host: PiSessionHost;
  deps: QueueDrainDeps;
  sessions: FakeAgentSession[];
  prompts: string[];
}

function createWakeHarness(options: { title?: string } = {}): WakeHarness {
  const tdb = track(createTempTestDb({ fileBacked: true }));
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
  seedChat(tdb, "c-1", options.title ?? "Nuova chat");

  const sessions: FakeAgentSession[] = [];
  const prompts: string[] = [];
  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory: async ({ allowedToolNames }) => {
      const session = new FakeAgentSession({
        activeToolNames: allowedToolNames,
        events: [fakeTextDeltaEvent("fatto")],
        onPrompt: ({ text }) => {
          prompts.push(text);
        },
      });
      sessions.push(session);
      return session;
    },
  });
  cleanups.push(() => host.disposeAll());

  const deps: QueueDrainDeps = {
    db: tdb.db,
    sessionHost: host,
    getApp: (id) => (id === APP_ID ? appDef : undefined),
    dataDir: tdb.dataDir,
  };

  return { tdb, host, deps, sessions, prompts };
}

describe("risveglio: hidden, niente titolo, messaggio custom Pi", () => {
  test("wake slave: hidden in chat_messages, titolo intatto, parte come custom message (non prompt utente)", async () => {
    const h = createWakeHarness();
    const wakeText =
      '[sistema] Evento di sistema (risveglio slave, non un messaggio della persona).\n' +
      '[slave] Il tuo slave "ricerca" (run run-1) ha finito: succeeded.';

    enqueueChatMessage(h.tdb.db, {
      chatId: "c-1",
      userId: "u1",
      text: wakeText,
      clientMessageId: "slave:run-1:done:msg-1",
    });

    const result = await drainChatQueue(h.deps, "c-1");
    expect(result.started).toBe(1);
    expect(result.hold).toBe("empty");

    // Nessuna bolla utente visibile: il messaggio in chat_messages è hidden.
    const userRows = h.tdb.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.chatId, "c-1"))
      .all()
      .filter((m) => m.role === "user");
    expect(userRows).toHaveLength(1);
    expect(userRows[0]?.hidden).toBe(true);
    expect(userRows[0]?.clientMessageId).toBe("slave:run-1:done:msg-1");

    // Il titolo non viene preso dal testo del risveglio.
    const chat = h.tdb.db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, "c-1"))
      .get()!;
    expect(chat.title).toBe("Nuova chat");

    // In Pi il turno nasce come custom message (`role:"custom"`, display false), non prompt.
    expect(h.sessions).toHaveLength(1);
    const session = h.sessions[0]!;
    expect(session.promptHistory).toHaveLength(0);
    expect(session.customMessages).toHaveLength(1);
    expect(session.customMessages[0]).toMatchObject({
      customType: "fuegolab.wake",
      content: wakeText,
      display: false,
      triggerTurn: true,
    });
    expect(h.prompts).toEqual([wakeText]);

    const turn = h.tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, "c-1")).get()!;
    expect(turn.status).toBe("completed");
  });

  test("wake HITL: hidden e senza titolo, anch'esso come custom message", async () => {
    const h = createWakeHarness();
    const wakeText = "[sistema] Risveglio attesa HITL: l'utente ha deciso la proposta che stavi aspettando.";

    enqueueChatMessage(h.tdb.db, {
      chatId: "c-1",
      userId: "u1",
      text: wakeText,
      clientMessageId: "hitl:wait-1",
    });

    await drainChatQueue(h.deps, "c-1");

    const userRow = h.tdb.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.chatId, "c-1"))
      .all()
      .find((m) => m.role === "user")!;
    expect(userRow.hidden).toBe(true);

    const chat = h.tdb.db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, "c-1"))
      .get()!;
    expect(chat.title).toBe("Nuova chat");

    const session = h.sessions[0]!;
    expect(session.promptHistory).toHaveLength(0);
    expect(session.customMessages).toHaveLength(1);
    expect(session.customMessages[0]!.customType).toBe("fuegolab.wake");
  });

  test("messaggio normale: resta un prompt utente visibile e dà il titolo alla chat", async () => {
    const h = createWakeHarness();
    enqueueChatMessage(h.tdb.db, {
      chatId: "c-1",
      userId: "u1",
      text: "Ciao, che si mangia?",
    });

    await drainChatQueue(h.deps, "c-1");

    const userRow = h.tdb.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.chatId, "c-1"))
      .all()
      .find((m) => m.role === "user")!;
    expect(userRow.hidden).toBe(false);

    const chat = h.tdb.db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, "c-1"))
      .get()!;
    expect(chat.title).not.toBe("Nuova chat");

    const session = h.sessions[0]!;
    expect(session.promptHistory).toHaveLength(1);
    expect(session.customMessages).toHaveLength(0);
  });

  test("chat occupata: il wake resta queued e parte a fine turno (hidden, custom, senza titolo)", async () => {
    const h = createWakeHarness();
    expect(
      startDurableTurn(h.tdb.db, {
        turnId: "turn-live",
        chatId: "c-1",
        userId: "u1",
        messageId: "m-live",
        content: "lavoro in corso",
      }).ok,
    ).toBe(true);

    enqueueChatMessage(h.tdb.db, {
      chatId: "c-1",
      userId: "u1",
      text: "[sistema] Evento di sistema (risveglio slave).\n[slave] Il tuo slave \"bg\" ha finito: succeeded.",
      clientMessageId: "slave:run-bg:done:msg-bg",
    });

    const busy = await drainChatQueue(h.deps, "c-1");
    expect(busy.hold).toBe("chat-busy");
    expect(h.sessions).toHaveLength(0);

    finishDurableTurn(h.tdb.db, { turnId: "turn-live", status: "completed" });
    afterTurnDrain(h.deps, "c-1");
    await waitFor(() => h.sessions.length === 1);
    await waitFor(() =>
      h.tdb.db
        .select()
        .from(chatQueue)
        .where(eq(chatQueue.chatId, "c-1"))
        .all()
        .every((item) => item.status === "completed"),
    );

    const session = h.sessions[0]!;
    expect(session.customMessages).toHaveLength(1);
    expect(session.promptHistory).toHaveLength(0);
    const chat = h.tdb.db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, "c-1"))
      .get()!;
    // La chat aveva già il messaggio umano "lavoro in corso" (titolo aggiornato da lì);
    // il wake non lo sovrascrive.
    expect(chat.title).not.toContain("[slave]");
  });

  test("race sul draining: drain in corso che sta per uscire + wake accodato → il wake parte appena possibile", async () => {
    const tdb = track(createTempTestDb({ fileBacked: true }));
    tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seedChat(tdb, "c-1");

    let calls = 0;
    const deps: QueueDrainDeps = {
      db: tdb.db,
      sessionHost: {
        getActiveTurnCount: () => 0,
        maxConcurrentTurns: 4,
      } as unknown as PiSessionHost,
      getApp: (id) => (id === APP_ID ? appDef : undefined),
      dataDir: tdb.dataDir,
      runTurn: async (turnDeps, input) => {
        calls += 1;
        finishDurableTurn(turnDeps.db, {
          turnId: input.turnId,
          status: "completed",
          assistantMessageId: null,
        });
      },
    };

    // A parte sulla coda vuota: si sospende sul primo `await drainOnce`, prima di uscire e
    // liberare `draining`.
    const a = drainChatQueue(deps, "c-1");
    // Wake accodato mentre A è ancora "in corso"; la chiamata B viene scartata con draining.
    enqueueChatMessage(tdb.db, {
      chatId: "c-1",
      userId: "u1",
      text: "[sistema] Evento di sistema (risveglio slave).\n[slave] Il tuo slave \"bg\" ha finito: succeeded.",
      clientMessageId: "slave:run-bg:done:msg-bg",
    });
    const b = await drainChatQueue(deps, "c-1");
    expect(b.hold).toBe("draining");

    // Il drain A non deve uscire lasciando l'elemento orfano: ricontrolla e lo fa partire.
    const resA = await a;
    expect(resA.started).toBe(1);
    expect(calls).toBe(1);

    const item = tdb.db.select().from(chatQueue).where(eq(chatQueue.chatId, "c-1")).get()!;
    expect(item.status).toBe("completed");
    expect(item.clientMessageId).toBe("slave:run-bg:done:msg-bg");
  });
});
