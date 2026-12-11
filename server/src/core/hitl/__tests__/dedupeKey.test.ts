/**
 * `dedupe_key` generica su `pending_actions` (ticket 128).
 *
 * - il dominio dichiara l'identità (`HitlHandler.computeDedupeKey` + `dedupeKeys.ts` dei plugin);
 * - `proposePendingAction` la salva e confronta **sull'indice** `uq_pending_active_dedupe`
 *   (O(log n)), senza scandire i candidati né parsare i payload altrui;
 * - `null` = nessuna deduplica.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { createBooksHitlHandlers } from "@plugins/books/server/hitlHandlers";
import {
  bookDeleteDedupeKey,
  bookUpsertDedupeKey,
} from "@plugins/books/server/dedupeKeys";
import { createFitnessHitlHandlers } from "@plugins/fitness/server/hitlHandlers";
import {
  dietDailyLogDedupeKey,
  dietRecipeDedupeKey,
  gymExerciseTuningDedupeKey,
  gymTemplateDedupeKey,
} from "@plugins/fitness/server/dedupeKeys";
import * as coreSchema from "../../db/schema";
import {
  buildDedupeKey,
  normalizeDedupeKey,
  normalizeDedupePart,
} from "../dedupeKey";
import { proposePendingAction, type HitlDatabase } from "../propose";

const migrationsFolder = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "drizzle",
);

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

interface TestEnv {
  sqlite: Database;
  db: HitlDatabase;
}

function createTestEnv(): TestEnv {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-dedupe-key-"));
  const sqlite = new Database(path.join(tempDir, "dedupe.db"), { create: true });
  sqlite.exec("PRAGMA foreign_keys = ON;");

  cleanups.push(() => {
    try {
      sqlite.close(true);
    } catch {
      // handle già chiuso
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // handle WAL ancora aperto su Windows
    }
  });

  const db = drizzle(sqlite, { schema: coreSchema }) as unknown as HitlDatabase;
  migrate(db, { migrationsFolder });

  const now = new Date();
  db.insert(coreSchema.user)
    .values([
      {
        id: "user-a",
        name: "Alice",
        email: "alice@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-b",
        name: "Bob",
        email: "bob@example.com",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  db.insert(coreSchema.chatSessions)
    .values([
      {
        id: "chat-a",
        userId: "user-a",
        appId: "books",
        agentId: "librarian",
        title: "Chat A",
        piSessionPath: "sessions/a.jsonl",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "chat-b",
        userId: "user-b",
        appId: "books",
        agentId: "librarian",
        title: "Chat B",
        piSessionPath: "sessions/b.jsonl",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  return { sqlite, db };
}

function propose(
  env: TestEnv,
  input: {
    chatId?: string;
    turnId?: string;
    userId?: string;
    actionType?: string;
    payload?: unknown;
    dedupeKey?: string | null;
  },
) {
  return proposePendingAction(
    {
      userId: input.userId ?? "user-a",
      appId: "books",
      chatId: input.chatId ?? "chat-a",
      turnId: input.turnId ?? "turn-1",
      actionType: input.actionType ?? "book.upsert",
      payload: input.payload ?? { title: "Il deserto dei Tartari" },
      dedupeKey: input.dedupeKey ?? null,
    },
    { database: env.db },
  );
}

/** Righe pending storiche: 10k sulla stessa chat, `turn_id` e chiave distinti. */
function seedManyPending(env: TestEnv, count: number): void {
  const insert = env.sqlite.prepare(
    `INSERT INTO pending_actions
       (id, user_id, app_id, chat_id, turn_id, action_type, payload_json, status, created_at, dedupe_key)
     VALUES (?, 'user-a', 'books', 'chat-a', ?, 'book.upsert', '{}', 'pending', ?, ?)`,
  );
  env.sqlite.exec("BEGIN");
  for (let index = 0; index < count; index += 1) {
    insert.run(
      `seed-${index}`,
      `turn-seed-${index}`,
      index,
      `book-id:seed-${index}`,
    );
  }
  env.sqlite.exec("COMMIT");
}

function queryPlan(sqlite: Database, sql: string, params: unknown[]) {
  return (
    sqlite.query(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as Array<{
      detail: string;
    }>
  ).map((row) => row.detail);
}

describe("dedupeKey (helper puri)", () => {
  test("normalizza parti (minuscole, diacritici, spazi) e compone solo se complete", () => {
    expect(normalizeDedupePart("  Caffè   Espresso ")).toBe("caffe espresso");
    expect(normalizeDedupePart("")).toBeNull();
    expect(normalizeDedupePart(null)).toBeNull();

    expect(buildDedupeKey(["book", "Il Deserto", "Dino Buzzati"])).toBe(
      "book:il deserto:dino buzzati",
    );
    // Una parte mancante rende la chiave `null`: meglio nessuna deduplica che una chiave ambigua.
    expect(buildDedupeKey(["book", "Il Deserto", null])).toBeNull();

    expect(normalizeDedupeKey("  book-id:abc  ")).toBe("book-id:abc");
    expect(normalizeDedupeKey("   ")).toBeNull();
  });
});

describe("chiavi di dominio dei plugin", () => {
  test("libri: bookId > externalId > titolo+autori normalizzati (con lo stato)", () => {
    expect(
      bookUpsertDedupeKey({
        bookId: "b-1",
        status: "read",
        metadata: { externalId: "gb-1", title: "X", authors: ["A"] },
      }),
    ).toBe("book-id:b-1:read");

    expect(
      bookUpsertDedupeKey({
        status: "to_read",
        metadata: {
          externalId: "Google-42",
          title: "X",
          authors: ["A"],
        },
      }),
    ).toBe("book-ext:google-42:to_read");

    const senzaExternalId = bookUpsertDedupeKey({
      status: "to_read",
      metadata: { title: "Il Deserto  dei Tartari", authors: ["Dino Buzzati"] },
    });
    expect(senzaExternalId).toBe(
      "book:il deserto dei tartari:dino buzzati:to_read",
    );
    // Stesso titolo con spazi diversi -> stessa chiave; autori in ordine diverso -> stessa chiave.
    expect(
      bookUpsertDedupeKey({
        status: "to_read",
        metadata: {
          title: "il deserto dei  tartari",
          authors: ["Dino Buzzati"],
        },
      }),
    ).toBe(senzaExternalId);
    // Stato diverso -> intento diverso -> chiave diversa (due card legittime).
    expect(
      bookUpsertDedupeKey({
        status: "read",
        metadata: {
          title: "Il deserto dei Tartari",
          authors: ["Dino Buzzati"],
        },
      }),
    ).not.toBe(senzaExternalId);
    expect(
      bookUpsertDedupeKey({
        status: "read",
        metadata: { title: "Due Autori", authors: ["Zeta", "Alfa"] },
      }),
    ).toBe(
      bookUpsertDedupeKey({
        status: "read",
        metadata: { title: "Due Autori", authors: ["Alfa", "Zeta"] },
      }),
    );

    // Autori assenti: identità troppo debole -> nessuna deduplica.
    expect(
      bookUpsertDedupeKey({
        status: "read",
        metadata: { title: "Senza autore", authors: [] },
      }),
    ).toBeNull();

    expect(bookDeleteDedupeKey({ bookId: "b-9" })).toBe("book-delete:b-9");
  });

  test("dieta e palestra: data+slot+pasto, ricetta, template, variante", () => {
    expect(
      dietDailyLogDedupeKey({
        kind: "meal",
        date: "2026-12-11",
        mealSlot: "lunch",
        description: "Pasta al pomodoro",
      }),
    ).toBe("diet-meal:2026-12-11:lunch:pasta al pomodoro");
    // Stesso slot ma pasto diverso -> due proposte legittime.
    expect(
      dietDailyLogDedupeKey({
        kind: "meal",
        date: "2026-12-11",
        mealSlot: "lunch",
        description: "Pasta al pomodoro",
      }),
    ).not.toBe(
      dietDailyLogDedupeKey({
        kind: "meal",
        date: "2026-12-11",
        mealSlot: "lunch",
        description: "Insalata e tonno",
      }),
    );
    expect(
      dietDailyLogDedupeKey({
        kind: "checkin",
        date: "2026-12-11",
      }),
    ).toBe("diet-checkin:2026-12-11");

    expect(
      dietRecipeDedupeKey({
        name: "Pasta al pomodoro",
        mealSlot: "lunch",
      }),
    ).toBe("recipe:pasta al pomodoro:lunch");
    expect(
      dietRecipeDedupeKey({
        recipeId: "r-1",
        name: "Pasta al pomodoro",
        mealSlot: "lunch",
      }),
    ).toBe("recipe-id:r-1");

    expect(
      gymTemplateDedupeKey({
        name: "Full Body A",
        scheduleWorkout: { scheduledFor: "2026-12-12" },
      }),
    ).toBe("template:full body a:2026-12-12");
    expect(
      gymTemplateDedupeKey({ templateId: "t-1", name: "Full Body A" }),
    ).toBe("template-id:t-1:unscheduled");

    expect(gymExerciseTuningDedupeKey({ variantId: "v-7", repMin: 8 })).toBe(
      "tuning:v-7:8/x/x/x/x",
    );
    expect(gymExerciseTuningDedupeKey({ variantId: "v-7", repMin: 8 })).toBe(
      gymExerciseTuningDedupeKey({ variantId: "v-7", repMin: 8 }),
    );
    expect(
      gymExerciseTuningDedupeKey({ variantId: "v-7", repMin: 8 }),
    ).not.toBe(gymExerciseTuningDedupeKey({ variantId: "v-7", repMin: 6 }));
  });

  test("gli handler dichiarano le chiavi; i patch restano senza (chiave non ambigua)", () => {
    const books = createBooksHitlHandlers();
    expect(books["book.upsert"]!.computeDedupeKey).toBe(bookUpsertDedupeKey);
    expect(books["book.delete"]!.computeDedupeKey).toBe(bookDeleteDedupeKey);

    const fitness = createFitnessHitlHandlers();
    expect(fitness["diet.daily_log"]!.computeDedupeKey).toBe(
      dietDailyLogDedupeKey,
    );
    expect(fitness["diet.recipe"]!.computeDedupeKey).toBe(dietRecipeDedupeKey);
    expect(fitness["gym.template"]!.computeDedupeKey).toBe(
      gymTemplateDedupeKey,
    );
    expect(fitness["gym.exercise_tuning"]!.computeDedupeKey).toBe(
      gymExerciseTuningDedupeKey,
    );

    // `null` esplicito: il patch non ha un'identità stabile, una seconda proposta è una
    // correzione da mostrare (vedi `dedupeKeys.ts` del plugin fitness).
    expect(fitness["diet.plan_patch"]!.computeDedupeKey).toBeUndefined();
    expect(fitness["fitness.profile_upsert"]!.computeDedupeKey).toBeUndefined();
  });
});

describe("proposePendingAction + indice unico parziale", () => {
  test("doppia proposta con la stessa chiave -> una riga sola", () => {
    const env = createTestEnv();

    const first = propose(env, { dedupeKey: "book-id:book-42" });
    expect(first.deduplicated).toBe(false);

    const second = propose(env, { dedupeKey: "book-id:book-42" });
    expect(second.deduplicated).toBe(true);
    expect(second.action.id).toBe(first.action.id);

    const rows = env.db.select().from(coreSchema.pendingActions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dedupeKey).toBe("book-id:book-42");
  });

  test("payload diverso -> chiave diversa -> due righe (nessun parse dei payload)", () => {
    const env = createTestEnv();

    const a = propose(env, {
      dedupeKey: bookUpsertDedupeKey({
        status: "read",
        metadata: { title: "Uno", authors: ["Autore"] },
      }),
      payload: { title: "Uno" },
    });
    const b = propose(env, {
      dedupeKey: bookUpsertDedupeKey({
        status: "read",
        metadata: { title: "Due", authors: ["Autore"] },
      }),
      payload: { title: "Due" },
    });

    expect(a.deduplicated).toBe(false);
    expect(b.deduplicated).toBe(false);
    expect(a.action.id).not.toBe(b.action.id);
    expect(env.db.select().from(coreSchema.pendingActions).all()).toHaveLength(
      2,
    );
  });

  test("stessa chiave e payload diverso nello stesso turno -> una riga (entità identica)", () => {
    const env = createTestEnv();

    const first = propose(env, {
      dedupeKey: "book-id:book-42",
      payload: { title: "Titolo", rating: 7 },
    });
    const second = propose(env, {
      dedupeKey: "book-id:book-42",
      payload: { title: "Titolo", rating: 9 },
    });

    expect(second.deduplicated).toBe(true);
    expect(second.action.id).toBe(first.action.id);
    // La riga deduplicata conserva il payload originale (nessuna riscrittura silenziosa).
    expect(second.action.payload).toEqual({ title: "Titolo", rating: 7 });
  });

  test("chiave null (o vuota) -> nessuna deduplica", () => {
    const env = createTestEnv();

    expect(propose(env, { dedupeKey: null }).deduplicated).toBe(false);
    expect(propose(env, { dedupeKey: null }).deduplicated).toBe(false);
    expect(propose(env, { dedupeKey: "   " }).deduplicated).toBe(false);
    expect(propose(env, { dedupeKey: undefined }).deduplicated).toBe(false);

    const rows = env.db.select().from(coreSchema.pendingActions).all();
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.dedupeKey === null)).toBe(true);
  });

  test("la deduplica è per (chat, turno, actionType): chat o turno diversi -> righe nuove", () => {
    const env = createTestEnv();

    expect(propose(env, { dedupeKey: "k-1" }).deduplicated).toBe(false);
    expect(
      propose(env, { dedupeKey: "k-1", turnId: "turn-2" }).deduplicated,
    ).toBe(false);
    expect(
      propose(env, { dedupeKey: "k-1", chatId: "chat-b", userId: "user-b" })
        .deduplicated,
    ).toBe(false);
    expect(
      propose(env, { dedupeKey: "k-1", actionType: "book.delete" }).deduplicated,
    ).toBe(false);

    expect(env.db.select().from(coreSchema.pendingActions).all()).toHaveLength(
      4,
    );
  });

  test("con 10.000 pending sulla stessa chat la ricerca della chiave usa l'indice (O(log n))", () => {
    const env = createTestEnv();
    seedManyPending(env, 10_000);

    const dedupeLookup = `
      SELECT * FROM pending_actions
      WHERE chat_id = ? AND turn_id = ? AND action_type = ?
        AND status = 'pending' AND dedupe_key = ?`;
    const plan = queryPlan(env.sqlite, dedupeLookup, [
      "chat-a",
      "turn-seed-4242",
      "book.upsert",
      "book-id:seed-4242",
    ]);
    const planText = plan.join("\n");
    expect(planText).toContain("uq_pending_active_dedupe");
    expect(planText).toContain("SEARCH");
    // Nessuna scansione della tabella per la ricerca della chiave.
    expect(planText).not.toMatch(/\bSCAN pending_actions\b/);

    // La vecchia query (tutti i pending della chat/turno, poi parse in memoria) degrada:
    // è il motivo per cui il ticket elimina la scansione.
    const oldScan = queryPlan(
      env.sqlite,
      `SELECT * FROM pending_actions
       WHERE chat_id = ? AND turn_id = ? AND action_type = ? AND status = 'pending'`,
      ["chat-a", "turn-seed-4242", "book.upsert"],
    ).join("\n");
    expect(oldScan).toMatch(/SCAN|SEARCH pending_actions USING INDEX idx_pending_chat_turn/);

    // La proposta su 10k righe resta una singola ricerca per chiave e deduplica.
    const duplicate = propose(env, {
      turnId: "turn-seed-4242",
      dedupeKey: "book-id:seed-4242",
      payload: { title: "già proposto" },
    });
    expect(duplicate.deduplicated).toBe(true);
    expect(duplicate.action.id).toBe("seed-4242");

    const fresh = propose(env, {
      turnId: "turn-1",
      dedupeKey: "book-id:nuovo",
    });
    expect(fresh.deduplicated).toBe(false);

    const count = env.sqlite
      .query("SELECT COUNT(*) AS n FROM pending_actions")
      .get() as { n: number };
    expect(count.n).toBe(10_001);
  });
});
