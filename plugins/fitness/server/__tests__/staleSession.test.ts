import { Database } from "bun:sqlite";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import * as fitnessSchema from "../schema";
import { createGymService } from "../gymService";
import {
  STALE_SESSION_AFTER_MS,
  STALE_SESSION_NOTE,
  closeStaleActiveWorkouts,
} from "../staleSessions";
import type { FitnessDatabase } from "../seed/seedBase";

/**
 * La sessione dimenticata (ticket 235): oltre 4 ore la sessione `active` si chiude da sola
 * (endedAt all'ultima serie, nota, `autoClosed`), una volta sola; l'avvio di una nuova
 * sessione chiude prima le scadute dell'istanza; l'agente scrive la stima con
 * `setSessionEstimate` (RPE a 0,5, durata, nota) e la bandierina `sessionRpeEstimated`.
 */

const schema = { ...coreSchema, ...fitnessSchema };
const MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function createMigratedTestDb(): FitnessDatabase {
  const sqlite = new Database(":memory:");
  cleanups.push(() => sqlite.close());
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema }) as unknown as FitnessDatabase;
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
    .values({
      id: "user-a",
      name: "Utente A",
      email: "a@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(coreSchema.instances)
    .values({ id: "inst-a", appId: "fitness", name: "Palestra", createdAt: now })
    .run();
  db.insert(coreSchema.instanceMembers)
    .values({ instanceId: "inst-a", userId: "user-a", role: "owner" })
    .run();
  return db;
}

function setup() {
  const db = createMigratedTestDb();
  let clock = new Date("2026-12-23T06:00:00.000Z");
  const gym = createGymService({ db, now: () => clock });
  const ex = gym.createExercise("inst-a", {
    name: "Squat bilanciere",
    primaryMuscle: "quads",
  });
  const { template } = gym.upsertTemplateSync("inst-a", {
    mode: "create",
    name: "Full Body B",
    items: [
      {
        exerciseId: ex.id,
        variantId: ex.variants[0]!.id,
        repMin: 5,
        repMax: 8,
        repTarget: 6,
        targetRpe: 8,
      },
    ],
  });
  return {
    db,
    gym,
    templateId: template.id,
    setClock: (iso: string) => {
      clock = new Date(iso);
    },
    clock: () => clock,
  };
}

describe("sessione dimenticata: chiusura a 4 ore (ticket 235)", () => {
  test("oltre 4 ore si chiude da sola, endedAt all'ultima serie, nota e autoClosed; una volta sola", () => {
    const h = setup();
    const w = h.gym.startOrCreateWorkout("inst-a", {
      templateId: h.templateId,
      status: "active",
    });
    const we = w.exercises[0]!;

    h.setClock("2026-12-23T06:05:00.000Z");
    h.gym.logSet("inst-a", {
      workoutId: w.id,
      workoutExerciseId: we.id,
      setType: "working",
      weightKg: 90,
      reps: 8,
      rpe: 8,
    });
    h.setClock("2026-12-23T06:20:00.000Z");
    h.gym.logSet("inst-a", {
      workoutId: w.id,
      workoutExerciseId: we.id,
      setType: "working",
      weightKg: 92.5,
      reps: 8,
      rpe: 8,
    });

    // A 3 ore dall'inizio non si tocca niente.
    expect(
      closeStaleActiveWorkouts(h.db, null, new Date("2026-12-23T09:30:00.000Z")),
    ).toHaveLength(0);
    expect(h.gym.getWorkout("inst-a", w.id).status).toBe("active");

    // Al confine esatto (4 ore da startedAt) si chiude.
    const cutoff = new Date(
      new Date("2026-12-23T06:00:00.000Z").getTime() + STALE_SESSION_AFTER_MS,
    );
    const closed = closeStaleActiveWorkouts(h.db, null, cutoff);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({
      instanceId: "inst-a",
      workoutId: w.id,
      title: "Full Body B",
      setsLogged: 2,
      endedAt: "2026-12-23T06:20:00.000Z",
      lastSetAt: "2026-12-23T06:20:00.000Z",
    });

    const done = h.gym.getWorkout("inst-a", w.id);
    expect(done.status).toBe("completed");
    expect(done.autoClosed).toBe(true);
    expect(done.endedAt).toBe("2026-12-23T06:20:00.000Z");
    expect(done.notes).toContain(STALE_SESSION_NOTE);
    expect(done.sessionRpe).toBeNull();

    // Un secondo giro non la tocca (idempotente).
    expect(closeStaleActiveWorkouts(h.db, null, cutoff)).toHaveLength(0);
  });

  test("all'avvio di una nuova sessione le scadute si chiudono prima (una sola attiva)", () => {
    const h = setup();
    const first = h.gym.startOrCreateWorkout("inst-a", {
      templateId: h.templateId,
      status: "active",
    });
    h.setClock("2026-12-23T11:00:00.000Z");
    const second = h.gym.startOrCreateWorkout("inst-a", {
      templateId: h.templateId,
      status: "active",
    });

    const closedFirst = h.gym.getWorkout("inst-a", first.id);
    expect(closedFirst.status).toBe("completed");
    expect(closedFirst.autoClosed).toBe(true);
    expect(h.gym.getWorkout("inst-a", second.id).status).toBe("active");
    // Una sola attiva in istanza.
    expect(
      h.gym.listWorkouts("inst-a", { status: "active", limit: 10 }),
    ).toHaveLength(1);
  });

  test("setSessionEstimate: RPE a 0,5, endedAt e nota; marca la stima; 8,3 rifiutato; null la toglie", () => {
    const h = setup();
    const w = h.gym.startOrCreateWorkout("inst-a", {
      templateId: h.templateId,
      status: "active",
    });
    h.setClock("2026-12-23T10:00:00.000Z");
    closeStaleActiveWorkouts(h.db, null, h.clock());

    const estimated = h.gym.setSessionEstimate("inst-a", w.id, {
      sessionRpe: 8.5,
      endedAt: "2026-12-23T06:20:00.000Z",
      notes: "stimato dall'agente — sessione chiusa in automatico",
    });
    expect(estimated.sessionRpe).toBe(8.5);
    expect(estimated.sessionRpeEstimated).toBe(true);
    expect(estimated.endedAt).toBe("2026-12-23T06:20:00.000Z");
    expect(estimated.notes).toContain("stimato dall'agente");

    // Correzione in chat: «per me era 9».
    const corrected = h.gym.setSessionEstimate("inst-a", w.id, {
      sessionRpe: 9,
    });
    expect(corrected.sessionRpe).toBe(9);
    expect(corrected.sessionRpeEstimated).toBe(true);

    // Fuori passo: rifiutato senza toccare la riga.
    expect(() =>
      h.gym.setSessionEstimate("inst-a", w.id, { sessionRpe: 8.3 }),
    ).toThrow(/0,5/);
    expect(h.gym.getWorkout("inst-a", w.id).sessionRpe).toBe(9);

    // Azzerare l'RPE toglie la stima.
    const cleared = h.gym.setSessionEstimate("inst-a", w.id, {
      sessionRpe: null,
    });
    expect(cleared.sessionRpe).toBeNull();
    expect(cleared.sessionRpeEstimated).toBe(false);
  });
});
