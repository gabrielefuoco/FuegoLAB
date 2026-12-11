import type { UpsertFitnessProfileRequest } from "@fuegolab/shared/fitness";
import type { Hono } from "hono";
import type { AppEnv } from "@core/auth/types";
import type { FitnessService } from "../fitnessService";
import { parseBody } from "./parseBody";
import { UpsertProfileSchema } from "./schemas";

export interface ProfileRouteDeps {
  fitnessSvc: FitnessService;
}

/** Gruppo "profilo fitness": 3 handler (ticket 135). */
export function mountProfileRoutes(
  api: Hono<AppEnv>,
  { fitnessSvc }: ProfileRouteDeps,
): void {
  // --- Profile ---
  api.get("/fitness/profile", (c) => {
    const user = c.get("user");
    return c.json(fitnessSvc.getProfile(user.id));
  });

  api.get("/fitness/profile/completeness", (c) => {
    const user = c.get("user");
    return c.json(fitnessSvc.getProfileWithCompleteness(user.id));
  });

  api.put("/fitness/profile", async (c) => {
    const user = c.get("user");
    const parsed = await parseBody<UpsertFitnessProfileRequest>(
      c,
      UpsertProfileSchema,
    );
    if (!parsed.ok) return parsed.response;
    return c.json(fitnessSvc.upsertProfile(user.id, parsed.data));
  });
}
