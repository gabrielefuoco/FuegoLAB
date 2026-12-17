import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import {
  calculateRecipe,
  calculateRecipeMacros,
  buildNutritionTargets,
  estimateTDEE,
  scaleRecipeToKcal,
  type FoodNutrition,
} from "../dietEngine";
import {
  build1to10RMTable,
  calculateSessionFatigue,
  computeExerciseMetrics,
  computeMuscleACWR,
  estimateE1RM,
  suggestInitialLoad,
  suggestNextSetLoad,
  weightForTarget,
} from "../gymEngine";
import * as fitnessSchema from "../schema";

const MIGRATIONS_DIR = path.resolve(import.meta.dir, "../../../../server/drizzle");

describe("gymEngine -- 1-10 RM ed e1RM con RPE", () => {
  test("1RM reale a RPE 10 è esatto e inversa e1RM <-> target è verificata a mano", () => {
    expect(estimateE1RM(140, 1, 10)).toBe(140);

    // 100 kg * 8 rep @ RPE 8 => RIR = 2, effReps = 10 => 100 * (1 + 10/30) = 133.33
    expect(estimateE1RM(100, 8, 8)).toBe(133.33);
    // Inversa: 133.33 / (1 + 10/30) = 99.9975 -> 100
    expect(weightForTarget(133.33, 8, 8)).toBe(100);

    // 80 kg * 10 rep @ RPE 9 => RIR = 1, effReps = 11 => 80 * (1 + 11/30) = 109.33
    expect(estimateE1RM(80, 10, 9)).toBe(109.33);
    expect(weightForTarget(109.33, 10, 9)).toBe(80);
  });

  test("tabella 1-10 RM è monotona decrescente con valori esatti arrotondati a 2.5 kg", () => {
    const table = build1to10RMTable(120, 2.5);
    expect(table).toEqual({
      1: 120,
      2: 112.5,
      3: 110,
      4: 105,
      5: 102.5,
      6: 100,
      7: 97.5,
      8: 95,
      9: 92.5,
      10: 90,
    });

    for (let rm = 2; rm <= 10; rm++) {
      expect(table[rm]).toBeLessThanOrEqual(table[rm - 1]);
      expect(table[rm] % 2.5).toBe(0);
    }
  });
});

describe("gymEngine -- fatica muscolare e clamp 0.35", () => {
  test("calculateSessionFatigue ignora warmup, pesa secondari a 0.45 e raggiunge clamp 0.35", () => {
    // Set RPE 8: 0.045 * 0.84 = 0.0378
    // Set RPE 9: 0.045 * 0.92 = 0.0414
    // Set RPE 9.5: 0.045 * 0.96 = 0.0432
    // Somma primario = 0.1224; secondario = 0.1224 * 0.45 = 0.05508 -> 0.0551
    const fatigue = calculateSessionFatigue([
      {
        primaryMuscle: "chest",
        secondaryMuscles: ["triceps", "shoulders"],
        setType: "warmup",
        rpe: 6,
      },
      {
        primaryMuscle: "chest",
        secondaryMuscles: ["triceps", "shoulders"],
        setType: "working",
        rpe: 8,
      },
      {
        primaryMuscle: "chest",
        secondaryMuscles: ["triceps", "shoulders"],
        setType: "working",
        rpe: 9,
      },
      {
        primaryMuscle: "chest",
        secondaryMuscles: ["triceps", "shoulders"],
        setType: "working",
        rpe: 9.5,
      },
    ]);

    expect(fatigue.chest).toBe(0.1224);
    expect(fatigue.triceps).toBe(0.0551);
    expect(fatigue.shoulders).toBe(0.0551);

    // 10 serie pesanti a RPE 10 (0.045 * 10 = 0.45) devono clampare a 0.35 sul primario
    const heavySets = Array.from({ length: 10 }, () => ({
      primaryMuscle: "quads",
      secondaryMuscles: ["glutes"],
      setType: "working" as const,
      rpe: 10,
    }));
    const clamped = calculateSessionFatigue(heavySets);
    expect(clamped.quads).toBe(0.35);
    expect(clamped.glutes).toBe(0.2025);
  });
});

describe("gymEngine -- i 4 controlli isolati di suggestInitialLoad", () => {
  test("Controllo 1 isolato: rep target superato/RPE basso -> +1/+2 inc, RPE alto -> -1 inc", () => {
    // +1 incremento (margine RPE = 0.5 < 1.5)
    const plus1 = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 6, max: 10, target: 8 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v1",
        leverageFactor: 1.0,
        targetLoadKg: null,
        e1rmKg: 133,
      },
      currentMuscleFatigue: 0,
      lastSessionOnVariant: {
        avgWeightKg: 100,
        topReps: 9,
        avgRpe: 7.5,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0,
      },
    });
    expect(plus1.suggestedWeightKg).toBe(102.5);
    expect(plus1.deltaKg).toBe(2.5);

    // +2 incrementi (margine RPE = 1.5)
    const plus2 = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 6, max: 10, target: 8 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v1",
        leverageFactor: 1.0,
        targetLoadKg: null,
        e1rmKg: 133,
      },
      currentMuscleFatigue: 0,
      lastSessionOnVariant: {
        avgWeightKg: 100,
        topReps: 8,
        avgRpe: 6.5,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0,
      },
    });
    expect(plus2.suggestedWeightKg).toBe(105);
    expect(plus2.deltaKg).toBe(5);

    // -1 incremento (RPE >= target + 1.0)
    const minus1 = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 6, max: 10, target: 8 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v1",
        leverageFactor: 1.0,
        targetLoadKg: null,
        e1rmKg: 133,
      },
      currentMuscleFatigue: 0,
      lastSessionOnVariant: {
        avgWeightKg: 100,
        topReps: 7,
        avgRpe: 9.0,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0,
      },
    });
    expect(minus1.suggestedWeightKg).toBe(97.5);
    expect(minus1.deltaKg).toBe(-2.5);
  });

  test("Controllo 2 isolato: differenza di fatica muscolare (fresco vs affaticato vs sotto soglia)", () => {
    // Fresco oggi (0 vs 0.24): 100 * (1 + 0.24 * 0.25) = 106 -> 105 kg
    const fresher = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 6, max: 10, target: 8 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v1",
        leverageFactor: 1.0,
        targetLoadKg: null,
        e1rmKg: 130,
      },
      currentMuscleFatigue: 0,
      lastSessionOnVariant: {
        avgWeightKg: 100,
        topReps: 7,
        avgRpe: 8,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0.24,
      },
    });
    expect(fresher.suggestedWeightKg).toBe(105);
    expect(fresher.deltaKg).toBe(5);

    // Affaticato oggi (0.24 vs 0): 100 * (1 - 0.24 * 0.25) = 94 -> 95 kg
    const fatigued = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 6, max: 10, target: 8 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v1",
        leverageFactor: 1.0,
        targetLoadKg: null,
        e1rmKg: 130,
      },
      currentMuscleFatigue: 0.24,
      lastSessionOnVariant: {
        avgWeightKg: 100,
        topReps: 7,
        avgRpe: 8,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0,
      },
    });
    expect(fatigued.suggestedWeightKg).toBe(95);
    expect(fatigued.deltaKg).toBe(-5);

    // Sotto soglia 0.08 (0.05): carico invariato a 100 kg
    const belowThreshold = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 6, max: 10, target: 8 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v1",
        leverageFactor: 1.0,
        targetLoadKg: null,
        e1rmKg: 130,
      },
      currentMuscleFatigue: 0.05,
      lastSessionOnVariant: {
        avgWeightKg: 100,
        topReps: 7,
        avgRpe: 8,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0,
      },
    });
    expect(belowThreshold.suggestedWeightKg).toBe(100);
    expect(belowThreshold.deltaKg).toBe(0);
  });

  test("Controllo 3 isolato: variante senza storico scala con leverageFactor (e fatica)", () => {
    // 135 * 0.90 = 121.5; 6 rep @ RPE 8 => 8 eff => 121.5 / (1 + 8/30) = 95.92 -> 95 kg
    const freshVariant = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 5, max: 8, target: 6 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v-pause",
        leverageFactor: 0.9,
        targetLoadKg: null,
        e1rmKg: null,
      },
      currentMuscleFatigue: 0,
      lastSessionOnVariant: null,
      baseVariantReference: { leverageFactor: 1.0, e1rmKg: 135 },
    });
    expect(freshVariant.suggestedWeightKg).toBe(95);
    expect(freshVariant.reasons[0]).toContain("-10%");

    // Con fatica 0.24: 95.92 * (1 - 0.06) = 90.16 -> 90 kg
    const fatiguedVariant = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 5, max: 8, target: 6 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v-pause",
        leverageFactor: 0.9,
        targetLoadKg: null,
        e1rmKg: null,
      },
      currentMuscleFatigue: 0.24,
      lastSessionOnVariant: null,
      baseVariantReference: { leverageFactor: 1.0, e1rmKg: 135 },
    });
    expect(fatiguedVariant.suggestedWeightKg).toBe(90);
  });

  test("Controllo 4 isolato: cambio rep range (>= 2 rep) ricalcola da lastE1rm e sopprime Controllo 1", () => {
    // 100 kg * 8 @ RPE 8 => e1RM = 133.33; nuovo target 5 rep @ RPE 8 => 7 eff => 133.33 / (1 + 7/30) = 108.11 -> 107.5 kg
    const res = suggestInitialLoad({
      loadIncrementKg: 2.5,
      currentRepRange: { min: 4, max: 6, target: 5 },
      currentTargetRpe: 8,
      currentVariant: {
        id: "v1",
        leverageFactor: 1.0,
        targetLoadKg: null,
        e1rmKg: null,
      },
      currentMuscleFatigue: 0,
      lastSessionOnVariant: {
        avgWeightKg: 100,
        topReps: 8,
        avgRpe: 8,
        repMin: 8,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0,
      },
    });
    expect(res.suggestedWeightKg).toBe(107.5);
    expect(res.deltaKg).toBe(7.5);
    expect(res.reasons[0]).toContain("8 -> 5");
  });
});

describe("gymEngine -- autoregolazione tra serie, stallo (3 casi) e ACWR", () => {
  test("suggestNextSetLoad gestisce RPE alto, RPE basso, sotto repMin, sopra repMax e ottimale", () => {
    // RPE 9.5 vs target 8 (+1.5 -> -6%): 100 * 0.94 = 94 -> 95 kg
    expect(
      suggestNextSetLoad({
        lastWeightKg: 100,
        lastReps: 8,
        lastRpe: 9.5,
        repMin: 6,
        repMax: 10,
        targetRpe: 8,
        loadIncrementKg: 2.5,
      }).suggestedWeightKg,
    ).toBe(95);

    // RPE 6.5 vs target 8 (-1.5 <= -1.0) nel range: +1 incremento -> 82.5 kg
    expect(
      suggestNextSetLoad({
        lastWeightKg: 80,
        lastReps: 8,
        lastRpe: 6.5,
        repMin: 6,
        repMax: 10,
        targetRpe: 8,
        loadIncrementKg: 2.5,
      }).suggestedWeightKg,
    ).toBe(82.5);

    // Reps sotto repMin (4 < 6) a RPE 8: -1 incremento -> 97.5 kg
    expect(
      suggestNextSetLoad({
        lastWeightKg: 100,
        lastReps: 4,
        lastRpe: 8,
        repMin: 6,
        repMax: 10,
        targetRpe: 8,
        loadIncrementKg: 2.5,
      }).suggestedWeightKg,
    ).toBe(97.5);

    // Reps sopra repMax (12 > 10) a RPE 6.5 (margine 1.5): +2 incrementi -> 85 kg
    expect(
      suggestNextSetLoad({
        lastWeightKg: 80,
        lastReps: 12,
        lastRpe: 6.5,
        repMin: 6,
        repMax: 10,
        targetRpe: 8,
        loadIncrementKg: 2.5,
      }).suggestedWeightKg,
    ).toBe(85);

    // Nel range ottimale: invariato
    expect(
      suggestNextSetLoad({
        lastWeightKg: 100,
        lastReps: 8,
        lastRpe: 8,
        repMin: 6,
        repMax: 10,
        targetRpe: 8,
        loadIncrementKg: 2.5,
      }).deltaKg,
    ).toBe(0);
  });

  test("computeExerciseMetrics: tre casi di stallo (plateau, calo, falso positivo) + progressione", () => {
    // 1. Plateau (e1RM +0.42%, RPE +1.0 -> moderate)
    const plateau = computeExerciseMetrics([
      { date: "2026-10-01", bestE1rmKg: 120, avgRpe: 8.0, workingSets: 4 },
      { date: "2026-10-08", bestE1rmKg: 121, avgRpe: 8.5, workingSets: 4 },
      { date: "2026-10-15", bestE1rmKg: 120.5, avgRpe: 9.0, workingSets: 4 },
    ]);
    expect(plateau.stalled).toBe(true);
    expect(plateau.stallSeverity).toBe("moderate");

    // 2. Calo (e1RM -2.5% < -1.5% -> high)
    const drop = computeExerciseMetrics([
      { date: "2026-10-01", bestE1rmKg: 120, avgRpe: 8.5, workingSets: 4 },
      { date: "2026-10-08", bestE1rmKg: 118, avgRpe: 9.0, workingSets: 4 },
      { date: "2026-10-15", bestE1rmKg: 117, avgRpe: 9.0, workingSets: 4 },
    ]);
    expect(drop.stalled).toBe(true);
    expect(drop.stallSeverity).toBe("high");

    // 3. Falso positivo (e1RM piatto +0.42% ma RPE costante 8.0 < 9.0)
    const falsePositive = computeExerciseMetrics([
      { date: "2026-10-01", bestE1rmKg: 120, avgRpe: 8.0, workingSets: 4 },
      { date: "2026-10-08", bestE1rmKg: 120.5, avgRpe: 8.0, workingSets: 4 },
      { date: "2026-10-15", bestE1rmKg: 120.5, avgRpe: 8.0, workingSets: 4 },
    ]);
    expect(falsePositive.stalled).toBe(false);
    expect(falsePositive.stallSeverity).toBe("none");

    // Progressione lineare: [0->115, 14->120, 30->125] => slope 0.33284 kg/day => 8.32%/30gg
    const progressing = computeExerciseMetrics([
      { date: "2026-10-01", bestE1rmKg: 115, avgRpe: 8.0, workingSets: 4 },
      { date: "2026-10-15", bestE1rmKg: 120, avgRpe: 8.5, workingSets: 4 },
      { date: "2026-10-31", bestE1rmKg: 125, avgRpe: 9.0, workingSets: 4 },
    ]);
    expect(progressing.stalled).toBe(false);
    expect(progressing.progressionPctPer30Days).toBe(8.32);
  });

  test("computeMuscleACWR (G-18): insufficient_data con 0/1/2 sessioni o solo prima settimana; high_fatigue/optimal/undertrained", () => {
    // 0 sessioni
    expect(computeMuscleACWR([], "2026-12-08")).toEqual({
      acuteLoad7d: 0,
      chronicWeeklyLoad28d: 0,
      acwr: 0,
      status: "insufficient_data",
    });

    // 1 sessione con 8 serie pesanti (evita il falso acwr = 4.0)
    const oneSession = Array.from({ length: 8 }, () => ({
      date: "2026-12-05",
      rpe: 8,
      setType: "working" as const,
    }));
    expect(computeMuscleACWR(oneSession, "2026-12-08").status).toBe(
      "insufficient_data",
    );

    // 2 sessioni su settimane diverse (non bastano per la soglia minima >= 3 sessioni)
    const twoSessions = [
      ...Array.from({ length: 4 }, () => ({
        date: "2026-11-25",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 4 }, () => ({
        date: "2026-12-05",
        rpe: 8,
        setType: "working" as const,
      })),
    ];
    expect(computeMuscleACWR(twoSessions, "2026-12-08").status).toBe(
      "insufficient_data",
    );

    // 3 sessioni tutte negli ultimi 7 giorni (manca baseline cronica in [7, 28))
    const threeAcuteOnly = [
      ...Array.from({ length: 3 }, () => ({
        date: "2026-12-02",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 3 }, () => ({
        date: "2026-12-04",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 3 }, () => ({
        date: "2026-12-06",
        rpe: 8,
        setType: "working" as const,
      })),
    ];
    expect(computeMuscleACWR(threeAcuteOnly, "2026-12-08").status).toBe(
      "insufficient_data",
    );

    // High fatigue: 3 sett * 4 serie @ RPE 8 (15.6) + sett corrente 12 serie @ RPE 9 (17.4)
    // chronic = 33.0 / 4 = 8.25; acute = 17.4; acwr = 2.11
    const spikeHistory = [
      ...Array.from({ length: 4 }, () => ({
        date: "2026-11-12",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 4 }, () => ({
        date: "2026-11-19",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 4 }, () => ({
        date: "2026-11-26",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 12 }, () => ({
        date: "2026-12-05",
        rpe: 9,
        setType: "working" as const,
      })),
    ];
    expect(computeMuscleACWR(spikeHistory, "2026-12-08")).toEqual({
      acuteLoad7d: 17.4,
      chronicWeeklyLoad28d: 8.25,
      acwr: 2.11,
      status: "high_fatigue",
    });

    // Optimal: carico costante 4 serie @ RPE 8/sett -> acwr = 1.0
    const steadyHistory = [
      ...Array.from({ length: 4 }, () => ({
        date: "2026-11-12",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 4 }, () => ({
        date: "2026-11-19",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 4 }, () => ({
        date: "2026-11-26",
        rpe: 8,
        setType: "working" as const,
      })),
      ...Array.from({ length: 4 }, () => ({
        date: "2026-12-05",
        rpe: 8,
        setType: "working" as const,
      })),
    ];
    expect(computeMuscleACWR(steadyHistory, "2026-12-08")).toEqual({
      acuteLoad7d: 5.2,
      chronicWeeklyLoad28d: 5.2,
      acwr: 1,
      status: "optimal",
    });

    // Undertrained: 3 sessioni in settimane 2-4, zero negli ultimi 7gg -> acwr = 0
    const deloaded = steadyHistory.slice(0, 12);
    expect(computeMuscleACWR(deloaded, "2026-12-08")).toEqual({
      acuteLoad7d: 0,
      chronicWeeklyLoad28d: 3.9,
      acwr: 0,
      status: "undertrained",
    });
  });
});

describe("dietEngine -- TDEE (G-18 NEAT), sgarri settimanali e scaling ricette", () => {
  test("TDEE su caso noto 90kg 19% BF (Katch-McArdle) e fallback Mifflin-St Jeor", () => {
    // LBM = 72.9 -> BMR = 370 + 21.6*72.9 = 1944.64 -> 1945
    // workNEAT = 150, stepsNEAT = 8000 * 0.00045 * 90 = 324
    // workout = 4 * 75 * 5.5 * (90/80) / 7 = 265.18 -> 265
    // subtotal = 2683.82, TEF = 268.38 -> 268, TDEE = 2952
    const km = estimateTDEE({
      sex: "m",
      ageYears: 29,
      heightCm: 180,
      weightKg: 90,
      estimatedBfPct: 19,
      avgDailySteps: 8000,
      workActivity: "sedentary",
      weeklyWorkouts: 4,
      avgWorkoutMinutes: 75,
    });
    expect(km).toEqual({
      formula: "katch_mcardle",
      lbmKg: 72.9,
      bmrKcal: 1945,
      workNeatKcal: 150,
      stepsNeatKcal: 324,
      workoutAvgDailyKcal: 265,
      tefKcal: 268,
      tdeeKcal: 2952,
    });

    // Senza BF: Mifflin BMR = 10*90 + 6.25*180 - 5*29 + 5 = 1885 -> TDEE = 2887
    const mifflin = estimateTDEE({
      sex: "m",
      ageYears: 29,
      heightCm: 180,
      weightKg: 90,
      estimatedBfPct: null,
      avgDailySteps: 8000,
      workActivity: "sedentary",
      weeklyWorkouts: 4,
      avgWorkoutMinutes: 75,
    });
    expect(mifflin).toEqual({
      formula: "mifflin_st_jeor",
      lbmKg: null,
      bmrKcal: 1885,
      workNeatKcal: 150,
      stepsNeatKcal: 324,
      workoutAvgDailyKcal: 265,
      tefKcal: 262,
      tdeeKcal: 2887,
    });
  });

  test("buildNutritionTargets redistribuisce gli sgarri conservando il bilancio settimanale", () => {
    // 2950 * -0.18 = -531 -> 2419/giorno -> 16933/settimana
    // sgarri 2 * 600 = 1200 -> base piano 15733 -> 2247.57/giorno
    // protein = 72.9 * 2.3 = 167.67 -> 170 g; fat = 90 * 0.75 = 67.5 -> 70 g
    // WO: 2333.29 kcal -> carbs 255g (2330 kcal); Rest: 2133.29 kcal -> carbs 205g (2130 kcal)
    // Proiezione: 4*2330 + 3*2130 + 1200 = 16910 kcal
    const plan = buildNutritionTargets({
      tdeeKcal: 2950,
      weightKg: 90,
      estimatedBfPct: 19,
      goalType: "cut",
      weeklyWorkouts: 4,
      carbCyclingDeltaKcal: 200,
      cheatConfig: {
        mealsPerWeek: 2,
        bufferKcalPerMeal: 600,
      },
    });

    expect(plan).toEqual({
      weeklyBudgetKcal: 16933,
      effectiveDailyAvgKcal: 2419,
      cheatWeeklyBufferKcal: 1200,
      trainingDaysPerWeek: 4,
      restDaysPerWeek: 3,
      trainingDay: { kcal: 2330, proteinG: 170, carbsG: 255, fatG: 70 },
      restDay: { kcal: 2130, proteinG: 170, carbsG: 205, fatG: 70 },
      projectedWeeklyActualKcal: 16910,
    });
  });

  test("calculateRecipeMacros, scaleRecipeToKcal e calculateRecipe producono porzioni tonde a 5g/10g", () => {
    const catalog: Record<string, FoodNutrition> = {
      pasta: {
        id: "pasta",
        name: "Pasta di semola",
        kcalPer100g: 353,
        proteinPer100g: 12.5,
        carbsPer100g: 72,
        fatPer100g: 1.5,
        fiberPer100g: 2.7,
      },
      pollo: {
        id: "pollo",
        name: "Petto di pollo",
        kcalPer100g: 110,
        proteinPer100g: 23.3,
        carbsPer100g: 0,
        fatPer100g: 1.2,
      },
      olio: {
        id: "olio",
        name: "Olio EVO",
        kcalPer100g: 899,
        proteinPer100g: 0,
        carbsPer100g: 0,
        fatPer100g: 99.9,
      },
    };

    const baseIngredients = [
      { foodId: "pasta", grams: 80, scalable: true },
      { foodId: "pollo", grams: 150, scalable: true },
      { foodId: "olio", grams: 10, scalable: false },
    ];

    // 0.8*353 + 1.5*110 + 0.1*899 = 282.4 + 165 + 89.9 = 537.3 -> 537 kcal
    const baseMacros = calculateRecipeMacros(baseIngredients, catalog);
    expect(baseMacros).toEqual({
      totalKcal: 537,
      proteinG: 45,
      carbsG: 57.6,
      fatG: 13,
      fiberG: 2.2,
    });

    // Target 750 kcal con step 5g: fixed=90, scalable=447, ratio=660/447=1.4765
    // pasta: 80*1.4765=118.1 -> 120g; pollo: 150*1.4765=221.5 -> 220g; olio: 10g
    // total: 1.2*353 + 2.2*110 + 0.1*899 = 423.6 + 242 + 89.9 = 755.5 -> 756 kcal
    const scaled5 = scaleRecipeToKcal(baseIngredients, catalog, 750, 5);
    expect(scaled5.ingredients).toEqual([
      { foodId: "pasta", grams: 120, scalable: true },
      { foodId: "pollo", grams: 220, scalable: true },
      { foodId: "olio", grams: 10, scalable: false },
    ]);
    expect(scaled5.macros.totalKcal).toBe(756);

    // Con step 10g tramite calculateRecipe: tutte le grammature scalabili multiple di 10g
    const scaled10 = calculateRecipe({
      ingredients: baseIngredients,
      foodsById: catalog,
      targetKcal: 650,
      gramStep: 10,
    });
    expect(scaled10.scaled).toBe(true);
    for (const ing of scaled10.ingredients) {
      if (ing.scalable) {
        expect(ing.grams % 10).toBe(0);
      }
    }
  });
});

describe("fitness schema & migration", () => {
  test("applica le migration SQLite con FK, foods.instanceId nullable e isolamento dettaglio via parent", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec("PRAGMA foreign_keys = ON;");
    const db = drizzle(sqlite, { schema: { ...coreSchema, ...fitnessSchema } });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });

    const now = new Date();
    db.insert(coreSchema.user)
      .values([
        {
          id: "u1",
          name: "User 1",
          email: "u1@example.com",
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "u2",
          name: "User 2",
          email: "u2@example.com",
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    db.insert(coreSchema.instances)
      .values([
        { id: "u1", appId: "fitness", name: "Palestra", createdAt: now },
        { id: "u2", appId: "fitness", name: "Palestra", createdAt: now },
      ])
      .run();

    // foods: instanceId null per CREA/OFF, valorizzato per custom (G-38)
    db.insert(fitnessSchema.foods)
      .values([
        {
          id: "f-crea",
          instanceId: null,
          source: "crea",
          externalCode: "CREA-001",
          name: "Riso basmati",
          category: "cereali",
          kcalPer100g: 350,
          proteinPer100g: 8,
          carbsPer100g: 77,
          fatPer100g: 0.6,
        },
        {
          id: "f-custom",
          instanceId: "u1",
          source: "custom",
          externalCode: null,
          name: "Biscotto fatto in casa",
          category: "dolci",
          kcalPer100g: 420,
          proteinPer100g: 6,
          carbsPer100g: 60,
          fatPer100g: 16,
        },
      ])
      .run();

    const creaRow = db
      .select()
      .from(fitnessSchema.foods)
      .where(eq(fitnessSchema.foods.id, "f-crea"))
      .get();
    const customRow = db
      .select()
      .from(fitnessSchema.foods)
      .where(eq(fitnessSchema.foods.id, "f-custom"))
      .get();
    expect(creaRow?.instanceId).toBeNull();
    expect(customRow?.instanceId).toBe("u1");

    // timestamp_ms verificato + cascade workouts -> workout_exercises -> workout_sets
    db.insert(fitnessSchema.exercises)
      .values({
        id: "ex1",
        instanceId: "u1",
        name: "Panca Piana",
        primaryMuscle: "chest",
      })
      .run();

    db.insert(fitnessSchema.exerciseVariants)
      .values({
        id: "var1",
        instanceId: "u1",
        exerciseId: "ex1",
        name: "Standard",
        isDefault: true,
        updatedAt: now,
      })
      .run();

    db.insert(fitnessSchema.workouts)
      .values({
        id: "wo1",
        instanceId: "u1",
        title: "Upper A",
        status: "active",
        startedAt: now,
      })
      .run();

    db.insert(fitnessSchema.workoutExercises)
      .values({
        id: "wex1",
        instanceId: "u1",
        workoutId: "wo1",
        exerciseId: "ex1",
        variantId: "var1",
        orderIndex: 0,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
      })
      .run();

    db.insert(fitnessSchema.workoutSets)
      .values({
        id: "ws1",
        workoutExerciseId: "wex1",
        setNumber: 1,
        weightKg: 100,
        reps: 8,
        rpe: 8,
        e1rmKg: 133.33,
        createdAt: now,
      })
      .run();

    const savedSet = db
      .select()
      .from(fitnessSchema.workoutSets)
      .where(eq(fitnessSchema.workoutSets.id, "ws1"))
      .get();
    expect(savedSet?.createdAt.getTime()).toBe(now.getTime());

    // Eliminando la riga padre workouts, le tabelle di dettaglio vengono rimosse in cascade
    db.delete(fitnessSchema.workouts)
      .where(eq(fitnessSchema.workouts.id, "wo1"))
      .run();
    expect(db.select().from(fitnessSchema.workoutExercises).all()).toHaveLength(
      0,
    );
    expect(db.select().from(fitnessSchema.workoutSets).all()).toHaveLength(0);

    sqlite.close();
  });
});
