import type { UpsertFitnessProfileRequest } from "@fuegolab/shared/fitness";
import type { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import type { InstanceResolver } from "@core/instances";
import { requestInstanceId } from "@core/instances";
import type { FitnessService } from "../fitnessService";
import { parseBody } from "./parseBody";
import { UpsertProfileSchema } from "./schemas";

export interface ProfileRouteDeps {
  fitnessSvc: FitnessService;
  resolveInstance: InstanceResolver;
}

/** Gruppo "profilo fitness": 3 handler (ticket 135). */
export function mountProfileRoutes(
  api: Hono<AppEnv>,
  { fitnessSvc, resolveInstance }: ProfileRouteDeps,
): void {
  // --- Profile ---
  api.get("/fitness/profile", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(fitnessSvc.getProfile(instanceId));
  });

  api.get("/fitness/profile/completeness", (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    return c.json(fitnessSvc.getProfileWithCompleteness(instanceId));
  });

  api.put("/fitness/profile", async (c) => {
    const user = c.get("user");
    const instanceId = requestInstanceId(c, user, "fitness", resolveInstance);
    const parsed = await parseBody<UpsertFitnessProfileRequest>(
      c,
      UpsertProfileSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(fitnessSvc.upsertProfile(instanceId, parsed.data));
  });
}
