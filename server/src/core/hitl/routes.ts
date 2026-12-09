import type { HitlErrorResponse } from "@personal-os/shared/hitl";
import type { Context } from "hono";
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import { getRequestId, jsonError } from "../http/errors";
import { HitlHttpError } from "./errors";
import {
  batchConfirmActions,
  confirmAction,
  rejectAction,
  type HitlDeps,
} from "./service";

function hitlErrorResponse(c: Context<AppEnv>, err: HitlHttpError): Response {
  const requestId = getRequestId(c);
  c.header("X-Request-Id", requestId);
  const body: HitlErrorResponse = {
    code: err.code,
    message: err.message,
    requestId,
    ...(err.failedActionId ? { failedActionId: err.failedActionId } : {}),
    ...(err.reason ? { reason: err.reason } : {}),
    ...(err.details !== undefined ? { details: err.details } : {}),
  };
  return c.json(body, err.status);
}

async function parseJsonBody(
  c: Context<AppEnv>,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data = await c.req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: jsonError(c, "VALIDATION", "Corpo JSON non valido", 400),
    };
  }
}

function parseConfirmBody(
  raw: unknown,
): { ok: true; payload: unknown } | { ok: false; message: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("payload" in raw)) {
    return { ok: false, message: "Campo 'payload' obbligatorio" };
  }
  return { ok: true, payload: (raw as { payload: unknown }).payload };
}

function parseBatchConfirmBody(
  raw: unknown,
):
  | { ok: true; items: Array<{ id: string; payload: unknown }> }
  | { ok: false; message: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Corpo della richiesta non valido" };
  }
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, message: "Nessuna azione da confermare" };
  }

  const parsed: Array<{ id: string; payload: unknown }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, message: `Item ${i} non valido` };
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || rec.id.trim().length === 0) {
      return { ok: false, message: `Item ${i}: campo 'id' non valido` };
    }
    if (!("payload" in rec)) {
      return { ok: false, message: `Item ${i}: campo 'payload' mancante` };
    }
    parsed.push({ id: rec.id, payload: rec.payload });
  }
  return { ok: true, items: parsed };
}

/**
 * Creates the HITL router. Accepts optional dependencies for isolated testing.
 * Nota: non emette eventi SSE dopo confirm/reject/batch-confirm; il client
 * riceve lo stato aggiornato nella risposta HTTP e ricarica le liste via REST.
 */
export function createHitlRoutes(deps: HitlDeps = {}): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  // POST /api/actions/batch-confirm
  router.post("/actions/batch-confirm", async (c) => {
    const user = c.get("user");
    const parsedJson = await parseJsonBody(c);
    if (!parsedJson.ok) return parsedJson.response;

    const bodyCheck = parseBatchConfirmBody(parsedJson.data);
    if (!bodyCheck.ok) {
      return jsonError(c, "VALIDATION", bodyCheck.message, 400);
    }

    try {
      const results = await batchConfirmActions(
        { userId: user.id, items: bodyCheck.items },
        deps,
      );
      return c.json(results, 200);
    } catch (err) {
      if (err instanceof HitlHttpError) {
        return hitlErrorResponse(c, err);
      }
      throw err;
    }
  });

  // POST /api/actions/:actionId/confirm
  router.post("/actions/:actionId/confirm", async (c) => {
    const user = c.get("user");
    const actionId = c.req.param("actionId");
    const parsedJson = await parseJsonBody(c);
    if (!parsedJson.ok) return parsedJson.response;

    const bodyCheck = parseConfirmBody(parsedJson.data);
    if (!bodyCheck.ok) {
      return jsonError(c, "VALIDATION", bodyCheck.message, 400);
    }

    try {
      const updated = await confirmAction(
        { userId: user.id, actionId, editedPayload: bodyCheck.payload },
        deps,
      );
      return c.json(updated, 200);
    } catch (err) {
      if (err instanceof HitlHttpError) {
        return hitlErrorResponse(c, err);
      }
      throw err;
    }
  });

  // POST /api/actions/:actionId/reject
  router.post("/actions/:actionId/reject", async (c) => {
    const user = c.get("user");
    const actionId = c.req.param("actionId");

    try {
      const updated = await rejectAction({ userId: user.id, actionId }, deps);
      return c.json(updated, 200);
    } catch (err) {
      if (err instanceof HitlHttpError) {
        return hitlErrorResponse(c, err);
      }
      throw err;
    }
  });

  return router;
}

export const hitlRoutes = createHitlRoutes();
