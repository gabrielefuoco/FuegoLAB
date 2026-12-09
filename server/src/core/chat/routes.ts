// core/chat/routes.ts — implementazione nel ticket 019
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";

export const chatRoutes = new Hono<AppEnv>();
