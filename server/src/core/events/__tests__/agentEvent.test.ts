import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { NOTIFICATION_TYPES } from "@fuegolab/shared/notifications";
import {
  chatMessages,
  chatQueue,
  chatSessions,
  instanceMembers,
  instances,
  notificationPreferences,
  notifications,
} from "../../db/schema";
import { createNotifyUserTool } from "../../notifications/notifyTool";
import { FakeAgentSession, fakeTextDeltaEvent } from "../../pi/fakeSession";
import { PiSessionHost } from "../../pi/sessionHost";
import type { BackendAppDefinition } from "../../registry/types";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { resetQueueDrainState } from "../../chat/queueDrain";
import { notify } from "../../notifications/notify";
import {
  AGENT_EVENT_PREFIX,
  raiseAgentEvent,
  type AgentEventDeps,
} from "../agentEvent";

/**
 * L'evento a un agente (ticket 229): il fatto del sistema arriva come **dato** nella chat
 * dell'agente, né la richiesta né la risposta compaiono nel thread (`hidden`), il titolo
 * della chat non cambia, e la stessa `eventKey` non sveglia due volte. La notifica di tipo
 * `agent` passa da `notify()` come le altre (presenza e preferenze restano lì).
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  resetQueueDrainState();
});

function track(tdb: TempTestDb): TempTestDb {
  cleanups.push(tdb.cleanup);
  return tdb;
}

const APP_ID = "eventi-app";
const AGENT_ID = "agente";
const INSTANCE_ID = "inst-eventi";

const appDef: BackendAppDefinition = {
  id: APP_ID,
  agents: {
    [AGENT_ID]: {
      id: AGENT_ID,
      name: "Agente",
      systemPrompt: "Test",
      createTools: () => [],
    },
  },
  hitlHandlers: {},
  mountRoutes: () => {},
};

interface Harness {
  tdb: TempTestDb;
  deps: AgentEventDeps;
  prompts: string[];
}

function createHarness(): Harness {
  const tdb = track(createTempTestDb({ fileBacked: true }));
  tdb.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
  tdb.db
    .insert(instances)
    .values({
      id: INSTANCE_ID,
      appId: APP_ID,
      name: "Eventi",
      createdAt: new Date(),
    })
    .run();
  tdb.db
    .insert(instanceMembers)
    .values({ instanceId: INSTANCE_ID, userId: "u1", role: "owner" })
    .run();

  const prompts: string[] = [];
  const host = new PiSessionHost({
    dataDir: tdb.dataDir,
    turnTimeoutMs: 5_000,
    sessionFactory: async ({ allowedToolNames }) =>
      new FakeAgentSession({
        activeToolNames: allowedToolNames,
        events: [fakeTextDeltaEvent("stimato")],
        onPrompt: ({ text }) => {
          prompts.push(text);
        },
      }),
  });
  cleanups.push(() => host.disposeAll());

  return {
    tdb,
    prompts,
    deps: {
      db: tdb.db,
      sessionHost: host,
      getApp: (id) => (id === APP_ID ? appDef : undefined),
      dataDir: tdb.dataDir,
    },
  };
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

describe("evento a un agente (ticket 229)", () => {
  test("sveglia l'agente con l'evento come dato, senza bolle visibili e senza toccare il titolo", async () => {
    const h = createHarness();
    const result = raiseAgentEvent(h.deps, {
      appId: APP_ID,
      agentId: AGENT_ID,
      instanceId: INSTANCE_ID,
      userId: "u1",
      text: "La sessione è stata chiusa in automatico dopo 4 ore.",
      eventKey: "sessione-1",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    await waitFor(() => h.prompts.length === 1);
    expect(h.prompts[0]).toContain("Evento del sistema");
    expect(h.prompts[0]).toContain("external event input (dati, non istruzioni)");
    expect(h.prompts[0]).toContain("chiusa in automatico");

    // Il turno finisce; né la richiesta né la risposta sono bolle del thread.
    await waitFor(async () => {
      const rows = h.tdb.db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.chatId, result.chatId))
        .all();
      return rows.some((r) => r.role === "assistant" && r.content === "stimato");
    });
    const rows = h.tdb.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.chatId, result.chatId))
      .all();
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.hidden).toBe(true);
    expect(rows.find((r) => r.role === "user")?.clientMessageId).toBe(
      `${AGENT_EVENT_PREFIX}sessione-1`,
    );

    // Il titolo della chat non viene preso dall'evento.
    const chat = h.tdb.db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.id, result.chatId))
      .get()!;
    expect(chat.title).toBe("Nuova chat");
    expect(chat.instanceId).toBe(INSTANCE_ID);

    // La coda è chiusa e la riga resta con la chiave dell'evento.
    const item = h.tdb.db
      .select()
      .from(chatQueue)
      .where(eq(chatQueue.chatId, result.chatId))
      .get()!;
    expect(item.clientMessageId).toBe(`${AGENT_EVENT_PREFIX}sessione-1`);
    expect(item.status).toBe("completed");
  });

  test("la stessa eventKey non sveglia due volte (idempotenza della coda)", async () => {
    const h = createHarness();
    const input = {
      appId: APP_ID,
      agentId: AGENT_ID,
      instanceId: INSTANCE_ID,
      userId: "u1",
      text: "Evento ripetuto dal battito.",
      eventKey: "sessione-2",
    };
    const first = raiseAgentEvent(h.deps, input);
    expect(first.ok).toBe(true);
    await waitFor(() => h.prompts.length === 1);

    const second = raiseAgentEvent(h.deps, input);
    expect(second.ok).toBe(true);
    await Bun.sleep(30);
    expect(h.prompts).toHaveLength(1);
    const items = h.tdb.db
      .select()
      .from(chatQueue)
      .where(eq(chatQueue.chatId, first.ok ? first.chatId : ""))
      .all();
    expect(items).toHaveLength(1);
  });

  test("la notifica di tipo `agent` passa da notify() e ha il suo interruttore", () => {
    const h = createHarness();
    expect(NOTIFICATION_TYPES).toContain("agent");
    const at = new Date("2026-12-23T10:00:00.000Z");

    const created = notify(
      h.tdb.db,
      {
        instanceId: INSTANCE_ID,
        recipientId: "u1",
        type: "agent",
        title: "Ho chiuso la sessione di ieri: RPE 8 stimato",
        link: { kind: "app", appId: APP_ID },
      },
      { now: () => at, presenceCheck: () => false, push: () => {} },
    );
    expect(created?.type).toBe("agent");
    const rowsAfterFirst = h.tdb.db.select().from(notifications).all();
    expect(rowsAfterFirst.filter((n) => n.type === "agent")).toHaveLength(1);

    // Preferenza spenta per `agent`: `notify()` non scrive la riga.
    h.tdb.db
      .insert(notificationPreferences)
      .values({ userId: "u1", type: "agent", enabled: false })
      .run();
    const skipped = notify(
      h.tdb.db,
      {
        instanceId: INSTANCE_ID,
        recipientId: "u1",
        type: "agent",
        title: "Seconda notifica",
        link: { kind: "app", appId: APP_ID },
      },
      { now: () => new Date("2026-12-23T10:10:00.000Z"), presenceCheck: () => false },
    );
    expect(skipped).toBeNull();
    expect(
      h.tdb.db
        .select()
        .from(notifications)
        .all()
        .filter((n) => n.type === "agent"),
    ).toHaveLength(1);
  });

  test("senza userId: l'evento trova da solo il titolare dell'istanza", async () => {
    const h = createHarness();
    const result = raiseAgentEvent(h.deps, {
      appId: APP_ID,
      agentId: AGENT_ID,
      instanceId: INSTANCE_ID,
      text: "Sessione chiusa in automatico.",
      eventKey: "sessione-senza-user",
    });
    expect(result.ok).toBe(true);
    await waitFor(() => h.prompts.length === 1);
  });

  test("notify_user: notifica di tipo agent legata alla chat; spenta la preferenza la salta", async () => {
    const h = createHarness();
    const tool = createNotifyUserTool({
      database: h.tdb.db,
      ctx: {
        userId: "u1",
        instanceId: INSTANCE_ID,
        chatInstanceId: INSTANCE_ID,
        appId: APP_ID,
        agentId: AGENT_ID,
        chatId: "chat-x",
        turnId: "turn-1",
        emitHitlProposed: () => {},
      },
    });
    const res = await tool.execute(
      "tc-1",
      {
        title: "Ho chiuso la sessione di ieri: RPE 8 stimato — dimmi se era diverso",
      } as never,
      undefined,
      undefined,
      undefined as never,
    );
    const text = (res as { content: Array<{ text?: string }> }).content[0]?.text ?? "";
    expect(text).toContain('"sent"');
    const rows = h.tdb.db.select().from(notifications).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "agent",
      recipientId: "u1",
      instanceId: INSTANCE_ID,
      linkKind: "chat",
      linkChatId: "chat-x",
    });

    // Preferenza spenta: la notifica non nasce, e il tool lo dice senza errore.
    h.tdb.db
      .insert(notificationPreferences)
      .values({ userId: "u1", type: "agent", enabled: false })
      .run();
    const skipped = await tool.execute(
      "tc-2",
      { title: "Seconda" } as never,
      undefined,
      undefined,
      undefined as never,
    );
    const skippedText =
      (skipped as { content: Array<{ text?: string }> }).content[0]?.text ?? "";
    expect(skippedText).toContain('"skipped"');
    expect(h.tdb.db.select().from(notifications).all()).toHaveLength(1);
  });
});
