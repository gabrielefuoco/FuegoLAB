import type {
  AddWorkoutExerciseRequest,
  BodyCheckinDto,
  CompleteWorkoutRequest,
  CreateCheckinRequest,
  CreateExerciseRequest,
  CreateNutritionLogRequest,
  CreateWorkoutRequest,
  ExerciseDto,
  FitnessProfileDto,
  FoodDto,
  GymMetricsSummaryDto,
  LoadSuggestionDto,
  LogSetRequest,
  LogSetResponse,
  NutritionLogDto,
  NutritionPlanDto,
  NutritionStateDto,
  ProfileCompletenessDto,
  ProfileTdeeEstimateResult,
  RecipeDto,
  TodayScheduleDto,
  WorkoutDto,
  WorkoutExerciseDto,
  WorkoutSummaryDto,
  WorkoutTemplateDto,
} from "@fuegolab/shared/fitness";
import { useMemo } from "react";
import { useCurrentUserId, fitnessKeys } from "@/core/data";
import { t } from "@/core/i18n/strings.it";

export class FitnessApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ProfileCompletenessResponse {
  profile: FitnessProfileDto | null;
  completeness: ProfileCompletenessDto;
  tdeeEstimate: ProfileTdeeEstimateResult;
}

/**
 * Le chiavi del fitness, per **utente**: la tabella di verità sta in `@/core/data/keys`,
 * qui solo l'aggancio comodo per i componenti del plugin.
 *
 * Perché sono cambiate: prima erano `["fitness", "workouts", "active"]`, uguali per
 * tutti. Sul mismo browser, due account che si alternano si vedevano l'allenamento (e la
 * dieta) l'uno dell'altro finché la richiesta non tornava. Con l'id nella chiave, al
 * cambio account cambia la chiave e la cache del primo resta la sua.
 */
export function fitnessQueryKeys(userId: string) {
  return fitnessKeys(userId);
}

/** Le chiavi dell'utente corrente, già legate al suo id. */
export function useFitnessKeys() {
  const userId = useCurrentUserId();
  return useMemo(() => fitnessQueryKeys(userId), [userId]);
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!res.ok) {
    let msg = t("common.unknownError", { status: res.status });
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) msg = data.message;
    } catch {
      // ignore non-JSON
    }
    throw new FitnessApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

// --- Profile ---

export function fetchProfileCompleteness(): Promise<ProfileCompletenessResponse> {
  return apiRequest<ProfileCompletenessResponse>(
    "/api/fitness/profile/completeness",
  );
}

// --- Gym ---

export function fetchExercises(): Promise<ExerciseDto[]> {
  return apiRequest<ExerciseDto[]>("/api/fitness/exercises");
}

export function createExercise(
  body: CreateExerciseRequest,
): Promise<ExerciseDto> {
  return apiRequest<ExerciseDto>("/api/fitness/exercises", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchTemplates(): Promise<WorkoutTemplateDto[]> {
  return apiRequest<WorkoutTemplateDto[]>("/api/fitness/templates");
}

export function deleteTemplate(id: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(`/api/fitness/templates/${id}`, {
    method: "DELETE",
  });
}

export function fetchActiveWorkout(): Promise<WorkoutDto | null> {
  return apiRequest<WorkoutDto | null>("/api/fitness/workouts/active");
}

export function fetchTodaySchedule(): Promise<TodayScheduleDto> {
  return apiRequest<TodayScheduleDto>("/api/fitness/workouts/today");
}

export function fetchWorkouts(
  status?: "planned" | "active" | "completed",
  limit = 40,
): Promise<WorkoutSummaryDto[]> {
  const qs = new URLSearchParams();
  if (status) qs.set("status", status);
  qs.set("limit", String(limit));
  return apiRequest<WorkoutSummaryDto[]>(
    `/api/fitness/workouts?${qs.toString()}`,
  );
}

export function fetchWorkoutDetail(id: string): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>(`/api/fitness/workouts/${id}`);
}

export function createWorkout(
  body: CreateWorkoutRequest,
): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>("/api/fitness/workouts", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function startPlannedWorkout(id: string): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>(`/api/fitness/workouts/${id}/start`, {
    method: "POST",
  });
}

export function completeWorkout(
  id: string,
  body: CompleteWorkoutRequest = {},
): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>(`/api/fitness/workouts/${id}/complete`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function cancelOrDeleteWorkout(id: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(`/api/fitness/workouts/${id}`, {
    method: "DELETE",
  });
}

export function addExerciseToWorkout(
  workoutId: string,
  body: AddWorkoutExerciseRequest,
): Promise<{
  workoutExercise: WorkoutExerciseDto;
  loadSuggestion: LoadSuggestionDto;
}> {
  return apiRequest<{
    workoutExercise: WorkoutExerciseDto;
    loadSuggestion: LoadSuggestionDto;
  }>(`/api/fitness/workouts/${workoutId}/exercises`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchSuggestedLoad(params: {
  exerciseId: string;
  variantId?: string;
  workoutId?: string;
}): Promise<LoadSuggestionDto> {
  const qs = new URLSearchParams({ exerciseId: params.exerciseId });
  if (params.variantId) qs.set("variantId", params.variantId);
  if (params.workoutId) qs.set("workoutId", params.workoutId);
  return apiRequest<LoadSuggestionDto>(
    `/api/fitness/suggest-load?${qs.toString()}`,
  );
}

export function logWorkoutSet(
  workoutId: string,
  body: LogSetRequest,
): Promise<LogSetResponse> {
  return apiRequest<LogSetResponse>(`/api/fitness/workouts/${workoutId}/sets`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function deleteWorkoutSet(setId: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(`/api/fitness/sets/${setId}`, {
    method: "DELETE",
  });
}

export function fetchGymMetrics(
  windowDays = 42,
): Promise<GymMetricsSummaryDto> {
  return apiRequest<GymMetricsSummaryDto>(
    `/api/fitness/metrics?windowDays=${windowDays}`,
  );
}

// --- Diet ---

export function fetchNutritionState(): Promise<NutritionStateDto> {
  return apiRequest<NutritionStateDto>("/api/fitness/nutrition-state");
}

export function fetchActivePlan(): Promise<NutritionPlanDto | null> {
  return apiRequest<NutritionPlanDto | null>("/api/fitness/plans/active");
}

export function fetchRecipes(): Promise<RecipeDto[]> {
  return apiRequest<RecipeDto[]>("/api/fitness/recipes");
}

export function deleteRecipe(id: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(`/api/fitness/recipes/${id}`, {
    method: "DELETE",
  });
}

export function logNutritionMeal(
  body: CreateNutritionLogRequest,
): Promise<NutritionLogDto> {
  return apiRequest<NutritionLogDto>("/api/fitness/logs", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function deleteNutritionLog(id: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(`/api/fitness/logs/${id}`, {
    method: "DELETE",
  });
}

export function createBodyCheckin(
  body: CreateCheckinRequest,
): Promise<BodyCheckinDto> {
  return apiRequest<BodyCheckinDto>("/api/fitness/checkins", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function searchFoods(params: {
  q?: string;
  barcode?: string;
  limit?: number;
}): Promise<FoodDto[]> {
  const qs = new URLSearchParams();
  if (params.barcode) qs.set("barcode", params.barcode);
  else if (params.q !== undefined) qs.set("q", params.q);
  if (params.limit) qs.set("limit", String(params.limit));
  return apiRequest<FoodDto[]>(`/api/fitness/foods?${qs.toString()}`);
}
