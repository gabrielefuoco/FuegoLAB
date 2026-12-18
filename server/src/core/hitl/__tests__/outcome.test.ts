import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Type } from "typebox";
import type { SessionUser } from "../../auth/auth";
import {
  chatMessages,
  chatSessions,
  chatTurns,
  instanceMembers,
  instances,
  pendingActions,
} from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { defineHitlHandler } from "../handlerTypes";
import { confirmAction } from "../service";
import { proposePendingAction } from "../propose";
import {
  hitlOutcomeContextForTurn,
  hitlOutcomePrefix,
  pendingHitlOutcomes,
} from "../outcome";

/**
 * L'esito delle card HITL entra nel contesto del turno dopo (collaudo 2026-12-18).
 *
 * Senza questo ponte il modello, al turno successivo, vedeva solo il proprio messaggio
 * «in attesa di conferma utente» e concludeva «non è stato salvato»: falso, la conferma
 * era già committata in `pending_actions`. Qui si verifica che:
 * - una card confermata dopo la fine dell'ultimo turno compaia nel preambolo;
 * - una card ancora `pending` NO (è ancora da decidere);
 * - una card decisa PRIMA dell'ultimo turno chiuso non ricompaia (una volta sola);
 * - annullata e scaduta siano dette esplicitamente come «nessuna modifica».
 */

let harness: TempTestDb;
let cleanupDb: () => void;

const CHAT_ID = "chat-outcome";
const INSTANCE_ID = "inst-outcome";

function fakeUser(id: string): SessionUser {
  const now = new Date();
  return {
    id,
    name: "Alice",
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    accentColor: "green",
  } as SessionUser;
}

const RenamePayload = Type.Object({ name: Type.String({ minLength: 1 }) });

const handler = defineHitlHandler({
  payloadSchema: RenamePayload,
  commit(_tx, _plan, ctx) {
    return { name: (ctx.editedPayload as { name: string }).name, saved: true };
  },
});

const FAKE_APP = {
  id: "golden",
  agents: {},
  hitlHandlers: { "test.rename": handler },
  mountRoutes: () => {},
} as never;

beforeEach(() => {
  harness = createTempTestDb();
  cleanupDb = harness.cleanup;
  const db = harness.db;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
  ]);

  const now = new Date();
  db.insert(instances)
    .values({ id: INSTANCE_ID, appId: "golden", name: "Club", createdAt: now })
    .run();
  db.insert(instanceMembers)
    .values({ instanceId: INSTANCE_ID, userId: "user-a", role: "owner" })
    .run();
  db.insert(chatSessions)
    .values({
      id: CHAT_ID,
      userId: "user-a",
      appId: "golden",
      agentId: "writer",
      instanceId: INSTANCE_ID,
      title: "Chat",
      piSessionPath: "user-a/golden/writer/chat-outcome.jsonl",
      archived: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(chatMessages)
    .values({
      id: "msg-1",
      chatId: CHAT_ID,
      turnId: "turn-1",
      role: "user",
      authorId: "user-a",
      content: "crea la scheda",
      seq: 1,
      createdAt: now,
    })
    .run();
});

afterEach(() => {
  cleanupDb?.();
});

/** Il turno 1 si chiude a `finishedAt`: da lì in poi le decisioni sono «nuove». */
function closeTurn(turnId: string, finishedAt: Date) {
  const db = harness.db;
  const startedAt = new Date(finishedAt.getTime() - 1000);
  db.insert(chatTurns)
    .values({
      id: turnId,
      chatId: CHAT_ID,
      userId: "user-a",
      status: "completed",
      startedAt,
      finishedAt,
      lastHeartbeatAt: finishedAt,
      steerCount: 0,
    })
    .run();
}

function propose(name: string, turnId = "turn-1") {
  return proposePendingAction(
    {
      userId: "user-a",
      instanceId: INSTANCE_ID,
      proposedBy: "user-a",
      appId: "golden",
      chatId: CHAT_ID,
      turnId,
      actionType: "test.rename",
      payload: { name },
    },
    { database: harness.hitlDb },
  ).action;
}

describe("Esito HITL nel contesto del turno successivo", () => {
  test("una card confermata dopo la fine dell'ultimo turno entra nel preambolo", async () => {
    const finishedAt = new Date(Date.now() - 60_000);
    closeTurn("turn-1", finishedAt);

    const action = propose("Petto e spalle");
    // Conferma dopo la fine del turno (il caso reale: l'utente tocca la card in chat).
    const confirmed = await confirmAction(
      {
        userId: "user-a",
        actionId: action.id,
        editedPayload: { name: "Petto e spalle" },
      },
      {
        database: harness.hitlDb,
        getApp: (id) => (id === "golden" ? FAKE_APP : undefined),
      },
    );
    expect(confirmed.status).toBe("confirmed");

    const entries = pendingHitlOutcomes(harness.db as never, CHAT_ID);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actionType: "test.rename",
      status: "confirmed",
      label: "Petto e spalle",
      result: { name: "Petto e spalle", saved: true },
    });

    const prefix = hitlOutcomeContextForTurn(harness.db as never, CHAT_ID);
    expect(prefix).toContain("[sistema] Esiti delle card HITL");
    expect(prefix).toContain("CONFERMATA");
    expect(prefix).toContain("test.rename");
    expect(prefix).toContain("Petto e spalle");
    expect(prefix).toContain('"saved":true');
    expect(prefix).toContain("non dire il contrario");
  });

  test("una card ancora pending non entra nel preambolo (si decide adesso, non è un esito)", () => {
    closeTurn("turn-1", new Date(Date.now() - 60_000));
    propose("Scheda in attesa");

    expect(pendingHitlOutcomes(harness.db as never, CHAT_ID)).toHaveLength(0);
    expect(hitlOutcomeContextForTurn(harness.db as never, CHAT_ID)).toBe("");
  });

  test("una card decisa prima dell'ultimo turno chiuso non ricompare (una volta sola)", async () => {
    closeTurn("turn-1", new Date(Date.now() - 60_000));
    const action = propose("Vecchia scheda");
    await confirmAction(
      { userId: "user-a", actionId: action.id, editedPayload: { name: "Vecchia scheda" } },
      {
        database: harness.hitlDb,
        getApp: (id) => (id === "golden" ? FAKE_APP : undefined),
      },
    );

    // Il turno 2 è già passato: l'esito è stato raccontato lì.
    closeTurn("turn-2", new Date(Date.now() + 60_000));

    expect(pendingHitlOutcomes(harness.db as never, CHAT_ID)).toHaveLength(0);
    expect(hitlOutcomeContextForTurn(harness.db as never, CHAT_ID)).toBe("");
  });

  test("annullata e scaduta sono dette come «nessuna modifica»", async () => {
    closeTurn("turn-1", new Date(Date.now() - 60_000));
    const rejected = propose("Da annullare");
    const expired = propose("Da scadere");

    const now = new Date();
    harness.db
      .update(pendingActions)
      .set({ status: "rejected", resolvedAt: now, decidedBy: "user-a" })
      .where(eq(pendingActions.id, rejected.id))
      .run();
    harness.db
      .update(pendingActions)
      .set({ status: "expired", resolvedAt: now })
      .where(eq(pendingActions.id, expired.id))
      .run();

    const entries = pendingHitlOutcomes(harness.db as never, CHAT_ID);
    expect(entries.map((e) => e.status).sort()).toEqual(["expired", "rejected"]);

    const prefix = hitlOutcomePrefix(entries);
    expect(prefix).toContain("ANNULLATA dall'utente (nessuna modifica)");
    expect(prefix).toContain("SCADUTA senza risposta");
    // Nessun risultato committato per chi non ha confermato.
    expect(prefix).not.toContain('"saved"');
  });
});
