import { describe, expect, test } from "bun:test";
import { chatSessions, chatTurns } from "../../db/schema";
import { createTempTestDb } from "../../testing/db";
import type { TempTestDb } from "../../testing/db";
import { needsResumeNote, RESUME_AFTER_RESTART_NOTE } from "../turns";

/**
 * La nota di ripresa (voce 2 del ticket 159): dopo un `PROCESS_RESTART` il turno nuovo deve
 * dire all'agente che il workspace è intatto e i processi no. Senza, l'agente annuncia una
 * perdita che non c'è — o crede vivi processi che il riavvio ha ucciso.
 */
function seed(db: TempTestDb): void {
  db.db
    .insert(chatSessions)
    .values({
      id: "c-1",
      userId: "u1",
      appId: "books",
      agentId: "librarian",
      title: "Una chat",
      piSessionPath: "u1/test/c-1",
      archived: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
}

function turn(
  db: TempTestDb,
  id: string,
  startedAt: Date,
  errorCode: string | null,
  status: "completed" | "failed" = "failed",
): void {
  db.db
    .insert(chatTurns)
    .values({
      id,
      chatId: "c-1",
      userId: "u1",
      status,
      startedAt,
      lastHeartbeatAt: startedAt,
      finishedAt: startedAt,
      steerCount: 0,
      errorCode,
    })
    .run();
}

describe("nota di ripresa dopo il riavvio", () => {
  const base = new Date("2026-12-14T10:00:00Z").getTime();

  test("il turno dopo un PROCESS_RESTART porta la nota", () => {
    const db = createTempTestDb();
    db.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seed(db);
    turn(db, "t-1", new Date(base), "PROCESS_RESTART");
    turn(db, "t-2", new Date(base + 60_000), null, "completed"); // quello in corso non conta
    expect(needsResumeNote(db.db, "c-1", "t-2")).toBe(true);
  });

  test("dopo un turno riuscito la nota non serve più", () => {
    const db = createTempTestDb();
    db.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seed(db);
    turn(db, "t-1", new Date(base), "PROCESS_RESTART");
    turn(db, "t-2", new Date(base + 60_000), null, "completed");
    turn(db, "t-3", new Date(base + 120_000), null, "completed");
    // Il precedente di t-4 è t-2? No: è t-3, riuscito. Serve un turno in più per il test.
    expect(needsResumeNote(db.db, "c-1", "t-4")).toBe(false);
  });

  test("una chat senza storia non porta la nota", () => {
    const db = createTempTestDb();
    db.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seed(db);
    expect(needsResumeNote(db.db, "c-1", "t-1")).toBe(false);
  });

  test("un errore diverso dal riavvio non la porta", () => {
    const db = createTempTestDb();
    db.seedUsers([{ id: "u1", name: "Alice", email: "alice@example.com" }]);
    seed(db);
    turn(db, "t-1", new Date(base), "PROVIDER_ERROR");
    expect(needsResumeNote(db.db, "c-1", "t-2")).toBe(false);
  });

  test("la nota dice cosa è rimasto e cosa no", () => {
    expect(RESUME_AFTER_RESTART_NOTE).toContain("workspace");
    expect(RESUME_AFTER_RESTART_NOTE).toContain("file");
    expect(RESUME_AFTER_RESTART_NOTE).toContain("processi");
  });
});
