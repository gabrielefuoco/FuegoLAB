import { describe, expect, test } from "bun:test";
import type {
  ExerciseDto,
  ExerciseMetricsDto,
  MuscleAcwrDto,
  WorkoutExerciseDto,
} from "@fuegolab/shared/fitness";
import {
  countExercisesByMuscle,
  filterExercisesByMuscleAndSearch,
  formatAcwrStatus,
  formatLoadDeltaKg,
  formatMissingProfileFields,
  formatShortDate,
  formatStallBadge,
  formatWeightKg,
  groupMetricsByMuscle,
  groupSetsByExercise,
  parseDietDailyLogResult,
  parseDietPlanPatchResult,
  parseDietRecipeResult,
  parseFitnessProfileUpsertResult,
  parseGymExerciseTuningResult,
  parseGymTemplateResult,
  roundStep,
} from "../fitnessUtils";

function makeExercise(overrides: Partial<ExerciseDto> = {}): ExerciseDto {
  return {
    id: "ex-1",
    name: "Panca piana bilanciere",
    primaryMuscle: "chest",
    secondaryMuscles: ["triceps", "shoulders"],
    equipment: "barbell",
    defaultRepMin: 6,
    defaultRepMax: 10,
    defaultRepTarget: 8,
    defaultTargetRpe: 8,
    loadIncrementKg: 2.5,
    restSeconds: 90,
    vbtProfile: null,
    archived: false,
    variants: [
      {
        id: "var-1",
        exerciseId: "ex-1",
        name: "Standard",
        isDefault: true,
        leverageFactor: 1,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetLoadKg: null,
        rmProfile: null,
        vbtProfile: null,
        updatedAt: "2026-12-09T10:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

describe("fitness pure utils", () => {
  test("filterExercisesByMuscleAndSearch e countExercisesByMuscle filtrano per gruppo, ricerca ed escludono archiviati", () => {
    const exercises: ExerciseDto[] = [
      makeExercise({ id: "1", name: "Panca piana", primaryMuscle: "chest", equipment: "barbell" }),
      makeExercise({ id: "2", name: "Spinte manubri", primaryMuscle: "chest", equipment: "dumbbell" }),
      makeExercise({ id: "3", name: "Rematore bilanciere", primaryMuscle: "back", equipment: "barbell" }),
      makeExercise({ id: "4", name: "Croci vecchie", primaryMuscle: "chest", archived: true }),
    ];

    expect(countExercisesByMuscle(exercises)).toEqual({
      chest: 2,
      back: 1,
      shoulders: 0,
      biceps: 0,
      triceps: 0,
      quads: 0,
      hamstrings: 0,
      glutes: 0,
      calves: 0,
    });

    expect(
      filterExercisesByMuscleAndSearch(exercises, "chest", "").map((e) => e.id),
    ).toEqual(["1", "2"]);

    expect(
      filterExercisesByMuscleAndSearch(exercises, "chest", "dumbbell").map((e) => e.id),
    ).toEqual(["2"]);

    expect(
      filterExercisesByMuscleAndSearch(exercises, null, "rematore").map((e) => e.id),
    ).toEqual(["3"]);
  });

  test("groupSetsByExercise ordina per orderIndex, separa warmup da working e calcola volume e best e1RM", () => {
    const items: WorkoutExerciseDto[] = [
      {
        id: "we-2",
        workoutId: "w-1",
        exerciseId: "ex-2",
        exerciseName: "Lat machine",
        primaryMuscle: "back",
        secondaryMuscles: ["biceps"],
        loadIncrementKg: 2.5,
        restSeconds: 90,
        variantId: "v-2",
        variantName: "Presa larga",
        leverageFactor: 1,
        orderIndex: 1,
        repMin: 8,
        repMax: 12,
        repTarget: 10,
        targetRpe: 8,
        preExerciseFatigue: 0.05,
        sets: [
          {
            id: "s-3",
            workoutExerciseId: "we-2",
            setNumber: 1,
            setType: "working",
            weightKg: 60,
            reps: 10,
            rpe: 8,
            e1rmKg: 84,
            createdAt: "2026-12-09T10:15:00.000Z",
          },
        ],
      },
      {
        id: "we-1",
        workoutId: "w-1",
        exerciseId: "ex-1",
        exerciseName: "Panca piana",
        primaryMuscle: "chest",
        secondaryMuscles: ["triceps"],
        loadIncrementKg: 2.5,
        restSeconds: 90,
        variantId: "v-1",
        variantName: "Standard",
        leverageFactor: 1,
        orderIndex: 0,
        repMin: 6,
        repMax: 10,
        repTarget: 8,
        targetRpe: 8,
        preExerciseFatigue: 0,
        sets: [
          {
            id: "s-0",
            workoutExerciseId: "we-1",
            setNumber: 1,
            setType: "warmup",
            weightKg: 40,
            reps: 10,
            rpe: null,
            e1rmKg: null,
            createdAt: "2026-12-09T10:00:00.000Z",
          },
          {
            id: "s-1",
            workoutExerciseId: "we-1",
            setNumber: 2,
            setType: "working",
            weightKg: 80,
            reps: 8,
            rpe: 8,
            e1rmKg: 106.7,
            createdAt: "2026-12-09T10:05:00.000Z",
          },
          {
            id: "s-2",
            workoutExerciseId: "we-1",
            setNumber: 3,
            setType: "working",
            weightKg: 80,
            reps: 7,
            rpe: 9,
            e1rmKg: 101.3,
            createdAt: "2026-12-09T10:10:00.000Z",
          },
        ],
      },
    ];

    const grouped = groupSetsByExercise(items);
    expect(grouped.map((g) => g.exerciseName)).toEqual([
      "Panca piana",
      "Lat machine",
    ]);
    expect(grouped[0]!.warmupSets).toHaveLength(1);
    expect(grouped[0]!.workingSets).toHaveLength(2);
    expect(grouped[0]!.totalVolumeKg).toBe(80 * 8 + 80 * 7);
    expect(grouped[0]!.bestE1rmKg).toBe(106.7);
  });

  test("formattazione carico, delta, date e arrotondamento step", () => {
    expect(formatWeightKg(null)).toBe("--");
    expect(formatWeightKg(82.50000001)).toBe("82.5 kg");
    expect(formatLoadDeltaKg(2.5)).toBe("+2.5 kg");
    expect(formatLoadDeltaKg(-2.5)).toBe("-2.5 kg");
    expect(formatLoadDeltaKg(0)).toBe("0 kg");
    expect(roundStep(80.00000001 + 0.5)).toBe(80.5);
    expect(formatShortDate("2026-12-09T10:00:00.000Z").includes("dic")).toBe(true);
  });

  test("etichette ACWR (incluso insufficient_data), stallo e raggruppamento metriche per gruppo", () => {
    expect(formatAcwrStatus("insufficient_data")).toEqual({
      label: "insufficient_data",
      code: "insufficient_data",
      tone: "neutral",
    });
    expect(formatAcwrStatus("optimal").tone).toBe("accent");
    expect(formatAcwrStatus("high_fatigue").tone).toBe("danger");

    expect(formatStallBadge(false, "none")).toBeNull();
    expect(formatStallBadge(true, "moderate")).toEqual({
      label: "Stallo moderato",
      tone: "neutral",
    });
    expect(formatStallBadge(true, "high")).toEqual({
      label: "Stallo alto",
      tone: "danger",
    });

    const exercises: ExerciseMetricsDto[] = [
      {
        exerciseId: "e1",
        exerciseName: "Panca",
        primaryMuscle: "chest",
        variantId: "v1",
        variantName: "Standard",
        latestE1rmKg: 100,
        progressionPctPer30Days: -2,
        stalled: true,
        stallSeverity: "high",
        stallReason: "e1RM in calo con RPE 9.5",
        rmTable: { 1: 100, 5: 87.5, 10: 75 },
      },
      {
        exerciseId: "e2",
        exerciseName: "Spinte",
        primaryMuscle: "chest",
        variantId: "v2",
        variantName: "Standard",
        latestE1rmKg: 70,
        progressionPctPer30Days: 3.1,
        stalled: false,
        stallSeverity: "none",
        stallReason: null,
        rmTable: null,
      },
    ];
    const muscleGroups: MuscleAcwrDto[] = [
      {
        muscle: "chest",
        acuteLoad7d: 12,
        chronicWeeklyLoad28d: 10,
        acwr: 1.2,
        status: "optimal",
      },
      {
        muscle: "back",
        acuteLoad7d: 4,
        chronicWeeklyLoad28d: 0,
        acwr: 0,
        status: "insufficient_data",
      },
    ];

    const grouped = groupMetricsByMuscle(exercises, muscleGroups);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]!.muscle).toBe("chest");
    expect(grouped[0]!.stalledExercises).toBe(1);
    expect(grouped[0]!.maxStallSeverity).toBe("high");
    expect(grouped[1]!.acwr.status).toBe("insufficient_data");
  });

  test("formatMissingProfileFields e parser HITL validano i payload senza as any", () => {
    expect(
      formatMissingProfileFields({
        missingRequired: ["heightCm", "currentWeightKg"],
        missingRecommended: ["estimatedBfPct"],
      }),
    ).toEqual({
      requiredLabels: ["altezza", "peso attuale"],
      recommendedLabels: ["BF% stimata"],
    });

    expect(
      parseGymTemplateResult({
        templateId: "t1",
        name: "Push A",
        itemCount: 4,
        scheduledWorkoutId: "w1",
        scheduledFor: "2026-12-10",
      })?.scheduledFor,
    ).toBe("2026-12-10");
    expect(parseGymTemplateResult(null)).toBeNull();

    expect(
      parseGymExerciseTuningResult({
        exerciseId: "e1",
        variantId: "v1",
        variantName: "Fermo 2s",
        repMin: 5,
        repMax: 8,
        repTarget: 6,
        targetLoadKg: 75,
        targetRpe: 8,
      })?.targetLoadKg,
    ).toBe(75);

    expect(
      parseDietPlanPatchResult({
        planId: "p1",
        name: "Cut invernale",
        active: true,
        trainingDayKcal: 2500,
        restDayKcal: 2100,
      })?.trainingDayKcal,
    ).toBe(2500);

    expect(
      parseDietRecipeResult({
        recipeId: "r1",
        name: "Porridge proteico",
        mealSlot: "breakfast",
        totalKcal: 450,
        proteinG: 35,
        carbsG: 50,
        fatG: 10,
      })?.totalKcal,
    ).toBe(450);

    expect(
      parseDietDailyLogResult({
        kind: "checkin",
        checkinId: "c1",
        date: "2026-12-09",
        weightKg: 82.5,
        bfPct: null,
      })?.kind,
    ).toBe("checkin");

    expect(
      parseFitnessProfileUpsertResult({
        userId: "u1",
        sex: "m",
        birthYear: 1995,
        heightCm: 178,
        currentWeightKg: 82,
        estimatedBfPct: null,
        estimatedTdeeKcal: 2650,
        goalType: "cut",
        complete: true,
        missingRequired: [],
      })?.estimatedTdeeKcal,
    ).toBe(2650);
  });
});
