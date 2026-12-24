import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chatSessions, instances, pendingActions } from "../../db/schema";
import { createTempTestDb, type TempTestDb } from "../../testing/db";
import { listPendingActionsByType } from "../propose";

/**
 * Helper di lettura per i post aperti (film-v2/06): `proponi_voti` deve vedere le card
 * `film.voti` ancora `pending` di **tutte** le chat della stessa istanza (di qualunque
 * membro) e, per le chat storiche senza istanza, solo le proprie. Le risolte e gli altri
 * tipi non entrano.
 */

let db: TempTestDb["db"];
let cleanupDb: () => void;

beforeEach(() => {
  const harness = createTempTestDb();
  db = harness.db;
  cleanupDb = harness.cleanup;
  harness.seedUsers([
    { id: "user-a", name: "Alice", email: "alice@example.com" },
    { id: "user-b", name: "Bob", email: "bob@example.com" },
  ]);
  const now = new Date();
  db.insert(instances)
    .values([
      { id: "inst-1", appId: "film", name: "Cinema 1", createdAt: now },
      { id: "inst-2", appId: "film", name: "Cinema 2", createdAt: now },
    ])
    .run();
  db.insert(chatSessions)
    .values([
      { id: "chat-a1", userId: "user-a", appId: "film", agentId: "yaca", instanceId: "inst-1", piSessionPath: "/tmp/a1.jsonl", createdAt: now, updatedAt: now },
      { id: "chat-b1", userId: "user-b", appId: "film", agentId: "yaca", instanceId: "inst-1", piSessionPath: "/tmp/b1.jsonl", createdAt: now, updatedAt: now },
      { id: "chat-a2", userId: "user-a", appId: "film", agentId: "yaca", instanceId: "inst-2", piSessionPath: "/tmp/a2.jsonl", createdAt: now, updatedAt: now },
      { id: "chat-legacy-a", userId: "user-a", appId: "film", agentId: "yaca", instanceId: null, piSessionPath: "/tmp/la.jsonl", createdAt: now, updatedAt: now },
      { id: "chat-legacy-b", userId: "user-b", appId: "film", agentId: "yaca", instanceId: null, piSessionPath: "/tmp/lb.jsonl", createdAt: now, updatedAt: now },
    ])
    .run();

  const row = (id: string, chatId: string, userId: string, instanceId: string | null, actionType: string, status: "pending" | "confirmed", turnId = "t1") => ({
    id,
    userId,
    instanceId,
    appId: "film",
    chatId,
    turnId,
    actionType,
    payloadJson: JSON.stringify({ items: [] }),
    status,
    createdAt: now,
    ...(status === "confirmed" ? { resolvedAt: now } : {}),
  });

  db.insert(pendingActions)
    .values([
      row("act-a1", "chat-a1", "user-a", "inst-1", "film.voti", "pending"),
      // Stessa istanza, altro membro e altra chat: va vista (le proposte sono dell'istanza).
      row("act-b1", "chat-b1", "user-b", "inst-1", "film.voti", "pending"),
      row("act-a2", "chat-a2", "user-a", "inst-2", "film.voti", "pending"),
      row("act-confirmed", "chat-a1", "user-a", "inst-1", "film.voti", "confirmed", "t2"),
      row("act-altro-tipo", "chat-a1", "user-a", "inst-1", "film.proposta", "pending", "t3"),
      row("act-legacy-a", "chat-legacy-a", "user-a", null, "film.voti", "pending"),
      row("act-legacy-b", "chat-legacy-b", "user-b", null, "film.voti", "pending"),
    ])
    .run();
});

afterEach(() => cleanupDb?.());

describe("listPendingActionsByType", () => {
  test("per un'istanza legge le pending del tipo in tutte le sue chat e membri", () => {
    const rows = listPendingActionsByType(
      {
        appId: "film",
        actionType: "film.voti",
        userId: "user-a",
        instanceId: "inst-1",
      },
      { database: db as never },
    );
    expect(rows.map((r) => r.id).sort()).toEqual(["act-a1", "act-b1"]);
  });

  test("per una chat storica senza istanza legge solo le proprie pending", () => {
    const rows = listPendingActionsByType(
      {
        appId: "film",
        actionType: "film.voti",
        userId: "user-a",
        instanceId: null,
      },
      { database: db as never },
    );
    expect(rows.map((r) => r.id)).toEqual(["act-legacy-a"]);
  });

  test("resta confinata all'istanza indicata", () => {
    const rows = listPendingActionsByType(
      {
        appId: "film",
        actionType: "film.voti",
        userId: "user-a",
        instanceId: "inst-2",
      },
      { database: db as never },
    );
    expect(rows.map((r) => r.id)).toEqual(["act-a2"]);
  });
});
