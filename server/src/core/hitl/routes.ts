// core/hitl/routes.ts — implementazione nel ticket 020
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";

export const hitlRoutes = new Hono<AppEnv>();
