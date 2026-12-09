import type { MiddlewareHandler } from "hono";
import { db } from "../db/client";
import { auth } from "./auth";
import { createRequireAuth } from "./createAuth";
import type { AppEnv } from "./types";

export { createRequireAuth };
export const requireAuth: MiddlewareHandler<AppEnv> = createRequireAuth(auth, {
  db,
});
