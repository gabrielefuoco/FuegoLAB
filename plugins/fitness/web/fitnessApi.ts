import type {
  AddWorkoutExerciseRequest,
  BodyCheckinDto,
  CompleteWorkoutRequest,
  CreateExerciseRequest,
  CreateVbtCaptureRequest,
  CreateWorkoutRequest,
  ExerciseDto,
  FitnessProfileDto,
  GymMetricsSummaryDto,
  LoadSuggestionDto,
  LogSetRequest,
  LogSetResponse,
  NutritionPlanDto,
  NutritionStateDto,
  ProfileCompletenessDto,
  ProfileTdeeEstimateResult,
  RecipeDto,
  VbtCaptureDetailResponseDto,
  VbtCaptureDto,
  VbtStatusResponseDto,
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
 * Le chiavi del fitness, per **utente e istanza**: la tabella di verità sta in
 * `@/core/data/keys`, qui solo l'aggancio comodo per i componenti del plugin.
 *
 * Con `userId` e `instanceId` nella chiave, cambiare account o cambiare istanza nel rail
 * cambia la chiave di cache: nessun dato della precedente resta visibile per sbaglio.
 */
export function fitnessQueryKeys(userId: string, instanceId?: string | null) {
  return fitnessKeys(userId, instanceId);
}

/** Le chiavi dell'utente corrente e dell'istanza indicata. */
export function useFitnessKeys(instanceId?: string | null) {
  const userId = useCurrentUserId();
  return useMemo(() => fitnessQueryKeys(userId, instanceId), [userId, instanceId]);
}

/** Aggiunge `?instance=<id>` (o `&instance=<id>`) quando l'istanza attiva è nota. */
export function withInstance(url: string, instanceId?: string | null): string {
  const id = instanceId?.trim();
  if (!id) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}instance=${encodeURIComponent(id)}`;
}

async function apiRequest<T>(
  url: string,
  init?: RequestInit,
  instanceId?: string | null,
): Promise<T> {
  const res = await fetch(withInstance(url, instanceId), {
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

export function fetchProfileCompleteness(
  instanceId?: string | null,
): Promise<ProfileCompletenessResponse> {
  return apiRequest<ProfileCompletenessResponse>(
    "/api/fitness/profile/completeness",
    undefined,
    instanceId,
  );
}

// --- Gym ---

export function fetchExercises(
  instanceId?: string | null,
): Promise<ExerciseDto[]> {
  return apiRequest<ExerciseDto[]>(
    "/api/fitness/exercises",
    undefined,
    instanceId,
  );
}


export function fetchTemplates(
  instanceId?: string | null,
): Promise<WorkoutTemplateDto[]> {
  return apiRequest<WorkoutTemplateDto[]>(
    "/api/fitness/templates",
    undefined,
    instanceId,
  );
}

export function deleteTemplate(
  id: string,
  instanceId?: string | null,
): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(
    `/api/fitness/templates/${id}`,
    {
      method: "DELETE",
    },
    instanceId,
  );
}

export function fetchActiveWorkout(
  instanceId?: string | null,
): Promise<WorkoutDto | null> {
  return apiRequest<WorkoutDto | null>(
    "/api/fitness/workouts/active",
    undefined,
    instanceId,
  );
}

export function fetchWorkouts(
  status?: "planned" | "active" | "completed",
  limit = 40,
  instanceId?: string | null,
): Promise<WorkoutSummaryDto[]> {
  const qs = new URLSearchParams();
  if (status) qs.set("status", status);
  qs.set("limit", String(limit));
  return apiRequest<WorkoutSummaryDto[]>(
    `/api/fitness/workouts?${qs.toString()}`,
    undefined,
    instanceId,
  );
}

export function fetchWorkoutDetail(
  id: string,
  instanceId?: string | null,
): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>(
    `/api/fitness/workouts/${id}`,
    undefined,
    instanceId,
  );
}

export function createWorkout(
  body: CreateWorkoutRequest,
  instanceId?: string | null,
): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>(
    "/api/fitness/workouts",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    instanceId,
  );
}

export function startPlannedWorkout(
  id: string,
  instanceId?: string | null,
): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>(
    `/api/fitness/workouts/${id}/start`,
    {
      method: "POST",
    },
    instanceId,
  );
}

export function completeWorkout(
  id: string,
  body: CompleteWorkoutRequest = {},
  instanceId?: string | null,
): Promise<WorkoutDto> {
  return apiRequest<WorkoutDto>(
    `/api/fitness/workouts/${id}/complete`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    instanceId,
  );
}

export function cancelOrDeleteWorkout(
  id: string,
  instanceId?: string | null,
): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(
    `/api/fitness/workouts/${id}`,
    {
      method: "DELETE",
    },
    instanceId,
  );
}


export function fetchSuggestedLoad(
  params: {
    exerciseId: string;
    variantId?: string;
    workoutId?: string;
  },
  instanceId?: string | null,
): Promise<LoadSuggestionDto> {
  const qs = new URLSearchParams({ exerciseId: params.exerciseId });
  if (params.variantId) qs.set("variantId", params.variantId);
  if (params.workoutId) qs.set("workoutId", params.workoutId);
  return apiRequest<LoadSuggestionDto>(
    `/api/fitness/suggest-load?${qs.toString()}`,
    undefined,
    instanceId,
  );
}

export function logWorkoutSet(
  workoutId: string,
  body: LogSetRequest,
  instanceId?: string | null,
): Promise<LogSetResponse> {
  return apiRequest<LogSetResponse>(
    `/api/fitness/workouts/${workoutId}/sets`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    instanceId,
  );
}


export function fetchGymMetrics(
  windowDays = 42,
  instanceId?: string | null,
): Promise<GymMetricsSummaryDto> {
  return apiRequest<GymMetricsSummaryDto>(
    `/api/fitness/metrics?windowDays=${windowDays}`,
    undefined,
    instanceId,
  );
}

// --- Diet ---

export function fetchNutritionState(
  instanceId?: string | null,
): Promise<NutritionStateDto> {
  return apiRequest<NutritionStateDto>(
    "/api/fitness/nutrition-state",
    undefined,
    instanceId,
  );
}

export function fetchActivePlan(
  instanceId?: string | null,
): Promise<NutritionPlanDto | null> {
  return apiRequest<NutritionPlanDto | null>(
    "/api/fitness/plans/active",
    undefined,
    instanceId,
  );
}

export function fetchRecipes(
  instanceId?: string | null,
): Promise<RecipeDto[]> {
  return apiRequest<RecipeDto[]>(
    "/api/fitness/recipes",
    undefined,
    instanceId,
  );
}





export function fetchCheckins(
  limit = 30,
  instanceId?: string | null,
): Promise<BodyCheckinDto[]> {
  return apiRequest<BodyCheckinDto[]>(
    `/api/fitness/checkins?limit=${encodeURIComponent(String(limit))}`,
    undefined,
    instanceId,
  );
}

// --- VBT (ticket 255) ---

export function fetchVbtStatus(
  workoutExerciseId: string,
  instanceId?: string | null,
): Promise<VbtStatusResponseDto> {
  return apiRequest<VbtStatusResponseDto>(
    `/api/fitness/vbt/status?workoutExerciseId=${encodeURIComponent(workoutExerciseId)}`,
    undefined,
    instanceId,
  );
}

export function createVbtCapture(
  body: CreateVbtCaptureRequest,
  instanceId?: string | null,
): Promise<{ capture: VbtCaptureDto }> {
  return apiRequest<{ capture: VbtCaptureDto }>(
    "/api/fitness/vbt/captures",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    instanceId,
  );
}

export function fetchVbtCapture(
  captureId: string,
  instanceId?: string | null,
): Promise<VbtCaptureDetailResponseDto> {
  return apiRequest<VbtCaptureDetailResponseDto>(
    `/api/fitness/vbt/captures/${encodeURIComponent(captureId)}`,
    undefined,
    instanceId,
  );
}

export function startVbtCapture(
  captureId: string,
  instanceId?: string | null,
): Promise<VbtCaptureDetailResponseDto> {
  return apiRequest<VbtCaptureDetailResponseDto>(
    `/api/fitness/vbt/captures/${encodeURIComponent(captureId)}/start`,
    {
      method: "POST",
    },
    instanceId,
  );
}

export function terminateVbtCapture(
  captureId: string,
  instanceId?: string | null,
): Promise<VbtCaptureDetailResponseDto> {
  return apiRequest<VbtCaptureDetailResponseDto>(
    `/api/fitness/vbt/captures/${encodeURIComponent(captureId)}/terminate`,
    {
      method: "POST",
    },
    instanceId,
  );
}

export function cancelVbtCapture(
  captureId: string,
  instanceId?: string | null,
): Promise<{ ok: true; capture: VbtCaptureDto }> {
  return apiRequest<{ ok: true; capture: VbtCaptureDto }>(
    `/api/fitness/vbt/captures/${encodeURIComponent(captureId)}/cancel`,
    {
      method: "POST",
    },
    instanceId,
  );
}
