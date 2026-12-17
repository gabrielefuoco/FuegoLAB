import type {
  FitnessProfileDto,
  FitnessSex,
  GoalType,
  ProfileCompletenessDto,
  ProfileRecommendedField,
  ProfileRequiredField,
  ProfileTdeeEstimateResult,
  UpsertFitnessProfileRequest,
  WorkActivity,
} from "@fuegolab/shared/fitness";
import { eq } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import type { HitlTransaction } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import { estimateTDEE } from "./dietEngine";
import type { FitnessDatabase } from "./gymService";
import { fitnessProfiles } from "./schema";
import {
  ensureExercisesSeeded as seedExercisesOnFirstAccess,
  seedExercisesForUser as seedCatalogForUser,
  type ExerciseSeedSummary,
} from "./seed/exercisesCatalog";

export interface FitnessServiceDeps {
  db?: FitnessDatabase;
  now?: () => Date;
}

type ProfileRow = typeof fitnessProfiles.$inferSelect;

export const PROFILE_RANGES = {
  currentWeightKg: { min: 30, max: 300, unit: "kg", label: "peso attuale" },
  targetWeightKg: { min: 30, max: 300, unit: "kg", label: "peso target" },
  heightCm: { min: 120, max: 230, unit: "cm", label: "altezza" },
  estimatedBfPct: { min: 3, max: 60, unit: "%", label: "massa grassa stimata (BF%)" },
  targetBfPct: { min: 3, max: 60, unit: "%", label: "massa grassa target (BF%)" },
  avgDailySteps: { min: 0, max: 50000, unit: "passi/giorno", label: "passi giornalieri medi" },
  weeklyWorkouts: { min: 0, max: 14, unit: "allenamenti/settimana", label: "allenamenti settimanali" },
  avgWorkoutMinutes: { min: 0, max: 360, unit: "minuti", label: "durata media allenamento" },
  birthYear: { min: 1920, label: "anno di nascita" },
} as const;

const VALID_SEX = new Set<FitnessSex>(["m", "f"]);
const VALID_WORK_ACTIVITY = new Set<WorkActivity>([
  "sedentary",
  "light",
  "moderate",
  "heavy",
]);
const VALID_GOAL_TYPE = new Set<GoalType>([
  "cut",
  "recomp",
  "maintain",
  "bulk",
]);

const FIELD_ITALIAN_LABELS: Record<ProfileRequiredField, string> = {
  sex: "sesso (m/f)",
  birthYear: "anno di nascita",
  heightCm: "altezza (cm)",
  currentWeightKg: "peso attuale (kg)",
  goalType: "obiettivo (cut/recomp/maintain/bulk)",
  workActivity: "livello attività lavorativa",
  avgDailySteps: "passi giornalieri medi",
  weeklyWorkouts: "allenamenti a settimana",
  avgWorkoutMinutes: "durata media allenamento (min)",
};

const REQUIRED_FIELDS_ORDER: ProfileRequiredField[] = [
  "sex",
  "birthYear",
  "heightCm",
  "currentWeightKg",
  "goalType",
  "workActivity",
  "avgDailySteps",
  "weeklyWorkouts",
  "avgWorkoutMinutes",
];

function checkRange(
  field: keyof typeof PROFILE_RANGES,
  value: number | null | undefined,
  maxOverride?: number,
): void {
  if (value === undefined || value === null) return;
  const spec = PROFILE_RANGES[field];
  const max = maxOverride ?? ("max" in spec ? spec.max : Number.POSITIVE_INFINITY);
  const unit = "unit" in spec ? ` ${spec.unit}` : "";
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < spec.min ||
    value > max
  ) {
    throw new AppError(
      "VALIDATION",
      `Campo '${field}' (${spec.label}) fuori range: deve essere compreso tra ${spec.min} e ${max}${unit}.`,
      400,
    );
  }
}

export function validateProfilePatch(
  patch: UpsertFitnessProfileRequest,
  referenceDate: Date = new Date(),
): void {
  if (patch.sex !== undefined && !VALID_SEX.has(patch.sex)) {
    throw new AppError(
      "VALIDATION",
      "Campo 'sex' non valido: usa 'm' oppure 'f'.",
      400,
    );
  }
  if (
    patch.workActivity !== undefined &&
    !VALID_WORK_ACTIVITY.has(patch.workActivity)
  ) {
    throw new AppError(
      "VALIDATION",
      "Campo 'workActivity' non valido: usa sedentary, light, moderate o heavy.",
      400,
    );
  }
  if (patch.goalType !== undefined && !VALID_GOAL_TYPE.has(patch.goalType)) {
    throw new AppError(
      "VALIDATION",
      "Campo 'goalType' non valido: usa cut, recomp, maintain o bulk.",
      400,
    );
  }

  const maxBirthYear = referenceDate.getUTCFullYear() - 14;
  checkRange("birthYear", patch.birthYear, maxBirthYear);
  checkRange("heightCm", patch.heightCm);
  checkRange("currentWeightKg", patch.currentWeightKg);
  checkRange("targetWeightKg", patch.targetWeightKg);
  checkRange("estimatedBfPct", patch.estimatedBfPct);
  checkRange("targetBfPct", patch.targetBfPct);
  checkRange("avgDailySteps", patch.avgDailySteps);
  checkRange("weeklyWorkouts", patch.weeklyWorkouts);
  checkRange("avgWorkoutMinutes", patch.avgWorkoutMinutes);
}

export function toProfileDto(row: ProfileRow): FitnessProfileDto {
  return {
    // Il contratto condiviso (`shared/fitness.ts`, fuori dal ticket 171) chiama ancora
    // `userId` questo campo: il valore che porta è l'identificativo dell'istanza.
    userId: row.instanceId,
    sex: row.sex,
    birthYear: row.birthYear ?? null,
    heightCm: row.heightCm ?? null,
    currentWeightKg: row.currentWeightKg ?? null,
    estimatedBfPct: row.estimatedBfPct ?? null,
    targetBfPct: row.targetBfPct ?? null,
    targetWeightKg: row.targetWeightKg ?? null,
    avgDailySteps: row.avgDailySteps ?? 8000,
    workActivity: row.workActivity ?? "sedentary",
    weeklyWorkouts: row.weeklyWorkouts ?? 4,
    avgWorkoutMinutes: row.avgWorkoutMinutes ?? 75,
    estimatedTdeeKcal: row.estimatedTdeeKcal ?? null,
    goalType: row.goalType ?? "cut",
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Calcola quali campi mancano nel profilo per guidare l'onboarding conversazionale
 * una domanda alla volta (mai un form completo).
 */
export function profileCompleteness(
  profile: FitnessProfileDto | null,
): ProfileCompletenessDto {
  if (!profile) {
    const missingRequired = [...REQUIRED_FIELDS_ORDER];
    return {
      hasProfile: false,
      complete: false,
      missingRequired,
      missingRecommended: ["estimatedBfPct", "targetWeightKg", "targetBfPct"],
      nextFieldToAsk: missingRequired[0] ?? null,
      canEstimateTdee: false,
      tdeeFormulaAvailable: null,
      summary:
        "Manca il profilo fitness: peso, altezza, anno di nascita, sesso, obiettivo e attività.",
    };
  }

  const missingRequired: ProfileRequiredField[] = [];
  if (!profile.sex) missingRequired.push("sex");
  if (profile.birthYear === null || profile.birthYear === undefined) {
    missingRequired.push("birthYear");
  }
  if (profile.heightCm === null || profile.heightCm === undefined) {
    missingRequired.push("heightCm");
  }
  if (
    profile.currentWeightKg === null ||
    profile.currentWeightKg === undefined
  ) {
    missingRequired.push("currentWeightKg");
  }
  if (!profile.goalType) missingRequired.push("goalType");
  if (!profile.workActivity) missingRequired.push("workActivity");
  if (
    profile.avgDailySteps === null ||
    profile.avgDailySteps === undefined
  ) {
    missingRequired.push("avgDailySteps");
  }
  if (
    profile.weeklyWorkouts === null ||
    profile.weeklyWorkouts === undefined
  ) {
    missingRequired.push("weeklyWorkouts");
  }
  if (
    profile.avgWorkoutMinutes === null ||
    profile.avgWorkoutMinutes === undefined
  ) {
    missingRequired.push("avgWorkoutMinutes");
  }

  const missingRecommended: ProfileRecommendedField[] = [];
  if (
    profile.estimatedBfPct === null ||
    profile.estimatedBfPct === undefined
  ) {
    missingRecommended.push("estimatedBfPct");
  }
  if (
    profile.targetWeightKg === null ||
    profile.targetWeightKg === undefined
  ) {
    missingRecommended.push("targetWeightKg");
  }
  if (profile.targetBfPct === null || profile.targetBfPct === undefined) {
    missingRecommended.push("targetBfPct");
  }

  const tdeeMissing = missingRequired.filter((f) => f !== "goalType");
  const canEstimateTdee = tdeeMissing.length === 0;
  const tdeeFormulaAvailable = canEstimateTdee
    ? profile.estimatedBfPct !== null && profile.estimatedBfPct !== undefined
      ? "katch_mcardle"
      : "mifflin_st_jeor"
    : null;

  const complete = missingRequired.length === 0;
  const summary = complete
    ? profile.estimatedBfPct !== null
      ? "Profilo fitness completo (TDEE via Katch-McArdle)."
      : "Profilo fitness completo (BF non nota: TDEE via Mifflin-St Jeor)."
    : `Profilo incompleto: mancano ${missingRequired.map((f) => FIELD_ITALIAN_LABELS[f]).join(", ")}.`;

  return {
    hasProfile: true,
    complete,
    missingRequired,
    missingRecommended,
    nextFieldToAsk: missingRequired[0] ?? null,
    canEstimateTdee,
    tdeeFormulaAvailable,
    summary,
  };
}

/**
 * Stima il TDEE delegando sempre i calcoli a `dietEngine.estimateTDEE`.
 * Se il profilo manca o è incompleto non lancia mai eccezioni: restituisce un esito tipizzato.
 */
export function estimateProfileTdee(
  profile: FitnessProfileDto | null,
  referenceDate: Date = new Date(),
): ProfileTdeeEstimateResult {
  if (!profile) {
    const missingFields: ProfileRequiredField[] = [
      "sex",
      "birthYear",
      "heightCm",
      "currentWeightKg",
      "workActivity",
      "avgDailySteps",
      "weeklyWorkouts",
      "avgWorkoutMinutes",
    ];
    return {
      ok: false,
      reason: "missing_profile",
      missingFields,
      message:
        "Manca il profilo fitness: peso, altezza, anno di nascita, sesso e livello di attività.",
    };
  }

  const missingFields: ProfileRequiredField[] = [];
  if (!profile.sex) missingFields.push("sex");
  if (profile.birthYear === null || profile.birthYear === undefined) {
    missingFields.push("birthYear");
  }
  if (
    profile.heightCm === null ||
    profile.heightCm === undefined ||
    profile.heightCm <= 0
  ) {
    missingFields.push("heightCm");
  }
  if (
    profile.currentWeightKg === null ||
    profile.currentWeightKg === undefined ||
    profile.currentWeightKg <= 0
  ) {
    missingFields.push("currentWeightKg");
  }
  if (!profile.workActivity) missingFields.push("workActivity");
  if (
    profile.avgDailySteps === null ||
    profile.avgDailySteps === undefined
  ) {
    missingFields.push("avgDailySteps");
  }
  if (
    profile.weeklyWorkouts === null ||
    profile.weeklyWorkouts === undefined
  ) {
    missingFields.push("weeklyWorkouts");
  }
  if (
    profile.avgWorkoutMinutes === null ||
    profile.avgWorkoutMinutes === undefined
  ) {
    missingFields.push("avgWorkoutMinutes");
  }

  if (missingFields.length > 0) {
    return {
      ok: false,
      reason: "insufficient_data",
      missingFields,
      message: `Dati insufficienti per calcolare il TDEE: mancano ${missingFields.map((f) => FIELD_ITALIAN_LABELS[f]).join(", ")}.`,
    };
  }

  const currentYear = referenceDate.getUTCFullYear();
  const ageYears = Math.max(14, Math.min(95, currentYear - profile.birthYear!));

  const breakdown = estimateTDEE({
    sex: profile.sex,
    ageYears,
    heightCm: profile.heightCm!,
    weightKg: profile.currentWeightKg!,
    estimatedBfPct: profile.estimatedBfPct ?? null,
    avgDailySteps: profile.avgDailySteps,
    workActivity: profile.workActivity,
    weeklyWorkouts: profile.weeklyWorkouts,
    avgWorkoutMinutes: profile.avgWorkoutMinutes,
  });

  return {
    ok: true,
    ...breakdown,
  };
}

export function createFitnessService(deps: FitnessServiceDeps = {}) {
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

  function getProfile(instanceId: string): FitnessProfileDto | null {
    const row = db
      .select()
      .from(fitnessProfiles)
      .where(eq(fitnessProfiles.instanceId, instanceId))
      .get();
    return row ? toProfileDto(row) : null;
  }

  function buildMergedProfileCandidate(
    instanceId: string,
    existing: FitnessProfileDto | null,
    patch: UpsertFitnessProfileRequest,
    timestamp: Date,
  ): FitnessProfileDto {
    return {
      userId: instanceId,
      sex: patch.sex ?? existing?.sex ?? "m",
      birthYear:
        patch.birthYear !== undefined
          ? patch.birthYear
          : (existing?.birthYear ?? null),
      heightCm:
        patch.heightCm !== undefined
          ? patch.heightCm
          : (existing?.heightCm ?? null),
      currentWeightKg:
        patch.currentWeightKg !== undefined
          ? patch.currentWeightKg
          : (existing?.currentWeightKg ?? null),
      estimatedBfPct:
        patch.estimatedBfPct !== undefined
          ? patch.estimatedBfPct
          : (existing?.estimatedBfPct ?? null),
      targetBfPct:
        patch.targetBfPct !== undefined
          ? patch.targetBfPct
          : (existing?.targetBfPct ?? null),
      targetWeightKg:
        patch.targetWeightKg !== undefined
          ? patch.targetWeightKg
          : (existing?.targetWeightKg ?? null),
      avgDailySteps: patch.avgDailySteps ?? existing?.avgDailySteps ?? 8000,
      workActivity:
        patch.workActivity ?? existing?.workActivity ?? "sedentary",
      weeklyWorkouts: patch.weeklyWorkouts ?? existing?.weeklyWorkouts ?? 4,
      avgWorkoutMinutes:
        patch.avgWorkoutMinutes ?? existing?.avgWorkoutMinutes ?? 75,
      estimatedTdeeKcal: existing?.estimatedTdeeKcal ?? null,
      goalType: patch.goalType ?? existing?.goalType ?? "cut",
      updatedAt: timestamp.toISOString(),
    };
  }

  /** Sincrono: sicuro dentro `db.transaction` HITL. */
  function upsertProfile(
    instanceId: string,
    patch: UpsertFitnessProfileRequest,
  ): FitnessProfileDto {
    const timestamp = now();
    validateProfilePatch(patch, timestamp);

    const existing = getProfile(instanceId);
    const candidate = buildMergedProfileCandidate(
      instanceId,
      existing,
      patch,
      timestamp,
    );
    const tdeeResult = estimateProfileTdee(candidate, timestamp);
    const estimatedTdeeKcal = tdeeResult.ok ? tdeeResult.tdeeKcal : null;

    const values = {
      sex: candidate.sex,
      birthYear: candidate.birthYear,
      heightCm: candidate.heightCm,
      currentWeightKg: candidate.currentWeightKg,
      estimatedBfPct: candidate.estimatedBfPct,
      targetBfPct: candidate.targetBfPct,
      targetWeightKg: candidate.targetWeightKg,
      avgDailySteps: candidate.avgDailySteps,
      workActivity: candidate.workActivity,
      weeklyWorkouts: candidate.weeklyWorkouts,
      avgWorkoutMinutes: candidate.avgWorkoutMinutes,
      estimatedTdeeKcal,
      goalType: candidate.goalType,
      updatedAt: timestamp,
    };

    if (existing) {
      db.update(fitnessProfiles)
        .set(values)
        .where(eq(fitnessProfiles.instanceId, instanceId))
        .run();
    } else {
      db.insert(fitnessProfiles)
        .values({
          instanceId,
          ...values,
        })
        .run();
    }

    return getProfile(instanceId)!;
  }

  function previewUpsertProfile(
    instanceId: string,
    patch: UpsertFitnessProfileRequest,
  ): {
    existing: FitnessProfileDto | null;
    candidate: FitnessProfileDto;
    completeness: ProfileCompletenessDto;
    tdeeEstimate: ProfileTdeeEstimateResult;
  } {
    const timestamp = now();
    validateProfilePatch(patch, timestamp);
    const existing = getProfile(instanceId);
    const candidate = buildMergedProfileCandidate(
      instanceId,
      existing,
      patch,
      timestamp,
    );
    const tdeeEstimate = estimateProfileTdee(candidate, timestamp);
    candidate.estimatedTdeeKcal = tdeeEstimate.ok ? tdeeEstimate.tdeeKcal : null;
    const completeness = profileCompleteness(candidate);
    return { existing, candidate, completeness, tdeeEstimate };
  }

  function getProfileWithCompleteness(instanceId: string): {
    profile: FitnessProfileDto | null;
    completeness: ProfileCompletenessDto;
    tdeeEstimate: ProfileTdeeEstimateResult;
  } {
    const profile = getProfile(instanceId);
    return {
      profile,
      completeness: profileCompleteness(profile),
      tdeeEstimate: estimateProfileTdee(profile, now()),
    };
  }

  function seedExercisesForUser(instanceId: string): ExerciseSeedSummary {
    return seedCatalogForUser(instanceId, db, now());
  }

  function ensureExercisesSeeded(instanceId: string): ExerciseSeedSummary | null {
    return seedExercisesOnFirstAccess(instanceId, db, now());
  }

  return {
    withTx,
    getProfile,
    upsertProfile,
    previewUpsertProfile,
    estimateProfileTdee: (profile: FitnessProfileDto | null) =>
      estimateProfileTdee(profile, now()),
    profileCompleteness,
    getProfileWithCompleteness,
    seedExercisesForUser,
    ensureExercisesSeeded,
    validateProfilePatch: (patch: UpsertFitnessProfileRequest) =>
      validateProfilePatch(patch, now()),
  };
}

export type FitnessService = ReturnType<typeof createFitnessService>;
export const fitnessService = createFitnessService();
