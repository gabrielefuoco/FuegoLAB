import {
  VBT_PROFILE_KEYS,
  type AddWorkoutExerciseRequest,
  type CompleteWorkoutRequest,
  type CreateExerciseRequest,
  type CreateVariantRequest,
  type CreateWorkoutRequest,
  type ExerciseDto,
  type ExerciseMetricsDto,
  type ExerciseVariantDto,
  type GymExerciseTuningPayload,
  type GymMetricsSummaryDto,
  type GymTemplatePayload,
  type LoadSuggestionDto,
  type LogSetRequest,
  type LogSetResponse,
  type MuscleAcwrDto,
  type SetType,
  type TodayScheduleDto,
  type UpdateExerciseRequest,
  type VbtProfile,
  type VbtSetSummaryDto,
  type WorkoutDto,
  type WorkoutExerciseDto,
  type WorkoutSetDto,
  type WorkoutStatus,
  type WorkoutSummaryDto,
  type WorkoutTemplateDto,
  type WorkoutTemplateItem,
} from "@fuegolab/shared/fitness";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import type { HitlTransaction } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import { closeStaleActiveWorkouts } from "./staleSessions";
import {
  build1to10RMTable,
  calculateSessionFatigue,
  computeExerciseMetrics,
  computeMuscleACWR,
  estimateE1RM,
  roundToIncrement,
  suggestInitialLoad,
  suggestNextSetLoad,
  type CompletedSessionSet,
  type ExerciseSessionSnapshot,
  type HistoricalSetEntry,
} from "./gymEngine";
import {
  exerciseVariants,
  exercises,
  vbtAnalyses,
  vbtCaptures,
  workoutExercises,
  workoutSets,
  workoutTemplates,
  workouts,
} from "./schema";
import { ensureExercisesSeeded } from "./seed/exercisesCatalog";

export type FitnessDatabase = typeof defaultDb;

export interface GymServiceDeps {
  db?: FitnessDatabase;
  now?: () => Date;
}

type ExerciseRow = typeof exercises.$inferSelect;
type VariantRow = typeof exerciseVariants.$inferSelect;
type TemplateRow = typeof workoutTemplates.$inferSelect;
type WorkoutRow = typeof workouts.$inferSelect;
type WorkoutExerciseRow = typeof workoutExercises.$inferSelect;
type WorkoutSetRow = typeof workoutSets.$inferSelect;

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function workoutDateIso(w: WorkoutRow): string {
  if (w.scheduledFor) return w.scheduledFor;
  if (w.startedAt) return toIsoDate(w.startedAt);
  if (w.endedAt) return toIsoDate(w.endedAt);
  return toIsoDate(new Date());
}

const VALID_VBT_PROFILES = new Set<string>(VBT_PROFILE_KEYS);

function asVbtProfile(value: string | null | undefined): VbtProfile | null {
  if (!value) return null;
  return VALID_VBT_PROFILES.has(value) ? (value as VbtProfile) : null;
}

function normalizeVbtProfile(
  value: VbtProfile | null | undefined,
): VbtProfile | null {
  if (value === undefined || value === null) return null;
  if (!VALID_VBT_PROFILES.has(value)) {
    throw new AppError(
      "VALIDATION",
      `Profilo VBT non valido: ammessi ${VBT_PROFILE_KEYS.join(", ")} o null`,
      400,
    );
  }
  return value;
}

/** Profilo movimento effettivo: l'override della variante vince sull'esercizio padre. */
export function resolveEffectiveVbtProfile(
  exerciseVbtProfile: VbtProfile | null,
  variantVbtProfile: VbtProfile | null,
): VbtProfile | null {
  return variantVbtProfile ?? exerciseVbtProfile;
}

function toVariantDto(row: VariantRow): ExerciseVariantDto {
  return {
    id: row.id,
    exerciseId: row.exerciseId,
    name: row.name,
    isDefault: row.isDefault,
    leverageFactor: row.leverageFactor,
    repMin: row.repMin ?? null,
    repMax: row.repMax ?? null,
    repTarget: row.repTarget ?? null,
    targetLoadKg: row.targetLoadKg ?? null,
    rmProfile: parseJson<Record<number, number> | null>(
      row.rmProfileJson,
      null,
    ),
    vbtProfile: asVbtProfile(row.vbtProfile),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Il recupero si tiene fra 15 s e 15 minuti: fuori scala è un errore di chi chiama. */
function clampRestSeconds(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 90;
  return Math.min(900, Math.max(15, Math.round(value)));
}

function toExerciseDto(
  row: ExerciseRow,
  variants: VariantRow[],
): ExerciseDto {
  return {
    id: row.id,
    name: row.name,
    primaryMuscle: row.primaryMuscle,
    secondaryMuscles: parseJson<string[]>(row.secondaryMusclesJson, []),
    equipment: row.equipment,
    defaultRepMin: row.defaultRepMin,
    defaultRepMax: row.defaultRepMax,
    defaultRepTarget: row.defaultRepTarget,
    defaultTargetRpe: row.defaultTargetRpe,
    loadIncrementKg: row.loadIncrementKg,
    restSeconds: row.restSeconds,
    vbtProfile: asVbtProfile(row.vbtProfile),
    archived: row.archived,
    variants: variants.map(toVariantDto),
  };
}

function toTemplateDto(row: TemplateRow): WorkoutTemplateDto {
  return {
    id: row.id,
    name: row.name,
    items: parseJson<WorkoutTemplateItem[]>(row.itemsJson, []),
    notes: row.notes ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toSetDto(
  row: WorkoutSetRow,
  vbt: VbtSetSummaryDto | null = null,
): WorkoutSetDto {
  return {
    id: row.id,
    workoutExerciseId: row.workoutExerciseId,
    setNumber: row.setNumber,
    setType: row.setType,
    weightKg: row.weightKg,
    reps: row.reps,
    rpe: row.rpe ?? null,
    e1rmKg: row.e1rmKg ?? null,
    vbt,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createGymService(deps: GymServiceDeps = {}) {
  let db = deps.db ?? defaultDb;

  /**
   * Esegue `fn` con tutte le query del service indirizzate sulla transazione HITL `tx`.
   *
   * `HitlTransaction` non espone `$client`/`transaction`, ma i metodi di query Drizzle sono
   * identici a quelli del db: basta un cast. `fn` è rigorosamente sincrona, quindi nessun
   * `await` può intrecciarsi con altre richieste e il `finally` ripristina sempre il db.
   */
  function withTx<T>(tx: HitlTransaction, fn: () => T): T {
    const previous = db;
    db = tx as unknown as FitnessDatabase;
    try {
      return fn();
    } finally {
      db = previous;
    }
  }

  const now = deps.now ?? (() => new Date());

  // --- Ownership verification helpers (G-37: always throw NOT_FOUND, never FORBIDDEN) ---

  function requireOwnedExercise(instanceId: string, exerciseId: string): ExerciseRow {
    const row = db
      .select()
      .from(exercises)
      .where(and(eq(exercises.id, exerciseId), eq(exercises.instanceId, instanceId)))
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Esercizio non trovato", 404);
    }
    return row;
  }

  function requireOwnedVariant(
    instanceId: string,
    variantId: string,
    expectedExerciseId?: string,
  ): VariantRow {
    const row = db
      .select()
      .from(exerciseVariants)
      .where(
        and(
          eq(exerciseVariants.id, variantId),
          eq(exerciseVariants.instanceId, instanceId),
        ),
      )
      .get();
    if (!row || (expectedExerciseId && row.exerciseId !== expectedExerciseId)) {
      throw new AppError("NOT_FOUND", "Variante esercizio non trovata", 404);
    }
    return row;
  }

  function resolveOwnedVariantForExercise(
    instanceId: string,
    exerciseId: string,
    variantId?: string,
  ): VariantRow {
    if (variantId) {
      return requireOwnedVariant(instanceId, variantId, exerciseId);
    }
    const variants = db
      .select()
      .from(exerciseVariants)
      .where(
        and(
          eq(exerciseVariants.instanceId, instanceId),
          eq(exerciseVariants.exerciseId, exerciseId),
        ),
      )
      .all();
    const chosen = variants.find((v) => v.isDefault) ?? variants[0];
    if (!chosen) {
      throw new AppError("NOT_FOUND", "Variante esercizio non trovata", 404);
    }
    return chosen;
  }

  function requireOwnedTemplate(instanceId: string, templateId: string): TemplateRow {
    const row = db
      .select()
      .from(workoutTemplates)
      .where(
        and(
          eq(workoutTemplates.id, templateId),
          eq(workoutTemplates.instanceId, instanceId),
        ),
      )
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Template workout non trovato", 404);
    }
    return row;
  }

  function requireOwnedWorkout(instanceId: string, workoutId: string): WorkoutRow {
    const row = db
      .select()
      .from(workouts)
      .where(and(eq(workouts.id, workoutId), eq(workouts.instanceId, instanceId)))
      .get();
    if (!row) {
      throw new AppError("NOT_FOUND", "Allenamento non trovato", 404);
    }
    return row;
  }

  function requireOwnedWorkoutExercise(
    instanceId: string,
    workoutExerciseId: string,
  ): { row: WorkoutExerciseRow; workout: WorkoutRow } {
    const joined = db
      .select({
        workoutExercise: workoutExercises,
        workout: workouts,
      })
      .from(workoutExercises)
      .innerJoin(workouts, eq(workoutExercises.workoutId, workouts.id))
      .where(
        and(
          eq(workoutExercises.id, workoutExerciseId),
          eq(workouts.instanceId, instanceId),
        ),
      )
      .get();

    if (!joined) {
      throw new AppError(
        "NOT_FOUND",
        "Esercizio della sessione non trovato",
        404,
      );
    }
    return { row: joined.workoutExercise, workout: joined.workout };
  }

  function loadVbtSummariesForCaptures(
    instanceId: string,
    captureIds: string[],
  ): Map<string, VbtSetSummaryDto> {
    const out = new Map<string, VbtSetSummaryDto>();
    const uniqueIds = Array.from(new Set(captureIds));
    if (uniqueIds.length === 0) return out;

    const captureRows = db
      .select()
      .from(vbtCaptures)
      .where(
        and(
          eq(vbtCaptures.instanceId, instanceId),
          inArray(vbtCaptures.id, uniqueIds),
        ),
      )
      .all();
    const captureById = new Map(captureRows.map((c) => [c.id, c]));
    if (captureById.size === 0) return out;

    const analysisRows = db
      .select()
      .from(vbtAnalyses)
      .where(
        and(
          eq(vbtAnalyses.instanceId, instanceId),
          inArray(vbtAnalyses.captureId, Array.from(captureById.keys())),
          eq(vbtAnalyses.source, "capture"),
        ),
      )
      .orderBy(desc(vbtAnalyses.createdAt), desc(sql`rowid`))
      .all();

    for (const analysis of analysisRows) {
      if (out.has(analysis.captureId)) continue;
      const capture = captureById.get(analysis.captureId);
      if (!capture) continue;
      const profile = asVbtProfile(capture.vbtProfile);
      if (!profile) continue;
      const parsed = parseJson<{
        quality?: { rom_reliable?: boolean; rom_source?: string | null };
      }>(analysis.analysisJson, {});
      const romReliable = parsed.quality?.rom_reliable === true;
      const romSource =
        typeof parsed.quality?.rom_source === "string"
          ? parsed.quality.rom_source
          : null;
      out.set(analysis.captureId, {
        captureId: capture.id,
        analysisId: analysis.id,
        vbtProfile: profile,
        systemReps: analysis.systemReps,
        rpeBase: analysis.rpeBase ?? null,
        rpePersonal: analysis.rpePersonal ?? null,
        romAvgCm: romReliable ? (analysis.romAvgCm ?? null) : null,
        romReliable,
        romSource,
        mcvAvgMs: analysis.mcvAvgMs ?? null,
        vlPct: analysis.vlPct ?? null,
      });
    }

    return out;
  }

  function hydrateWorkouts(instanceId: string, workoutRows: WorkoutRow[]): WorkoutDto[] {
    if (workoutRows.length === 0) return [];
    const workoutIds = workoutRows.map((w) => w.id);

    const woExRows = db
      .select()
      .from(workoutExercises)
      .where(inArray(workoutExercises.workoutId, workoutIds))
      .orderBy(asc(workoutExercises.orderIndex))
      .all();

    const woExIds = woExRows.map((we) => we.id);
    const setRows =
      woExIds.length > 0
        ? db
            .select()
            .from(workoutSets)
            .where(inArray(workoutSets.workoutExerciseId, woExIds))
            .orderBy(asc(workoutSets.setNumber))
            .all()
        : [];

    const userExercises = db
      .select()
      .from(exercises)
      .where(eq(exercises.instanceId, instanceId))
      .all();
    const userVariants = db
      .select()
      .from(exerciseVariants)
      .where(eq(exerciseVariants.instanceId, instanceId))
      .all();

    const exMap = new Map(userExercises.map((e) => [e.id, e]));
    const varMap = new Map(userVariants.map((v) => [v.id, v]));
    const vbtSummaries = loadVbtSummariesForCaptures(
      instanceId,
      setRows
        .map((s) => s.vbtCaptureId)
        .filter((id): id is string => id != null),
    );
    const setsByWoEx = new Map<string, WorkoutSetDto[]>();

    for (const s of setRows) {
      const list = setsByWoEx.get(s.workoutExerciseId) ?? [];
      list.push(
        toSetDto(
          s,
          s.vbtCaptureId ? (vbtSummaries.get(s.vbtCaptureId) ?? null) : null,
        ),
      );
      setsByWoEx.set(s.workoutExerciseId, list);
    }

    const exercisesByWorkout = new Map<string, WorkoutExerciseDto[]>();
    for (const we of woExRows) {
      const ex = exMap.get(we.exerciseId);
      const vr = varMap.get(we.variantId);
      const list = exercisesByWorkout.get(we.workoutId) ?? [];
      list.push({
        id: we.id,
        workoutId: we.workoutId,
        exerciseId: we.exerciseId,
        exerciseName: ex?.name ?? "Esercizio",
        primaryMuscle: ex?.primaryMuscle ?? "other",
        secondaryMuscles: parseJson<string[]>(ex?.secondaryMusclesJson, []),
        loadIncrementKg: ex?.loadIncrementKg ?? 2.5,
        variantId: we.variantId,
        variantName: vr?.name ?? "Standard",
        leverageFactor: vr?.leverageFactor ?? 1.0,
        vbtProfile: resolveEffectiveVbtProfile(
          asVbtProfile(ex?.vbtProfile),
          asVbtProfile(vr?.vbtProfile),
        ),
        orderIndex: we.orderIndex,
        repMin: we.repMin,
        repMax: we.repMax,
        repTarget: we.repTarget,
        targetRpe: we.targetRpe,
        restSeconds: we.restSeconds,
        preExerciseFatigue: we.preExerciseFatigue,
        sets: setsByWoEx.get(we.id) ?? [],
      });
      exercisesByWorkout.set(we.workoutId, list);
    }

    return workoutRows.map((w) => ({
      id: w.id,
      templateId: w.templateId ?? null,
      title: w.title,
      status: w.status,
      scheduledFor: w.scheduledFor ?? null,
      startedAt: w.startedAt ? w.startedAt.toISOString() : null,
      endedAt: w.endedAt ? w.endedAt.toISOString() : null,
      sessionRpe: w.sessionRpe ?? null,
      notes: w.notes ?? null,
      autoClosed: w.autoClosed,
      sessionRpeEstimated: w.sessionRpeEstimated,
      exercises: exercisesByWorkout.get(w.id) ?? [],
    }));
  }

  function toWorkoutSummary(w: WorkoutDto): WorkoutSummaryDto {
    const muscles = new Set<string>();
    let totalWorkingSets = 0;
    for (const ex of w.exercises) {
      muscles.add(ex.primaryMuscle);
      for (const s of ex.sets) {
        if (s.setType !== "warmup") totalWorkingSets++;
      }
    }
    return {
      id: w.id,
      templateId: w.templateId,
      title: w.title,
      status: w.status,
      scheduledFor: w.scheduledFor,
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      sessionRpe: w.sessionRpe,
      notes: w.notes,
      autoClosed: w.autoClosed,
      sessionRpeEstimated: w.sessionRpeEstimated,
      exerciseCount: w.exercises.length,
      totalWorkingSets,
      muscles: Array.from(muscles),
    };
  }

  function computeWorkoutFatigueMap(
    instanceId: string,
    workoutId: string,
  ): Record<string, number> {
    const [hydrated] = hydrateWorkouts(instanceId, [
      requireOwnedWorkout(instanceId, workoutId),
    ]);
    if (!hydrated) return {};
    const completedSets: CompletedSessionSet[] = [];
    for (const ex of hydrated.exercises) {
      for (const s of ex.sets) {
        completedSets.push({
          primaryMuscle: ex.primaryMuscle,
          secondaryMuscles: ex.secondaryMuscles,
          setType: s.setType,
          rpe: s.rpe,
        });
      }
    }
    return calculateSessionFatigue(completedSets);
  }

  function findLastSessionOnVariant(
    instanceId: string,
    variantId: string,
    excludeWorkoutId?: string,
  ) {
    const rows = db
      .select({
        workout: workouts,
        workoutExercise: workoutExercises,
      })
      .from(workoutExercises)
      .innerJoin(workouts, eq(workoutExercises.workoutId, workouts.id))
      .where(
        and(
          eq(workouts.instanceId, instanceId),
          eq(workouts.status, "completed"),
          eq(workoutExercises.variantId, variantId),
          ...(excludeWorkoutId ? [ne(workouts.id, excludeWorkoutId)] : []),
        ),
      )
      .orderBy(desc(workouts.endedAt), desc(workouts.startedAt))
      .all();

    for (const entry of rows) {
      const sets = db
        .select()
        .from(workoutSets)
        .where(eq(workoutSets.workoutExerciseId, entry.workoutExercise.id))
        .all()
        .filter((s) => s.setType !== "warmup");
      if (sets.length === 0) continue;

      const avgWeightKg =
        sets.reduce((acc, s) => acc + s.weightKg, 0) / sets.length;
      const topReps = Math.max(...sets.map((s) => s.reps));
      const rpeSets = sets.filter((s) => s.rpe != null);
      const avgRpe =
        rpeSets.length > 0
          ? rpeSets.reduce((acc, s) => acc + (s.rpe ?? 8), 0) / rpeSets.length
          : entry.workoutExercise.targetRpe;

      return {
        avgWeightKg: Number(avgWeightKg.toFixed(2)),
        topReps,
        avgRpe: Number(avgRpe.toFixed(2)),
        repMin: entry.workoutExercise.repMin,
        repMax: entry.workoutExercise.repMax,
        repTarget: entry.workoutExercise.repTarget,
        targetRpe: entry.workoutExercise.targetRpe,
        preExerciseFatigue: entry.workoutExercise.preExerciseFatigue,
      };
    }

    return null;
  }

  function bestE1rmForVariant(variant: VariantRow): number | null {
    const profile = parseJson<Record<string, number> | null>(
      variant.rmProfileJson,
      null,
    );
    if (profile && typeof profile["1"] === "number" && profile["1"] > 0) {
      return profile["1"];
    }
    const sets = db
      .select({ e1rmKg: workoutSets.e1rmKg })
      .from(workoutSets)
      .innerJoin(
        workoutExercises,
        eq(workoutSets.workoutExerciseId, workoutExercises.id),
      )
      .innerJoin(workouts, eq(workoutExercises.workoutId, workouts.id))
      .where(
        and(
          eq(workouts.instanceId, variant.instanceId),
          eq(workoutExercises.variantId, variant.id),
          ne(workoutSets.setType, "warmup"),
        ),
      )
      .all();
    const max = sets.reduce(
      (best, s) => (s.e1rmKg && s.e1rmKg > best ? s.e1rmKg : best),
      0,
    );
    return max > 0 ? max : null;
  }

  // --- Public API ---

  function listExercises(
    instanceId: string,
    opts: {
      muscle?: string;
      includeArchived?: boolean;
      search?: string;
    } = {},
  ): ExerciseDto[] {
    ensureExercisesSeeded(instanceId, db, now());

    const conditions = [eq(exercises.instanceId, instanceId)];
    if (!opts.includeArchived) {
      conditions.push(eq(exercises.archived, false));
    }
    if (opts.muscle) {
      conditions.push(eq(exercises.primaryMuscle, opts.muscle));
    }

    let rows = db
      .select()
      .from(exercises)
      .where(and(...conditions))
      .orderBy(asc(exercises.primaryMuscle), asc(exercises.name))
      .all();

    if (opts.search?.trim()) {
      const q = opts.search.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.primaryMuscle.toLowerCase().includes(q),
      );
    }

    const variants = db
      .select()
      .from(exerciseVariants)
      .where(eq(exerciseVariants.instanceId, instanceId))
      .all();

    const byExercise = new Map<string, VariantRow[]>();
    for (const v of variants) {
      const list = byExercise.get(v.exerciseId) ?? [];
      list.push(v);
      byExercise.set(v.exerciseId, list);
    }

    return rows.map((row) => toExerciseDto(row, byExercise.get(row.id) ?? []));
  }

  function getExercise(instanceId: string, exerciseId: string): ExerciseDto {
    const row = requireOwnedExercise(instanceId, exerciseId);
    const variants = db
      .select()
      .from(exerciseVariants)
      .where(
        and(
          eq(exerciseVariants.instanceId, instanceId),
          eq(exerciseVariants.exerciseId, exerciseId),
        ),
      )
      .all();
    return toExerciseDto(row, variants);
  }

  function createExercise(
    instanceId: string,
    input: CreateExerciseRequest,
  ): ExerciseDto {
    const exerciseId = crypto.randomUUID();
    const variantId = crypto.randomUUID();
    const timestamp = now();
    const vbtProfile = normalizeVbtProfile(input.vbtProfile);

    db.transaction((tx) => {
      tx.insert(exercises)
        .values({
          id: exerciseId,
          instanceId,
          name: input.name.trim(),
          primaryMuscle: input.primaryMuscle.trim().toLowerCase(),
          secondaryMusclesJson: JSON.stringify(input.secondaryMuscles ?? []),
          equipment: input.equipment?.trim() || "barbell",
          defaultRepMin: input.defaultRepMin ?? 6,
          defaultRepMax: input.defaultRepMax ?? 10,
          defaultRepTarget: input.defaultRepTarget ?? 8,
          defaultTargetRpe: input.defaultTargetRpe ?? 8.0,
          loadIncrementKg: input.loadIncrementKg ?? 2.5,
          restSeconds: clampRestSeconds(input.restSeconds),
          vbtProfile,
          archived: false,
        })
        .run();

      tx.insert(exerciseVariants)
        .values({
          id: variantId,
          instanceId,
          exerciseId,
          name: input.defaultVariantName?.trim() || "Standard",
          isDefault: true,
          leverageFactor: 1.0,
          repMin: input.defaultRepMin ?? 6,
          repMax: input.defaultRepMax ?? 10,
          repTarget: input.defaultRepTarget ?? 8,
          targetLoadKg: null,
          rmProfileJson: null,
          updatedAt: timestamp,
        })
        .run();
    });

    return getExercise(instanceId, exerciseId);
  }

  function updateExercise(
    instanceId: string,
    exerciseId: string,
    patch: UpdateExerciseRequest,
  ): ExerciseDto {
    requireOwnedExercise(instanceId, exerciseId);

    const updates: Partial<typeof exercises.$inferInsert> = {};
    if (patch.name !== undefined) updates.name = patch.name.trim();
    if (patch.primaryMuscle !== undefined) {
      updates.primaryMuscle = patch.primaryMuscle.trim().toLowerCase();
    }
    if (patch.secondaryMuscles !== undefined) {
      updates.secondaryMusclesJson = JSON.stringify(patch.secondaryMuscles);
    }
    if (patch.equipment !== undefined) updates.equipment = patch.equipment.trim();
    if (patch.defaultRepMin !== undefined) updates.defaultRepMin = patch.defaultRepMin;
    if (patch.defaultRepMax !== undefined) updates.defaultRepMax = patch.defaultRepMax;
    if (patch.defaultRepTarget !== undefined) {
      updates.defaultRepTarget = patch.defaultRepTarget;
    }
    if (patch.defaultTargetRpe !== undefined) {
      updates.defaultTargetRpe = patch.defaultTargetRpe;
    }
    if (patch.loadIncrementKg !== undefined) {
      updates.loadIncrementKg = patch.loadIncrementKg;
    }
    if (patch.restSeconds !== undefined) {
      updates.restSeconds = clampRestSeconds(patch.restSeconds);
    }
    if (patch.vbtProfile !== undefined) {
      updates.vbtProfile = normalizeVbtProfile(patch.vbtProfile);
    }
    if (patch.archived !== undefined) updates.archived = patch.archived;

    if (Object.keys(updates).length > 0) {
      db.update(exercises)
        .set(updates)
        .where(and(eq(exercises.id, exerciseId), eq(exercises.instanceId, instanceId)))
        .run();
    }

    return getExercise(instanceId, exerciseId);
  }

  function createVariant(
    instanceId: string,
    exerciseId: string,
    input: CreateVariantRequest,
  ): ExerciseVariantDto {
    const ex = requireOwnedExercise(instanceId, exerciseId);
    const variantId = crypto.randomUUID();
    const timestamp = now();
    const vbtProfile = normalizeVbtProfile(input.vbtProfile);

    if (input.isDefault) {
      db.update(exerciseVariants)
        .set({ isDefault: false, updatedAt: timestamp })
        .where(
          and(
            eq(exerciseVariants.instanceId, instanceId),
            eq(exerciseVariants.exerciseId, exerciseId),
          ),
        )
        .run();
    }

    const [inserted] = db
      .insert(exerciseVariants)
      .values({
        id: variantId,
        instanceId,
        exerciseId,
        name: input.name.trim(),
        isDefault: input.isDefault ?? false,
        leverageFactor: input.leverageFactor ?? 1.0,
        repMin: input.repMin ?? ex.defaultRepMin,
        repMax: input.repMax ?? ex.defaultRepMax,
        repTarget: input.repTarget ?? ex.defaultRepTarget,
        targetLoadKg: input.targetLoadKg ?? null,
        rmProfileJson: null,
        vbtProfile,
        updatedAt: timestamp,
      })
      .returning()
      .all();

    return toVariantDto(inserted);
  }

  function listTemplates(instanceId: string): WorkoutTemplateDto[] {
    const rows = db
      .select()
      .from(workoutTemplates)
      .where(eq(workoutTemplates.instanceId, instanceId))
      .orderBy(desc(workoutTemplates.updatedAt))
      .all();
    return rows.map(toTemplateDto);
  }

  function getTemplate(instanceId: string, templateId: string): WorkoutTemplateDto {
    return toTemplateDto(requireOwnedTemplate(instanceId, templateId));
  }

  /**
   * Elimina un template della scheda.
   *
   * Scelta di prodotto (documentata perché è l'unica parte opinabile): i workout già
   * programmati (o avviati/completati) che citavano il template **restano**. La FK
   * `workouts.template_id` è `ON DELETE SET NULL`: la sessione in calendario perde solo il
   * collegamento alla scheda, non la sua esistenza. Cancellare la scheda non deve far
   * sparire di nascosto una sessione che l'utente vede in «Programmati» (o peggio dallo
   * storico). Il conteggio di quelli rimasti torna al chiamante, così l'agente può dirlo.
   */
  function deleteTemplate(
    instanceId: string,
    templateId: string,
  ): { templateId: string; name: string; keptPlannedWorkouts: number } {
    const template = requireOwnedTemplate(instanceId, templateId);
    const linked = db
      .select({ id: workouts.id })
      .from(workouts)
      .where(
        and(
          eq(workouts.instanceId, instanceId),
          eq(workouts.templateId, templateId),
        ),
      )
      .all();

    db.delete(workoutTemplates)
      .where(
        and(
          eq(workoutTemplates.id, templateId),
          eq(workoutTemplates.instanceId, instanceId),
        ),
      )
      .run();

    return {
      templateId: template.id,
      name: template.name,
      keptPlannedWorkouts: linked.length,
    };
  }

  /**
   * Sincrono (sicuro dentro db.transaction HITL): crea/aggiorna un template
   * verificando la proprietà di ogni exerciseId/variantId, e opzionalmente programma una sessione.
   */
  function upsertTemplateSync(
    instanceId: string,
    input: GymTemplatePayload,
  ): { template: WorkoutTemplateDto; scheduledWorkout: WorkoutDto | null } {
    const normalizedItems: WorkoutTemplateItem[] = input.items.map((item, idx) => {
      const ex = requireOwnedExercise(instanceId, item.exerciseId);
      const variant = resolveOwnedVariantForExercise(
        instanceId,
        ex.id,
        item.variantId,
      );
      return {
        exerciseId: ex.id,
        exerciseName: ex.name,
        variantId: variant.id,
        variantName: variant.name,
        orderIndex: item.orderIndex ?? idx,
        repMin: item.repMin,
        repMax: item.repMax,
        repTarget: item.repTarget,
        targetRpe: item.targetRpe,
        targetSets: item.targetSets ?? 3,
      };
    });

    const timestamp = now();
    let templateId: string;

    if (input.mode === "update") {
      if (!input.templateId) {
        throw new AppError("NOT_FOUND", "Template workout non trovato", 404);
      }
      requireOwnedTemplate(instanceId, input.templateId);
      templateId = input.templateId;

      db.update(workoutTemplates)
        .set({
          name: input.name.trim(),
          itemsJson: JSON.stringify(normalizedItems),
          notes: input.notes ?? null,
          updatedAt: timestamp,
        })
        .where(
          and(
            eq(workoutTemplates.id, templateId),
            eq(workoutTemplates.instanceId, instanceId),
          ),
        )
        .run();
    } else {
      templateId = crypto.randomUUID();
      db.insert(workoutTemplates)
        .values({
          id: templateId,
          instanceId,
          name: input.name.trim(),
          itemsJson: JSON.stringify(normalizedItems),
          notes: input.notes ?? null,
          updatedAt: timestamp,
        })
        .run();
    }

    const template = getTemplate(instanceId, templateId);
    let scheduledWorkout: WorkoutDto | null = null;

    if (input.scheduleWorkout?.scheduledFor) {
      scheduledWorkout = startOrCreateWorkoutSync(instanceId, {
        templateId,
        title: input.scheduleWorkout.title?.trim() || input.name.trim(),
        status: "planned",
        scheduledFor: input.scheduleWorkout.scheduledFor,
        notes: input.notes ?? null,
      });
    }

    return { template, scheduledWorkout };
  }

  /** Sincrono (sicuro dentro db.transaction HITL): applica tuning/deload su una variante. */
  function tuneExerciseSync(
    instanceId: string,
    input: GymExerciseTuningPayload,
  ): ExerciseVariantDto {
    const ex = requireOwnedExercise(instanceId, input.exerciseId);
    const variant = requireOwnedVariant(instanceId, input.variantId, ex.id);
    const timestamp = now();

    const nextTargetLoadKg =
      input.targetLoadKg === undefined
        ? variant.targetLoadKg
        : input.targetLoadKg === null
          ? null
          : roundToIncrement(input.targetLoadKg, ex.loadIncrementKg);

    const [updated] = db
      .update(exerciseVariants)
      .set({
        repMin: input.repMin ?? variant.repMin,
        repMax: input.repMax ?? variant.repMax,
        repTarget: input.repTarget ?? variant.repTarget,
        targetLoadKg: nextTargetLoadKg,
        updatedAt: timestamp,
      })
      .where(
        and(
          eq(exerciseVariants.id, variant.id),
          eq(exerciseVariants.instanceId, instanceId),
        ),
      )
      .returning()
      .all();

    if (
      input.targetRpe !== undefined ||
      (variant.isDefault &&
        (input.repMin !== undefined ||
          input.repMax !== undefined ||
          input.repTarget !== undefined))
    ) {
      db.update(exercises)
        .set({
          ...(input.targetRpe !== undefined
            ? { defaultTargetRpe: input.targetRpe }
            : {}),
          ...(variant.isDefault && input.repMin !== undefined
            ? { defaultRepMin: input.repMin }
            : {}),
          ...(variant.isDefault && input.repMax !== undefined
            ? { defaultRepMax: input.repMax }
            : {}),
          ...(variant.isDefault && input.repTarget !== undefined
            ? { defaultRepTarget: input.repTarget }
            : {}),
        })
        .where(and(eq(exercises.id, ex.id), eq(exercises.instanceId, instanceId)))
        .run();
    }

    return toVariantDto(updated);
  }

  function listWorkouts(
    instanceId: string,
    opts: {
      status?: WorkoutStatus;
      fromDate?: string;
      toDate?: string;
      limit?: number;
    } = {},
  ): WorkoutSummaryDto[] {
    const conditions = [eq(workouts.instanceId, instanceId)];
    if (opts.status) {
      conditions.push(eq(workouts.status, opts.status));
    }
    const rows = db
      .select()
      .from(workouts)
      .where(and(...conditions))
      .orderBy(desc(workouts.startedAt), desc(workouts.scheduledFor))
      .all();

    const hydrated = hydrateWorkouts(instanceId, rows).filter((w) => {
      const dateStr = w.scheduledFor ?? (w.startedAt ? w.startedAt.slice(0, 10) : null);
      if (opts.fromDate && dateStr && dateStr < opts.fromDate) return false;
      if (opts.toDate && dateStr && dateStr > opts.toDate) return false;
      return true;
    });

    const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
    return hydrated.slice(0, limit).map(toWorkoutSummary);
  }

  function getWorkout(instanceId: string, workoutId: string): WorkoutDto {
    const row = requireOwnedWorkout(instanceId, workoutId);
    return hydrateWorkouts(instanceId, [row])[0]!;
  }

  function getActiveWorkout(instanceId: string): WorkoutDto | null {
    const row = db
      .select()
      .from(workouts)
      .where(and(eq(workouts.instanceId, instanceId), eq(workouts.status, "active")))
      .orderBy(desc(workouts.startedAt))
      .get();
    if (!row) return null;
    return hydrateWorkouts(instanceId, [row])[0]!;
  }

  function getTodaySchedule(
    instanceId: string,
    dateIso = toIsoDate(now()),
  ): TodayScheduleDto {
    const allRows = db
      .select()
      .from(workouts)
      .where(eq(workouts.instanceId, instanceId))
      .all();

    const todayRows = allRows.filter((w) => {
      if (w.scheduledFor === dateIso) return true;
      if (w.startedAt && toIsoDate(w.startedAt) === dateIso) return true;
      return false;
    });

    const summaries = hydrateWorkouts(instanceId, todayRows).map(toWorkoutSummary);
    const muscleGroups = Array.from(
      new Set(summaries.flatMap((s) => s.muscles)),
    );

    return {
      date: dateIso,
      isTrainingDay: summaries.length > 0,
      workouts: summaries,
      muscleGroups,
    };
  }

  function startOrCreateWorkoutSync(
    instanceId: string,
    input: CreateWorkoutRequest = {},
  ): WorkoutDto {
    const status = input.status ?? "active";
    const workoutId = crypto.randomUUID();
    const timestamp = now();

    // Ticket 235: se c'è una sessione rimasta aperta oltre 4 ore, si chiude prima di
    // aprirne un'altra (una sola attiva per istanza). La stima dell'agente la fa il
    // battito del plugin, che la trova già chiusa e non la tocca.
    if (status === "active") {
      closeStaleActiveWorkouts(db, instanceId, timestamp);
    }

    let title = input.title?.trim() || "Allenamento";
    let templateId: string | null = null;
    const itemsToInsert: Array<{
      exerciseId: string;
      variantId: string;
      orderIndex: number;
      repMin: number;
      repMax: number;
      repTarget: number;
      targetRpe: number;
      restSeconds: number;
    }> = [];

    if (input.templateId) {
      const tpl = requireOwnedTemplate(instanceId, input.templateId);
      templateId = tpl.id;
      if (!input.title?.trim()) title = tpl.name;
      const items = parseJson<WorkoutTemplateItem[]>(tpl.itemsJson, []);
      items.forEach((item, idx) => {
        const ex = requireOwnedExercise(instanceId, item.exerciseId);
        const vr = resolveOwnedVariantForExercise(instanceId, ex.id, item.variantId);
        itemsToInsert.push({
          exerciseId: ex.id,
          variantId: vr.id,
          orderIndex: item.orderIndex ?? idx,
          repMin: item.repMin ?? ex.defaultRepMin,
          repMax: item.repMax ?? ex.defaultRepMax,
          repTarget: item.repTarget ?? ex.defaultRepTarget,
          targetRpe: item.targetRpe ?? ex.defaultTargetRpe,
          restSeconds: ex.restSeconds,
        });
      });
    } else if (input.cloneFromWorkoutId) {
      const source = getWorkout(instanceId, input.cloneFromWorkoutId);
      if (!input.title?.trim()) title = source.title;
      templateId = source.templateId;
      source.exercises.forEach((ex, idx) => {
        requireOwnedExercise(instanceId, ex.exerciseId);
        requireOwnedVariant(instanceId, ex.variantId, ex.exerciseId);
        itemsToInsert.push({
          exerciseId: ex.exerciseId,
          variantId: ex.variantId,
          orderIndex: idx,
          repMin: ex.repMin,
          repMax: ex.repMax,
          repTarget: ex.repTarget,
          targetRpe: ex.targetRpe,
          restSeconds: ex.restSeconds,
        });
      });
    }

    db.insert(workouts)
      .values({
        id: workoutId,
        instanceId,
        templateId,
        title,
        status,
        scheduledFor:
          input.scheduledFor ??
          (status === "active" ? toIsoDate(timestamp) : null),
        startedAt: status === "active" ? timestamp : null,
        endedAt: null,
        sessionRpe: null,
        notes: input.notes ?? null,
      })
      .run();

    for (const item of itemsToInsert) {
      db.insert(workoutExercises)
        .values({
          id: crypto.randomUUID(),
          // Moderazione Q14/ticket 136: `user_id` è NOT NULL e le FK composite
          // (workout_id, exercise_id, variant_id, user_id) lo legano al padre.
          instanceId,
          workoutId,
          exerciseId: item.exerciseId,
          variantId: item.variantId,
          orderIndex: item.orderIndex,
          repMin: item.repMin,
          repMax: item.repMax,
          repTarget: item.repTarget,
          targetRpe: item.targetRpe,
          restSeconds: item.restSeconds,
          preExerciseFatigue: 0,
        })
        .run();
    }

    return getWorkout(instanceId, workoutId);
  }

  function startPlannedWorkout(instanceId: string, workoutId: string): WorkoutDto {
    const existing = requireOwnedWorkout(instanceId, workoutId);
    if (existing.status === "completed") {
      throw new AppError(
        "VALIDATION",
        "Allenamento già completato: clonalo per avviarlo di nuovo",
        400,
      );
    }
    if (existing.status === "planned") {
      db.update(workouts)
        .set({
          status: "active",
          startedAt: existing.startedAt ?? now(),
        })
        .where(and(eq(workouts.id, workoutId), eq(workouts.instanceId, instanceId)))
        .run();
    }
    return getWorkout(instanceId, workoutId);
  }

/**
   * La stima dell'agente su una sessione chiusa in automatico (ticket 235): RPE di sessione
   * (0,5), durata (endedAt) e nota. Scrittura diretta: l'utente correggge in chat, e
   * l'agente riscrive.
   */
  function setSessionEstimate(
    instanceId: string,
    workoutId: string,
    input: {
      sessionRpe?: number | null;
      endedAt?: string | null;
      notes?: string | null;
    },
  ): WorkoutDto {
    const existing = requireOwnedWorkout(instanceId, workoutId);
    if (
      input.sessionRpe !== undefined &&
      input.sessionRpe !== null &&
      (!Number.isFinite(input.sessionRpe) ||
        input.sessionRpe < 1 ||
        input.sessionRpe > 10 ||
        Math.round(input.sessionRpe * 2) !== input.sessionRpe * 2)
    ) {
      throw new AppError(
        "VALIDATION",
        "sessionRpe deve essere fra 1 e 10 a passi di 0,5",
        400,
      );
    }
    const updates: Partial<typeof workouts.$inferInsert> = {};
    if (input.sessionRpe !== undefined) {
      updates.sessionRpe = input.sessionRpe;
      updates.sessionRpeEstimated = input.sessionRpe !== null;
    }
    if (input.endedAt !== undefined && input.endedAt !== null) {
      const parsed = new Date(input.endedAt);
      if (Number.isNaN(parsed.getTime())) {
        throw new AppError("VALIDATION", "endedAt non è una data valida", 400);
      }
      updates.endedAt = parsed;
    }
    if (input.notes !== undefined) updates.notes = input.notes;
    if (Object.keys(updates).length > 0) {
      db.update(workouts)
        .set(updates)
        .where(and(eq(workouts.id, existing.id), eq(workouts.instanceId, instanceId)))
        .run();
    }
    return getWorkout(instanceId, workoutId);
  }

    function cancelOrDeleteWorkout(instanceId: string, workoutId: string): boolean {
    requireOwnedWorkout(instanceId, workoutId);
    const deleted = db
      .delete(workouts)
      .where(and(eq(workouts.id, workoutId), eq(workouts.instanceId, instanceId)))
      .returning({ id: workouts.id })
      .all();
    return deleted.length > 0;
  }

  function completeWorkout(
    instanceId: string,
    workoutId: string,
    input: CompleteWorkoutRequest = {},
  ): WorkoutDto {
    // Ticket 234: RPE di sessione a passi di 0,5 fra 1 e 10 (o assente).
    if (input.sessionRpe !== undefined && input.sessionRpe !== null) {
      const rpe = input.sessionRpe;
      if (
        !Number.isFinite(rpe) ||
        rpe < 1 ||
        rpe > 10 ||
        Math.round(rpe * 2) !== rpe * 2
      ) {
        throw new AppError(
          "VALIDATION",
          "sessionRpe deve essere fra 1 e 10 a passi di 0,5",
          400,
        );
      }
    }
    const existing = requireOwnedWorkout(instanceId, workoutId);
    const timestamp = now();

    db.update(workouts)
      .set({
        status: "completed",
        startedAt: existing.startedAt ?? timestamp,
        endedAt: timestamp,
        ...(input.sessionRpe !== undefined ? { sessionRpe: input.sessionRpe } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      })
      .where(and(eq(workouts.id, workoutId), eq(workouts.instanceId, instanceId)))
      .run();

    const completed = getWorkout(instanceId, workoutId);

    for (const ex of completed.exercises) {
      const workingSets = ex.sets.filter((s) => s.setType !== "warmup");
      if (workingSets.length === 0) continue;

      const bestE1rm = Math.max(
        ...workingSets.map(
          (s) => s.e1rmKg ?? estimateE1RM(s.weightKg, s.reps, s.rpe ?? 10),
        ),
      );
      if (bestE1rm <= 0) continue;

      const variant = requireOwnedVariant(instanceId, ex.variantId, ex.exerciseId);
      const currentRm = parseJson<Record<string, number> | null>(
        variant.rmProfileJson,
        null,
      );
      const current1Rm = currentRm?.["1"] ?? 0;

      if (!currentRm || bestE1rm >= current1Rm) {
        const rmTable = build1to10RMTable(bestE1rm, ex.loadIncrementKg);
        db.update(exerciseVariants)
          .set({
            rmProfileJson: JSON.stringify(rmTable),
            updatedAt: timestamp,
          })
          .where(
            and(
              eq(exerciseVariants.id, variant.id),
              eq(exerciseVariants.instanceId, instanceId),
            ),
          )
          .run();
      }
    }

    return completed;
  }

  function getSuggestedLoad(
    instanceId: string,
    input: {
      exerciseId: string;
      variantId?: string;
      workoutId?: string;
      repMin?: number;
      repMax?: number;
      repTarget?: number;
      targetRpe?: number;
    },
  ): LoadSuggestionDto {
    const ex = requireOwnedExercise(instanceId, input.exerciseId);
    const variant = resolveOwnedVariantForExercise(
      instanceId,
      ex.id,
      input.variantId,
    );

    const fatigueMap = input.workoutId
      ? computeWorkoutFatigueMap(instanceId, input.workoutId)
      : {};
    const currentMuscleFatigue = fatigueMap[ex.primaryMuscle] ?? 0;

    const repMin = input.repMin ?? variant.repMin ?? ex.defaultRepMin;
    const repMax = input.repMax ?? variant.repMax ?? ex.defaultRepMax;
    const repTarget = input.repTarget ?? variant.repTarget ?? ex.defaultRepTarget;
    const targetRpe = input.targetRpe ?? ex.defaultTargetRpe;

    const lastSession = findLastSessionOnVariant(
      instanceId,
      variant.id,
      input.workoutId,
    );

    let baseVariantReference: { leverageFactor: number; e1rmKg: number } | null =
      null;
    if (!lastSession && !variant.isDefault) {
      const defaultVar = db
        .select()
        .from(exerciseVariants)
        .where(
          and(
            eq(exerciseVariants.instanceId, instanceId),
            eq(exerciseVariants.exerciseId, ex.id),
            eq(exerciseVariants.isDefault, true),
          ),
        )
        .get();
      if (defaultVar) {
        const baseE1rm = bestE1rmForVariant(defaultVar);
        if (baseE1rm) {
          baseVariantReference = {
            leverageFactor: defaultVar.leverageFactor,
            e1rmKg: baseE1rm,
          };
        }
      }
    }

    return suggestInitialLoad({
      loadIncrementKg: ex.loadIncrementKg,
      currentRepRange: { min: repMin, max: repMax, target: repTarget },
      currentTargetRpe: targetRpe,
      currentVariant: {
        id: variant.id,
        leverageFactor: variant.leverageFactor,
        targetLoadKg: variant.targetLoadKg ?? null,
        e1rmKg: bestE1rmForVariant(variant),
      },
      currentMuscleFatigue,
      lastSessionOnVariant: lastSession,
      baseVariantReference,
    });
  }

  function addExerciseToWorkout(
    instanceId: string,
    workoutId: string,
    input: AddWorkoutExerciseRequest,
  ): { workoutExercise: WorkoutExerciseDto; loadSuggestion: LoadSuggestionDto } {
    requireOwnedWorkout(instanceId, workoutId);
    const ex = requireOwnedExercise(instanceId, input.exerciseId);
    const variant = resolveOwnedVariantForExercise(
      instanceId,
      ex.id,
      input.variantId,
    );

    const fatigueMap = computeWorkoutFatigueMap(instanceId, workoutId);
    const preExerciseFatigue = fatigueMap[ex.primaryMuscle] ?? 0;

    const existingCount = db
      .select({ id: workoutExercises.id })
      .from(workoutExercises)
      .where(eq(workoutExercises.workoutId, workoutId))
      .all().length;

    const repMin = input.repMin ?? variant.repMin ?? ex.defaultRepMin;
    const repMax = input.repMax ?? variant.repMax ?? ex.defaultRepMax;
    const repTarget = input.repTarget ?? variant.repTarget ?? ex.defaultRepTarget;
    const targetRpe = input.targetRpe ?? ex.defaultTargetRpe;

    const loadSuggestion = getSuggestedLoad(instanceId, {
      exerciseId: ex.id,
      variantId: variant.id,
      workoutId,
      repMin,
      repMax,
      repTarget,
      targetRpe,
    });

    const woExId = crypto.randomUUID();
    db.insert(workoutExercises)
      .values({
        id: woExId,
        instanceId,
        workoutId,
        exerciseId: ex.id,
        variantId: variant.id,
        orderIndex: input.orderIndex ?? existingCount,
        repMin,
        repMax,
        repTarget,
        targetRpe,
        restSeconds: ex.restSeconds,
        preExerciseFatigue,
      })
      .run();

    const updatedWorkout = getWorkout(instanceId, workoutId);
    const workoutExercise = updatedWorkout.exercises.find(
      (item) => item.id === woExId,
    )!;

    return { workoutExercise, loadSuggestion };
  }

  /**
   * Registra una serie verificando proprietà di workoutId, workoutExerciseId, exerciseId e variantId (G-37).
   */
  function logSet(
    instanceId: string,
    input: LogSetRequest & { workoutId?: string },
  ): LogSetResponse {
    if (input.workoutId) {
      requireOwnedWorkout(instanceId, input.workoutId);
    }
    if (input.exerciseId) {
      requireOwnedExercise(instanceId, input.exerciseId);
    }
    if (input.variantId) {
      requireOwnedVariant(instanceId, input.variantId, input.exerciseId);
    }

    let woEx: WorkoutExerciseRow;
    if (input.workoutExerciseId) {
      const owned = requireOwnedWorkoutExercise(instanceId, input.workoutExerciseId);
      if (input.workoutId && owned.row.workoutId !== input.workoutId) {
        throw new AppError(
          "NOT_FOUND",
          "Esercizio della sessione non trovato",
          404,
        );
      }
      if (input.exerciseId && owned.row.exerciseId !== input.exerciseId) {
        throw new AppError(
          "NOT_FOUND",
          "Esercizio della sessione non trovato",
          404,
        );
      }
      if (input.variantId && owned.row.variantId !== input.variantId) {
        throw new AppError(
          "NOT_FOUND",
          "Variante della sessione non trovata",
          404,
        );
      }
      woEx = owned.row;
    } else {
      if (!input.workoutId || !input.exerciseId) {
        throw new AppError(
          "VALIDATION",
          "Serve workoutExerciseId oppure coppia (workoutId, exerciseId)",
          400,
        );
      }
      const ex = requireOwnedExercise(instanceId, input.exerciseId);
      const variant = resolveOwnedVariantForExercise(
        instanceId,
        ex.id,
        input.variantId,
      );

      const existing = db
        .select()
        .from(workoutExercises)
        .where(
          and(
            eq(workoutExercises.workoutId, input.workoutId),
            eq(workoutExercises.exerciseId, ex.id),
            eq(workoutExercises.variantId, variant.id),
          ),
        )
        .get();

      if (existing) {
        woEx = existing;
      } else {
        const added = addExerciseToWorkout(instanceId, input.workoutId, {
          exerciseId: ex.id,
          variantId: variant.id,
        });
        woEx = db
          .select()
          .from(workoutExercises)
          .where(eq(workoutExercises.id, added.workoutExercise.id))
          .get()!;
      }
    }

    const ex = requireOwnedExercise(instanceId, woEx.exerciseId);
    const existingSets = db
      .select()
      .from(workoutSets)
      .where(eq(workoutSets.workoutExerciseId, woEx.id))
      .all();

    const setType: SetType = input.setType ?? "working";
    const e1rmKg =
      setType === "warmup"
        ? null
        : estimateE1RM(input.weightKg, input.reps, input.rpe ?? 10);

    // Ticket 254: validazione completa di `vbtCaptureId` (istanza, stesso workout_exercise,
    // fase `result`, non già collegata).
    const vbtCaptureId = input.vbtCaptureId ?? null;
    if (vbtCaptureId !== null) {
      const capture = db
        .select({
          id: vbtCaptures.id,
          workoutExerciseId: vbtCaptures.workoutExerciseId,
          phase: vbtCaptures.phase,
        })
        .from(vbtCaptures)
        .where(
          and(
            eq(vbtCaptures.id, vbtCaptureId),
            eq(vbtCaptures.instanceId, instanceId),
          ),
        )
        .get();
      if (!capture) {
        throw new AppError("NOT_FOUND", "Cattura VBT non trovata", 404);
      }
      if (capture.workoutExerciseId !== woEx.id) {
        throw new AppError(
          "VALIDATION",
          "La cattura VBT non appartiene a questo esercizio della sessione",
          400,
        );
      }
      if (capture.phase !== "result") {
        throw new AppError(
          "VALIDATION",
          "La cattura VBT non è ancora completata",
          409,
        );
      }
      const alreadyLinked = db
        .select({ id: workoutSets.id })
        .from(workoutSets)
        .where(eq(workoutSets.vbtCaptureId, vbtCaptureId))
        .get();
      if (alreadyLinked) {
        throw new AppError(
          "VALIDATION",
          "Cattura VBT già collegata a un'altra serie",
          409,
        );
      }
    }

    const [inserted] = db
      .insert(workoutSets)
      .values({
        id: crypto.randomUUID(),
        workoutExerciseId: woEx.id,
        setNumber: existingSets.length + 1,
        setType,
        weightKg: input.weightKg,
        reps: input.reps,
        rpe: input.rpe ?? null,
        e1rmKg,
        vbtCaptureId,
        createdAt: now(),
      })
      .returning()
      .all();

    const vbtSummary =
      inserted.vbtCaptureId !== null
        ? (loadVbtSummariesForCaptures(instanceId, [inserted.vbtCaptureId]).get(
            inserted.vbtCaptureId,
          ) ?? null)
        : null;

    const nextSetSuggestion =
      setType !== "warmup" && input.rpe != null
        ? suggestNextSetLoad({
            lastWeightKg: input.weightKg,
            lastReps: input.reps,
            lastRpe: input.rpe,
            repMin: woEx.repMin,
            repMax: woEx.repMax,
            targetRpe: woEx.targetRpe,
            loadIncrementKg: ex.loadIncrementKg,
          })
        : null;

    return {
      set: toSetDto(inserted, vbtSummary),
      workoutExerciseId: woEx.id,
      nextSetSuggestion,
    };
  }

  function deleteSet(instanceId: string, setId: string): boolean {
    const joined = db
      .select({ setRow: workoutSets })
      .from(workoutSets)
      .innerJoin(
        workoutExercises,
        eq(workoutSets.workoutExerciseId, workoutExercises.id),
      )
      .innerJoin(workouts, eq(workoutExercises.workoutId, workouts.id))
      .where(and(eq(workoutSets.id, setId), eq(workouts.instanceId, instanceId)))
      .get();

    if (!joined) {
      throw new AppError("NOT_FOUND", "Serie non trovata", 404);
    }

    const deleted = db
      .delete(workoutSets)
      .where(eq(workoutSets.id, setId))
      .returning({ id: workoutSets.id })
      .all();
    return deleted.length > 0;
  }

  function getHistory(
    instanceId: string,
    opts: {
      exerciseId?: string;
      muscle?: string;
      limit?: number;
      days?: number;
    } = {},
  ): WorkoutDto[] {
    if (opts.exerciseId) {
      requireOwnedExercise(instanceId, opts.exerciseId);
    }

    const rows = db
      .select()
      .from(workouts)
      .where(
        and(eq(workouts.instanceId, instanceId), eq(workouts.status, "completed")),
      )
      .orderBy(desc(workouts.endedAt), desc(workouts.startedAt))
      .all();

    const cutoffIso =
      opts.days && opts.days > 0
        ? toIsoDate(
            new Date(now().getTime() - opts.days * 24 * 60 * 60 * 1000),
          )
        : null;

    const hydrated = hydrateWorkouts(instanceId, rows).filter((w) => {
      if (cutoffIso) {
        const d = w.endedAt?.slice(0, 10) ?? w.startedAt?.slice(0, 10) ?? w.scheduledFor;
        if (d && d < cutoffIso) return false;
      }
      if (opts.exerciseId) {
        const hasEx = w.exercises.some((e) => e.exerciseId === opts.exerciseId);
        if (!hasEx) return false;
      }
      if (opts.muscle) {
        const m = opts.muscle.toLowerCase();
        const hasMuscle = w.exercises.some((e) => e.primaryMuscle === m);
        if (!hasMuscle) return false;
      }
      return true;
    });

    const limit = Math.max(1, Math.min(100, opts.limit ?? 20));
    return hydrated.slice(0, limit);
  }

  function getMetrics(
    instanceId: string,
    opts: {
      exerciseId?: string;
      muscle?: string;
      windowDays?: number;
      referenceDate?: string;
    } = {},
  ): GymMetricsSummaryDto {
    if (opts.exerciseId) {
      requireOwnedExercise(instanceId, opts.exerciseId);
    }

    const windowDays = opts.windowDays ?? 42;
    const referenceDate = opts.referenceDate ?? toIsoDate(now());
    const cutoffMs =
      Date.parse(`${referenceDate}T23:59:59Z`) -
      windowDays * 24 * 60 * 60 * 1000;
    const cutoffIso = toIsoDate(new Date(cutoffMs));

    const completedRows = db
      .select()
      .from(workouts)
      .where(
        and(eq(workouts.instanceId, instanceId), eq(workouts.status, "completed")),
      )
      .all();

    const hydrated = hydrateWorkouts(instanceId, completedRows);
    const snapshotsByVariant = new Map<
      string,
      {
        exerciseId: string;
        exerciseName: string;
        primaryMuscle: string;
        loadIncrementKg: number;
        variantId: string;
        variantName: string;
        sessions: ExerciseSessionSnapshot[];
      }
    >();

    const acwrSetsByMuscle = new Map<string, HistoricalSetEntry[]>();

    for (let i = 0; i < hydrated.length; i++) {
      const w = hydrated[i]!;
      const rawRow = completedRows[i]!;
      const sessionDate = workoutDateIso(rawRow);

      for (const ex of w.exercises) {
        if (opts.exerciseId && ex.exerciseId !== opts.exerciseId) continue;
        if (opts.muscle && ex.primaryMuscle !== opts.muscle.toLowerCase()) continue;

        for (const s of ex.sets) {
          const histList = acwrSetsByMuscle.get(ex.primaryMuscle) ?? [];
          histList.push({
            date: sessionDate,
            rpe: s.rpe,
            setType: s.setType,
          });
          acwrSetsByMuscle.set(ex.primaryMuscle, histList);
        }

        if (sessionDate < cutoffIso) continue;
        const workingSets = ex.sets.filter((s) => s.setType !== "warmup");
        if (workingSets.length === 0) continue;

        const bestE1rmKg = Math.max(
          ...workingSets.map(
            (s) => s.e1rmKg ?? estimateE1RM(s.weightKg, s.reps, s.rpe ?? 10),
          ),
        );
        const rpeSets = workingSets.filter((s) => s.rpe != null);
        const avgRpe =
          rpeSets.length > 0
            ? Number(
                (
                  rpeSets.reduce((acc, s) => acc + (s.rpe ?? 8), 0) /
                  rpeSets.length
                ).toFixed(2),
              )
            : ex.targetRpe;

        const key = `${ex.exerciseId}:${ex.variantId}`;
        const bucket = snapshotsByVariant.get(key) ?? {
          exerciseId: ex.exerciseId,
          exerciseName: ex.exerciseName,
          primaryMuscle: ex.primaryMuscle,
          loadIncrementKg: ex.loadIncrementKg,
          variantId: ex.variantId,
          variantName: ex.variantName,
          sessions: [],
        };
        bucket.sessions.push({
          date: sessionDate,
          bestE1rmKg,
          avgRpe,
          workingSets: workingSets.length,
        });
        snapshotsByVariant.set(key, bucket);
      }
    }

    const exercisesMetrics: ExerciseMetricsDto[] = [];
    for (const bucket of snapshotsByVariant.values()) {
      const m = computeExerciseMetrics(bucket.sessions);
      exercisesMetrics.push({
        exerciseId: bucket.exerciseId,
        exerciseName: bucket.exerciseName,
        primaryMuscle: bucket.primaryMuscle,
        variantId: bucket.variantId,
        variantName: bucket.variantName,
        latestE1rmKg: m.latestE1rmKg,
        progressionPctPer30Days: m.progressionPctPer30Days,
        stalled: m.stalled,
        stallSeverity: m.stallSeverity,
        stallReason: m.stallReason,
        rmTable: m.latestE1rmKg
          ? build1to10RMTable(m.latestE1rmKg, bucket.loadIncrementKg)
          : null,
      });
    }

    const muscleGroups: MuscleAcwrDto[] = [];
    for (const [muscle, setsHistory] of acwrSetsByMuscle.entries()) {
      const res = computeMuscleACWR(setsHistory, referenceDate);
      muscleGroups.push({
        muscle,
        acuteLoad7d: res.acuteLoad7d,
        chronicWeeklyLoad28d: res.chronicWeeklyLoad28d,
        acwr: res.acwr,
        status: res.status,
      });
    }

    return {
      windowDays,
      exercises: exercisesMetrics,
      muscleGroups,
    };
  }

  return {
    withTx,
    listExercises,
    getExercise,
    createExercise,
    updateExercise,
    createVariant,
    listTemplates,
    getTemplate,
    deleteTemplate,
    upsertTemplateSync,
    tuneExerciseSync,
    listWorkouts,
    getWorkout,
    getActiveWorkout,
    getTodaySchedule,
    startOrCreateWorkout: startOrCreateWorkoutSync,
    startPlannedWorkout,
    cancelOrDeleteWorkout,
    completeWorkout,
    setSessionEstimate,
    getSuggestedLoad,
    addExerciseToWorkout,
    logSet,
    deleteSet,
    getHistory,
    getMetrics,
  };
}

export type GymService = ReturnType<typeof createGymService>;
export const gymService = createGymService();
