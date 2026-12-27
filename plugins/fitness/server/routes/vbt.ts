import type {
  CreateVbtCaptureRequest,
  ReanalyzeVbtCaptureRequest,
} from "@fuegolab/shared/fitness";
import type { Context, Hono } from "hono";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import { getRequestId, jsonError } from "@core/http/errors";
import type { InstanceResolver } from "@core/instances";
import { requestInstanceId } from "@core/instances";
import { VbtConflictError, type VbtService } from "../vbtService";
import { parseBody } from "./parseBody";
import { CreateVbtCaptureSchema, ReanalyzeVbtCaptureSchema } from "./schemas";

export interface VbtRouteDeps {
  vbtSvc: VbtService;
  resolveInstance: InstanceResolver;
}

function conflictResponse(c: Context<AppEnv>, err: VbtConflictError): Response {
  const requestId = getRequestId(c);
  c.header("X-Request-Id", requestId);
  return c.json(
    {
      code: err.conflictCode,
      message: err.message,
      requestId,
      ...(err.captureId !== undefined ? { id: err.captureId } : {}),
      ...(err.phase !== undefined ? { phase: err.phase } : {}),
    },
    409,
  );
}

/**
 * Gruppo "VBT" (ticket 254): `/api/fitness/vbt/*`.
 * Ogni rotta risolve l'istanza con `requestInstanceId` e non espone mai token, URL segreti o stack.
 */
export function mountVbtRoutes(
  api: Hono<AppEnv>,
  { vbtSvc, resolveInstance }: VbtRouteDeps,
): void {
  api.get("/fitness/vbt/status", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const workoutExerciseId = c.req.query("workoutExerciseId")?.trim() ?? "";
    if (!workoutExerciseId) {
      return jsonError(
        c,
        "VALIDATION",
        "Parametro workoutExerciseId obbligatorio",
        400,
      );
    }
    return c.json(await vbtSvc.getStatus(instanceId, workoutExerciseId));
  });

  api.get("/fitness/vbt/captures", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const limitRaw = c.req.query("limit");
    const limit = limitRaw ? Number(limitRaw) : undefined;
    return c.json(
      vbtSvc.listCaptures(instanceId, {
        workoutId: c.req.query("workoutId") || undefined,
        workoutExerciseId: c.req.query("workoutExerciseId") || undefined,
        limit: Number.isFinite(limit) ? limit : undefined,
      }),
    );
  });

  api.post("/fitness/vbt/captures", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<CreateVbtCaptureRequest>(
      c,
      CreateVbtCaptureSchema,
    );
    if (!parsed.ok) return parsed.response;
    try {
      const capture = await vbtSvc.createCapture(instanceId, parsed.data);
      return c.json({ capture }, 201);
    } catch (err) {
      if (err instanceof VbtConflictError) {
        return conflictResponse(c, err);
      }
      throw err;
    }
  });

  api.get("/fitness/vbt/captures/:id", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(await vbtSvc.getCapture(instanceId, c.req.param("id")));
  });

  api.post("/fitness/vbt/captures/:id/start", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    try {
      return c.json(await vbtSvc.startCapture(instanceId, c.req.param("id")));
    } catch (err) {
      if (err instanceof VbtConflictError) {
        return conflictResponse(c, err);
      }
      throw err;
    }
  });

  api.post("/fitness/vbt/captures/:id/terminate", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    try {
      return c.json(
        await vbtSvc.terminateCapture(instanceId, c.req.param("id")),
      );
    } catch (err) {
      if (err instanceof VbtConflictError) {
        return conflictResponse(c, err);
      }
      throw err;
    }
  });

  const handleCancel = async (c: Context<AppEnv>, captureId: string) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    try {
      return c.json(await vbtSvc.cancelCapture(instanceId, captureId));
    } catch (err) {
      if (err instanceof VbtConflictError) {
        return conflictResponse(c, err);
      }
      throw err;
    }
  };

  api.post("/fitness/vbt/captures/:id/cancel", (c) =>
    handleCancel(c, c.req.param("id")),
  );
  api.delete("/fitness/vbt/captures/:id", (c) =>
    handleCancel(c, c.req.param("id")),
  );

  api.post("/fitness/vbt/captures/:id/reanalyze", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const rawText = await c.req.text();
    let body: ReanalyzeVbtCaptureRequest = {};
    if (rawText.trim().length > 0) {
      let raw: unknown;
      try {
        raw = JSON.parse(rawText);
      } catch {
        return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
      }
      if (!Value.Check(ReanalyzeVbtCaptureSchema, raw)) {
        return jsonError(c, "VALIDATION", "Dati richiesta non validi", 400);
      }
      body = raw as ReanalyzeVbtCaptureRequest;
    }
    const result = await vbtSvc.reanalyzeCapture(
      instanceId,
      c.req.param("id"),
      body,
    );
    return c.json(result, 201);
  });
}
