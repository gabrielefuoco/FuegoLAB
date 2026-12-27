import {
  FITNESS_MUSCLE_GROUPS,
  type FitnessMuscleGroup,
  type VbtProfile,
} from "@fuegolab/shared/fitness";
import { and, eq, isNull, like } from "drizzle-orm";
import { db as defaultDb, useLegacyDefaultDb } from "@core/db/client";
import { instances } from "@core/db/schema";
import { exerciseVariants, exercises } from "../schema";
import type { FitnessDatabase } from "./seedBase";

export type ExerciseEquipment =
  | "barbell"
  | "dumbbell"
  | "cable"
  | "machine"
  | "bodyweight";

export interface CatalogExerciseSeed {
  slug: string;
  name: string;
  primaryMuscle: FitnessMuscleGroup;
  secondaryMuscles: string[];
  equipment: ExerciseEquipment;
  defaultRepMin: number;
  defaultRepMax: number;
  defaultRepTarget: number;
  defaultTargetRpe: number;
  loadIncrementKg: number;
}

export interface ExerciseSeedSummary {
  instanceId: string;
  totalCatalog: number;
  inserted: number;
  skipped: number;
}

export const MUSCLE_GROUPS = FITNESS_MUSCLE_GROUPS;

/**
 * Mappatura esplicita slug di catalogo → profilo VBT supportato da `airpods-vbt` (ticket 253).
 * Unica tabella TypeScript: riusata per il seed delle nuove istanze, il backfill e i test.
 * Gli esercizi fuori mappa (e tutti i custom) restano `null`: niente fuzzy matching.
 */
export const CATALOG_VBT_PROFILES: Readonly<Record<string, VbtProfile>> = {
  // overhead_press
  "military-press-bilanciere": "overhead_press",
  "lento-avanti-manubri": "overhead_press",
  // chest_press
  "chest-press-macchina": "chest_press",
  "panca-piana-bilanciere": "chest_press",
  "panca-inclinata-bilanciere": "chest_press",
  "panca-piana-manubri": "chest_press",
  "panca-inclinata-manubri": "chest_press",
  // curl
  "curl-bilanciere": "curl",
  "curl-bilanciere-ez": "curl",
  "curl-alternato-manubri": "curl",
  "hammer-curl-manubri": "curl",
  "curl-ai-cavi-bassi": "curl",
  // lateral_raise
  "alzate-laterali-manubri": "lateral_raise",
  "alzate-laterali-ai-cavi": "lateral_raise",
  // pushdown
  "pushdown-ai-cavi-corda": "pushdown",
  "pushdown-ai-cavi-barra": "pushdown",
  // row
  "rematore-bilanciere": "row",
  "rematore-manubrio-singolo": "row",
  "pulley-basso": "row",
  "t-bar-row": "row",
};

export function vbtProfileForCatalogSlug(slug: string): VbtProfile | null {
  return Object.prototype.hasOwnProperty.call(CATALOG_VBT_PROFILES, slug)
    ? CATALOG_VBT_PROFILES[slug]!
    : null;
}

/**
 * Recupero di default del catalogo (ticket 233): i fondamentali col bilanciere 2:30, gli
 * altri multiarticolari 2:00, isolamento e muscoli piccoli 1:30. È solo il punto di
 * partenza: si cambia per esercizio con `restSeconds` (15 s – 15 min).
 */
export function restSecondsForCatalogItem(item: CatalogExerciseSeed): number {
  const big = ["chest", "back", "quads", "hamstrings", "glutes"];
  if (big.includes(item.primaryMuscle)) {
    return item.equipment === "barbell" ? 150 : 120;
  }
  return 90;
}

export const FITNESS_EXERCISES_CATALOG: readonly CatalogExerciseSeed[] = [
  // CHEST (6)
  {
    slug: "panca-piana-bilanciere",
    name: "Panca Piana Bilanciere",
    primaryMuscle: "chest",
    secondaryMuscles: ["shoulders", "triceps"],
    equipment: "barbell",
    defaultRepMin: 5,
    defaultRepMax: 8,
    defaultRepTarget: 6,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "panca-inclinata-bilanciere",
    name: "Panca Inclinata Bilanciere",
    primaryMuscle: "chest",
    secondaryMuscles: ["shoulders", "triceps"],
    equipment: "barbell",
    defaultRepMin: 6,
    defaultRepMax: 10,
    defaultRepTarget: 8,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "panca-piana-manubri",
    name: "Panca Piana Manubri",
    primaryMuscle: "chest",
    secondaryMuscles: ["shoulders", "triceps"],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.0,
  },
  {
    slug: "panca-inclinata-manubri",
    name: "Panca Inclinata Manubri",
    primaryMuscle: "chest",
    secondaryMuscles: ["shoulders", "triceps"],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.0,
  },
  {
    slug: "croci-ai-cavi",
    name: "Croci ai Cavi",
    primaryMuscle: "chest",
    secondaryMuscles: ["shoulders"],
    equipment: "cable",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },
  {
    slug: "chest-press-macchina",
    name: "Chest Press Macchina",
    primaryMuscle: "chest",
    secondaryMuscles: ["shoulders", "triceps"],
    equipment: "machine",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },

  // BACK (7)
  {
    slug: "trazioni-alla-sbarra",
    name: "Trazioni alla Sbarra",
    primaryMuscle: "back",
    secondaryMuscles: ["biceps", "shoulders"],
    equipment: "bodyweight",
    defaultRepMin: 6,
    defaultRepMax: 10,
    defaultRepTarget: 8,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 1.25,
  },
  {
    slug: "lat-machine-presa-larga",
    name: "Lat Machine Presa Larga",
    primaryMuscle: "back",
    secondaryMuscles: ["biceps"],
    equipment: "cable",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "rematore-bilanciere",
    name: "Rematore Bilanciere",
    primaryMuscle: "back",
    secondaryMuscles: ["biceps", "shoulders"],
    equipment: "barbell",
    defaultRepMin: 6,
    defaultRepMax: 10,
    defaultRepTarget: 8,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "rematore-manubrio-singolo",
    name: "Rematore Manubrio Singolo",
    primaryMuscle: "back",
    secondaryMuscles: ["biceps"],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.0,
  },
  {
    slug: "pulley-basso",
    name: "Pulley Basso",
    primaryMuscle: "back",
    secondaryMuscles: ["biceps"],
    equipment: "cable",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "t-bar-row",
    name: "T-Bar Row",
    primaryMuscle: "back",
    secondaryMuscles: ["biceps", "shoulders"],
    equipment: "machine",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "pullover-ai-cavi",
    name: "Pullover ai Cavi",
    primaryMuscle: "back",
    secondaryMuscles: ["triceps"],
    equipment: "cable",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },

  // SHOULDERS (6)
  {
    slug: "military-press-bilanciere",
    name: "Military Press Bilanciere",
    primaryMuscle: "shoulders",
    secondaryMuscles: ["triceps"],
    equipment: "barbell",
    defaultRepMin: 5,
    defaultRepMax: 8,
    defaultRepTarget: 6,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "lento-avanti-manubri",
    name: "Lento Avanti Manubri",
    primaryMuscle: "shoulders",
    secondaryMuscles: ["triceps"],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.0,
  },
  {
    slug: "alzate-laterali-manubri",
    name: "Alzate Laterali Manubri",
    primaryMuscle: "shoulders",
    secondaryMuscles: [],
    equipment: "dumbbell",
    defaultRepMin: 12,
    defaultRepMax: 18,
    defaultRepTarget: 15,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },
  {
    slug: "alzate-laterali-ai-cavi",
    name: "Alzate Laterali ai Cavi",
    primaryMuscle: "shoulders",
    secondaryMuscles: [],
    equipment: "cable",
    defaultRepMin: 12,
    defaultRepMax: 18,
    defaultRepTarget: 15,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },
  {
    slug: "face-pull-ai-cavi",
    name: "Face Pull ai Cavi",
    primaryMuscle: "shoulders",
    secondaryMuscles: ["back"],
    equipment: "cable",
    defaultRepMin: 12,
    defaultRepMax: 18,
    defaultRepTarget: 15,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 1.25,
  },
  {
    slug: "alzate-posteriori-manubri",
    name: "Alzate Posteriori Manubri",
    primaryMuscle: "shoulders",
    secondaryMuscles: ["back"],
    equipment: "dumbbell",
    defaultRepMin: 12,
    defaultRepMax: 18,
    defaultRepTarget: 15,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },

  // BICEPS (5)
  {
    slug: "curl-bilanciere",
    name: "Curl Bilanciere",
    primaryMuscle: "biceps",
    secondaryMuscles: [],
    equipment: "barbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 1.25,
  },
  {
    slug: "curl-bilanciere-ez",
    name: "Curl Bilanciere EZ",
    primaryMuscle: "biceps",
    secondaryMuscles: [],
    equipment: "barbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 1.25,
  },
  {
    slug: "curl-alternato-manubri",
    name: "Curl Alternato Manubri",
    primaryMuscle: "biceps",
    secondaryMuscles: [],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.0,
  },
  {
    slug: "hammer-curl-manubri",
    name: "Hammer Curl Manubri",
    primaryMuscle: "biceps",
    secondaryMuscles: [],
    equipment: "dumbbell",
    defaultRepMin: 10,
    defaultRepMax: 14,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.0,
  },
  {
    slug: "curl-ai-cavi-bassi",
    name: "Curl ai Cavi Bassi",
    primaryMuscle: "biceps",
    secondaryMuscles: [],
    equipment: "cable",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },

  // TRICEPS (5)
  {
    slug: "french-press-bilanciere-ez",
    name: "French Press Bilanciere EZ",
    primaryMuscle: "triceps",
    secondaryMuscles: [],
    equipment: "barbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 1.25,
  },
  {
    slug: "pushdown-ai-cavi-corda",
    name: "Pushdown ai Cavi Corda",
    primaryMuscle: "triceps",
    secondaryMuscles: [],
    equipment: "cable",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },
  {
    slug: "pushdown-ai-cavi-barra",
    name: "Pushdown ai Cavi Barra",
    primaryMuscle: "triceps",
    secondaryMuscles: [],
    equipment: "cable",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },
  {
    slug: "estensioni-sopra-testa-manubrio",
    name: "Estensioni Sopra la Testa Manubrio",
    primaryMuscle: "triceps",
    secondaryMuscles: [],
    equipment: "dumbbell",
    defaultRepMin: 10,
    defaultRepMax: 14,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.0,
  },
  {
    slug: "dip-alle-parallele",
    name: "Dip alle Parallele",
    primaryMuscle: "triceps",
    secondaryMuscles: ["chest", "shoulders"],
    equipment: "bodyweight",
    defaultRepMin: 6,
    defaultRepMax: 12,
    defaultRepTarget: 8,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 1.25,
  },

  // QUADS (6)
  {
    slug: "squat-bilanciere",
    name: "Squat Bilanciere",
    primaryMuscle: "quads",
    secondaryMuscles: ["glutes", "hamstrings"],
    equipment: "barbell",
    defaultRepMin: 5,
    defaultRepMax: 8,
    defaultRepTarget: 6,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "front-squat-bilanciere",
    name: "Front Squat Bilanciere",
    primaryMuscle: "quads",
    secondaryMuscles: ["glutes"],
    equipment: "barbell",
    defaultRepMin: 6,
    defaultRepMax: 10,
    defaultRepTarget: 8,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "leg-press-45",
    name: "Leg Press 45°",
    primaryMuscle: "quads",
    secondaryMuscles: ["glutes"],
    equipment: "machine",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "hack-squat-macchina",
    name: "Hack Squat Macchina",
    primaryMuscle: "quads",
    secondaryMuscles: ["glutes"],
    equipment: "machine",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "affondi-bulgaro-manubri",
    name: "Affondi Bulgaro Manubri",
    primaryMuscle: "quads",
    secondaryMuscles: ["glutes"],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.0,
  },
  {
    slug: "leg-extension",
    name: "Leg Extension",
    primaryMuscle: "quads",
    secondaryMuscles: [],
    equipment: "machine",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },

  // HAMSTRINGS (5)
  {
    slug: "stacco-rumeno-bilanciere",
    name: "Stacco Rumeno Bilanciere",
    primaryMuscle: "hamstrings",
    secondaryMuscles: ["glutes", "back"],
    equipment: "barbell",
    defaultRepMin: 6,
    defaultRepMax: 10,
    defaultRepTarget: 8,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "stacco-rumeno-manubri",
    name: "Stacco Rumeno Manubri",
    primaryMuscle: "hamstrings",
    secondaryMuscles: ["glutes", "back"],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.0,
  },
  {
    slug: "leg-curl-sdraiato",
    name: "Leg Curl Sdraiato",
    primaryMuscle: "hamstrings",
    secondaryMuscles: ["calves"],
    equipment: "machine",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "leg-curl-seduto",
    name: "Leg Curl Seduto",
    primaryMuscle: "hamstrings",
    secondaryMuscles: [],
    equipment: "machine",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "stacco-da-terra-bilanciere",
    name: "Stacco da Terra Bilanciere",
    primaryMuscle: "hamstrings",
    secondaryMuscles: ["glutes", "back", "quads"],
    equipment: "barbell",
    defaultRepMin: 3,
    defaultRepMax: 6,
    defaultRepTarget: 5,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },

  // GLUTES (5)
  {
    slug: "hip-thrust-bilanciere",
    name: "Hip Thrust Bilanciere",
    primaryMuscle: "glutes",
    secondaryMuscles: ["hamstrings"],
    equipment: "barbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "hip-thrust-macchina",
    name: "Hip Thrust Macchina",
    primaryMuscle: "glutes",
    secondaryMuscles: ["hamstrings"],
    equipment: "machine",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "glute-bridge-bilanciere",
    name: "Glute Bridge Bilanciere",
    primaryMuscle: "glutes",
    secondaryMuscles: ["hamstrings"],
    equipment: "barbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.5,
  },
  {
    slug: "slanci-glutei-ai-cavi",
    name: "Slanci Glutei ai Cavi",
    primaryMuscle: "glutes",
    secondaryMuscles: [],
    equipment: "cable",
    defaultRepMin: 12,
    defaultRepMax: 16,
    defaultRepTarget: 14,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 1.25,
  },
  {
    slug: "step-up-manubri",
    name: "Step-Up Manubri",
    primaryMuscle: "glutes",
    secondaryMuscles: ["quads"],
    equipment: "dumbbell",
    defaultRepMin: 8,
    defaultRepMax: 12,
    defaultRepTarget: 10,
    defaultTargetRpe: 8.0,
    loadIncrementKg: 2.0,
  },

  // CALVES (5)
  {
    slug: "calf-raise-in-piedi-macchina",
    name: "Calf Raise in Piedi Macchina",
    primaryMuscle: "calves",
    secondaryMuscles: [],
    equipment: "machine",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "calf-raise-seduto",
    name: "Calf Raise Seduto",
    primaryMuscle: "calves",
    secondaryMuscles: [],
    equipment: "machine",
    defaultRepMin: 12,
    defaultRepMax: 18,
    defaultRepTarget: 15,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "calf-press-leg-press",
    name: "Calf Press alla Leg Press",
    primaryMuscle: "calves",
    secondaryMuscles: [],
    equipment: "machine",
    defaultRepMin: 12,
    defaultRepMax: 16,
    defaultRepTarget: 14,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
  {
    slug: "calf-raise-manubrio-singolo",
    name: "Calf Raise Manubrio Singolo",
    primaryMuscle: "calves",
    secondaryMuscles: [],
    equipment: "dumbbell",
    defaultRepMin: 12,
    defaultRepMax: 16,
    defaultRepTarget: 14,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.0,
  },
  {
    slug: "calf-raise-multipower",
    name: "Calf Raise al Multipower",
    primaryMuscle: "calves",
    secondaryMuscles: [],
    equipment: "machine",
    defaultRepMin: 10,
    defaultRepMax: 15,
    defaultRepTarget: 12,
    defaultTargetRpe: 8.5,
    loadIncrementKg: 2.5,
  },
];

export function catalogExerciseId(instanceId: string, slug: string): string {
  return `cat:${instanceId}:${slug}`;
}

export function catalogVariantId(instanceId: string, slug: string): string {
  return `catvar:${instanceId}:${slug}:standard`;
}

/**
 * Popola il catalogo iniziale di 50 esercizi (+ variante Standard leverageFactor 1.0)
 * per l'**istanza** indicata (ticket 171: i dati sono dell'istanza, non dell'utente).
 * Idempotente: riconosce sia gli ID di catalogo sia i nomi già presenti (inclusi
 * esercizi custom creati nell'istanza) senza duplicare.
 */
export function seedExercisesForInstance(
  instanceId: string,
  db: FitnessDatabase = defaultDb,
  timestamp: Date = new Date(),
): ExerciseSeedSummary {
  const existing = db
    .select({ id: exercises.id, name: exercises.name })
    .from(exercises)
    .where(eq(exercises.instanceId, instanceId))
    .all();

  const existingIds = new Set(existing.map((r) => r.id));
  const existingNames = new Set(
    existing.map((r) => r.name.trim().toLowerCase()),
  );

  let inserted = 0;
  let skipped = 0;

  db.transaction((tx) => {
    for (const item of FITNESS_EXERCISES_CATALOG) {
      const exId = catalogExerciseId(instanceId, item.slug);
      const normName = item.name.trim().toLowerCase();

      if (existingIds.has(exId) || existingNames.has(normName)) {
        skipped++;
        continue;
      }

      tx.insert(exercises)
        .values({
          id: exId,
          instanceId,
          name: item.name,
          primaryMuscle: item.primaryMuscle,
          secondaryMusclesJson: JSON.stringify(item.secondaryMuscles),
          equipment: item.equipment,
          defaultRepMin: item.defaultRepMin,
          defaultRepMax: item.defaultRepMax,
          defaultRepTarget: item.defaultRepTarget,
          defaultTargetRpe: item.defaultTargetRpe,
          loadIncrementKg: item.loadIncrementKg,
          restSeconds: restSecondsForCatalogItem(item),
          vbtProfile: vbtProfileForCatalogSlug(item.slug),
          archived: false,
        })
        .run();

      tx.insert(exerciseVariants)
        .values({
          id: catalogVariantId(instanceId, item.slug),
          instanceId,
          exerciseId: exId,
          name: "Standard",
          isDefault: true,
          leverageFactor: 1.0,
          repMin: item.defaultRepMin,
          repMax: item.defaultRepMax,
          repTarget: item.defaultRepTarget,
          targetLoadKg: null,
          rmProfileJson: null,
          updatedAt: timestamp,
        })
        .run();

      existingIds.add(exId);
      existingNames.add(normName);
      inserted++;
    }
  });

  return {
    instanceId,
    totalCatalog: FITNESS_EXERCISES_CATALOG.length,
    inserted,
    skipped,
  };
}

/**
 * Backfill idempotente del profilo VBT sugli esercizi di catalogo (`cat:<instanceId>:<slug>`)
 * già presenti nel DB. Non tocca esercizi custom (anche omonimi) né profili già impostati.
 * Riusa la stessa `CATALOG_VBT_PROFILES` usata dal seed delle nuove istanze.
 */
export function backfillCatalogVbtProfiles(
  db: FitnessDatabase = defaultDb,
  instanceId?: string,
): number {
  const targetInstances = instanceId
    ? [instanceId]
    : db
        .select({ id: instances.id })
        .from(instances)
        .where(eq(instances.appId, "fitness"))
        .all()
        .map((row) => row.id);

  let updated = 0;
  db.transaction((tx) => {
    for (const instId of targetInstances) {
      for (const [slug, profile] of Object.entries(CATALOG_VBT_PROFILES)) {
        const res = tx
          .update(exercises)
          .set({ vbtProfile: profile })
          .where(
            and(
              eq(exercises.instanceId, instId),
              // Lo slug in coda all'ID copre sia gli ID correnti (`cat:<instanceId>:<slug>`)
              // sia quelli storici con un altro segmento (`cat:<chiave>:<slug>`, 0032).
              like(exercises.id, `cat:%:${slug}`),
              isNull(exercises.vbtProfile),
            ),
          )
          .returning({ id: exercises.id })
          .all();
        updated += res.length;
      }
    }
  });
  return updated;
}

/**
 * Seeda al primo accesso: esegue `seedExercisesForUser` solo se l'utente non ha
 * ancora alcun esercizio (neanche archiviato) nel database.
 */
export function ensureExercisesSeeded(
  instanceId: string,
  db: FitnessDatabase = defaultDb,
  timestamp: Date = new Date(),
): ExerciseSeedSummary | null {
  const anyRow = db
    .select({ id: exercises.id })
    .from(exercises)
    .where(eq(exercises.instanceId, instanceId))
    .limit(1)
    .get();

  if (anyRow) {
    return null;
  }

  return seedExercisesForUser(instanceId, db, timestamp);
}

/** Store compatibile con i chiamanti storici: oggi è un alias di quello per istanza. */
export const seedExercisesForUser = seedExercisesForInstance;

/** Tutte le istanze dell'app fitness (le vecchie "per utente" sono ora per istanza). */
export function seedExercisesForAllInstances(
  db: FitnessDatabase = defaultDb,
  timestamp: Date = new Date(),
): ExerciseSeedSummary[] {
  const rows = db
    .select({ id: instances.id })
    .from(instances)
    .where(eq(instances.appId, "fitness"))
    .all();
  return rows.map((row) => seedExercisesForInstance(row.id, db, timestamp));
}

/** Alias storico del comando CLI. */
export const seedExercisesForAllUsers = seedExercisesForAllInstances;

function parseArg(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === flag && argv[i + 1]) {
      return argv[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(`${flag}=`.length);
    }
  }
  return undefined;
}

if (import.meta.main) {
  // Nessun DB viene più aperto all'import: la CLI installa l'istanza da `DB_PATH`/`DATA_DIR`.
  useLegacyDefaultDb();
  const argv = process.argv.slice(2);
  // `--instance` è la forma nuova; `--user` resta come scorciatoia verso l'istanza
  // di default dell'utente (`inst-fitness-<userId>`), la stessa creata dalla 0015.
  const targetUserId = parseArg(argv, "--user");
  const targetInstanceId =
    parseArg(argv, "--instance") ??
    (targetUserId ? `inst-fitness-${targetUserId}` : undefined);
  const summaries = targetInstanceId
    ? [seedExercisesForInstance(targetInstanceId)]
    : seedExercisesForAllInstances();

  const totalInserted = summaries.reduce((acc, s) => acc + s.inserted, 0);
  const totalSkipped = summaries.reduce((acc, s) => acc + s.skipped, 0);
  console.log(
    `[seed:exercises] Istanze: ${summaries.length} | Inseriti: ${totalInserted} | Già presenti (saltati): ${totalSkipped}.`,
  );
}
