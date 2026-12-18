import type {
  AddWorkoutExerciseRequest,
  CompleteWorkoutRequest,
  CreateExerciseRequest,
  CreateVariantRequest,
  LogSetRequest,
  WorkoutStatus,
} from "@fuegolab/shared/fitness";
import type { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "@core/auth/types";
import type { InstanceResolver } from "@core/instances";
import { requestInstanceId } from "@core/instances";
import { jsonError } from "@core/http/errors";
import { defineRoute } from "@core/http/defineRoute";
import type { GymService } from "../gymService";
import { parseBody } from "./parseBody";
import {
  AddWorkoutExerciseSchema,
  CompleteWorkoutSchema,
  CreateExerciseSchema,
  CreateVariantSchema,
  CreateWorkoutSchema,
  LogSetSchema,
  UpdateExerciseSchema,
} from "./schemas";

export interface GymRouteDeps {
  gymSvc: GymService;
  resolveInstance: InstanceResolver;
}

const VALID_WORKOUT_STATUSES = new Set(["planned", "active", "completed"]);

/** `:id` delle rotte gym: validato da `defineRoute` (path param). */
const ExerciseIdParam = Type.Object({ id: Type.String({ minLength: 1 }) });

/** Gruppo "palestra": esercizi, varianti, template, workout, serie, metriche (19 handler). */
export function mountGymRoutes(
  api: Hono<AppEnv>,
  { gymSvc, resolveInstance }: GymRouteDeps,
): void {
  // --- Exercises & Variants ---
  api.get("/fitness/exercises", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const muscle = c.req.query("muscle");
    const q = c.req.query("q");
    const includeArchived = c.req.query("includeArchived") === "true";
    return c.json(
      gymSvc.listExercises(instanceId, {
        muscle: muscle || undefined,
        search: q || undefined,
        includeArchived,
      }),
    );
  });

  api.post("/fitness/exercises", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CreateExerciseRequest>(
      c,
      CreateExerciseSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(gymSvc.createExercise(instanceId, parsed.data), 201);
  });

  api.get("/fitness/exercises/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(gymSvc.getExercise(instanceId, c.req.param("id")));
  });

  defineRoute(api, {
    method: "patch",
    path: "/fitness/exercises/:id",
    params: ExerciseIdParam,
    body: UpdateExerciseSchema,
    handler: ({ c, params, body }) =>
      gymSvc.updateExercise(
        requestInstanceId(c, c.get("user"), "fitness", resolveInstance),
        params.id,
        body,
      ),
  });

  api.post("/fitness/exercises/:id/variants", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CreateVariantRequest>(
      c,
      CreateVariantSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(
      gymSvc.createVariant(instanceId, c.req.param("id"), parsed.data),
      201,
    );
  });

  api.get("/fitness/templates", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(gymSvc.listTemplates(instanceId));
  });

  // Specchia `DELETE /fitness/workouts/:id`: 404 se non esiste o è di un'altra istanza,
  // 200 `{ ok: true }`. I workout già programmati dal template restano (FK `set null`):
  // vedi `gymService.deleteTemplate`.
  api.delete("/fitness/templates/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    gymSvc.deleteTemplate(instanceId, c.req.param("id"));
    return c.json({ ok: true });
  });

  // --- Workouts, Live Sets & Metrics ---
  api.get("/fitness/workouts", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const rawStatus = c.req.query("status");
    if (rawStatus !== undefined && !VALID_WORKOUT_STATUSES.has(rawStatus)) {
      return jsonError(
        c,
        "VALIDATION",
        "Parametro status non valido (planned|active|completed)",
        400,
      );
    }
    const limitRaw = c.req.query("limit");
    const limit = limitRaw ? Number(limitRaw) : undefined;
    return c.json(
      gymSvc.listWorkouts(instanceId, {
        status: rawStatus as WorkoutStatus | undefined,
        fromDate: c.req.query("from") || undefined,
        toDate: c.req.query("to") || undefined,
        limit: Number.isFinite(limit) ? limit : undefined,
      }),
    );
  });

  api.get("/fitness/workouts/active", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(gymSvc.getActiveWorkout(instanceId));
  });

  api.get("/fitness/workouts/today", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(
      gymSvc.getTodaySchedule(instanceId, c.req.query("date") || undefined),
    );
  });

  api.get("/fitness/workouts/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(gymSvc.getWorkout(instanceId, c.req.param("id")));
  });

  defineRoute(api, {
    method: "post",
    path: "/fitness/workouts",
    body: CreateWorkoutSchema,
    status: 201,
    handler: ({ c, body }) =>
      gymSvc.startOrCreateWorkout(
        requestInstanceId(c, c.get("user"), "fitness", resolveInstance),
        body,
      ),
  });

  api.post("/fitness/workouts/:id/start", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(gymSvc.startPlannedWorkout(instanceId, c.req.param("id")));
  });

  api.post("/fitness/workouts/:id/complete", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CompleteWorkoutRequest>(
      c,
      CompleteWorkoutSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(
      gymSvc.completeWorkout(instanceId, c.req.param("id"), parsed.data),
    );
  });

  api.delete("/fitness/workouts/:id", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    gymSvc.cancelOrDeleteWorkout(instanceId, c.req.param("id"));
    return c.json({ ok: true });
  });

  api.post("/fitness/workouts/:id/exercises", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<AddWorkoutExerciseRequest>(
      c,
      AddWorkoutExerciseSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(
      gymSvc.addExerciseToWorkout(instanceId, c.req.param("id"), parsed.data),
      201,
    );
  });

  api.post("/fitness/workouts/:id/sets", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<LogSetRequest>(c, LogSetSchema);
    if (!parsed.ok) return parsed.response;
    return c.json(
      gymSvc.logSet(instanceId, {
        ...parsed.data,
        workoutId: c.req.param("id"),
      }),
      201,
    );
  });

  api.delete("/fitness/sets/:setId", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    gymSvc.deleteSet(instanceId, c.req.param("setId"));
    return c.json({ ok: true });
  });

  api.get("/fitness/suggest-load", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const exerciseId = c.req.query("exerciseId");
    if (!exerciseId) {
      return jsonError(
        c,
        "VALIDATION",
        "Parametro exerciseId obbligatorio",
        400,
      );
    }
    return c.json(
      gymSvc.getSuggestedLoad(instanceId, {
        exerciseId,
        variantId: c.req.query("variantId") || undefined,
        workoutId: c.req.query("workoutId") || undefined,
      }),
    );
  });

  api.get("/fitness/metrics", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const windowRaw = c.req.query("windowDays");
    const windowDays = windowRaw ? Number(windowRaw) : undefined;
    return c.json(
      gymSvc.getMetrics(instanceId, {
        exerciseId: c.req.query("exerciseId") || undefined,
        muscle: c.req.query("muscle") || undefined,
        windowDays: Number.isFinite(windowDays) ? windowDays : undefined,
      }),
    );
  });

}
