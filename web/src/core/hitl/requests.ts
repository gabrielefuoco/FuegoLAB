import type {
  ConfirmActionRequest,
  HitlErrorResponse,
  PendingAction,
} from "@fuegolab/shared/hitl";
import { t } from "@/core/i18n/strings.it";

/**
 * Le due chiamate HITL che risolvono un'azione (ticket 168): `confirm` e `reject`.
 *
 * Stanno qui, e non dentro un componente, perché ora le fanno in due — il carosello della
 * chat e l'inbox del launcher — sulle **stesse** rotte. Duplicare la lettura degli errori
 * vorrebbe dire due significati diversi per lo stesso `409`.
 *
 * `requestId` è la chiave di idempotenza (ticket 127): la tiene il chiamante, che sa quando
 * il payload è cambiato; qui viaggia soltanto.
 */

export interface HitlErrorInfo {
  message: string;
  code?: string;
  currentAction?: PendingAction;
}

export type HitlCallOutcome =
  | { kind: "ok"; action: PendingAction }
  | { kind: "unauthorized" }
  /** 409: il server conosce già lo stato reale (`currentAction`) o la chiave è stata riciclata. */
  | { kind: "conflict"; error: HitlErrorInfo }
  | { kind: "error"; error: HitlErrorInfo }
  | { kind: "network" };

export async function readHitlError(
  res: Response,
  fallback: string,
): Promise<HitlErrorInfo> {
  if (res.status === 401) {
    return { message: t("chat.sessionExpired") };
  }
  try {
    const body = (await res.json()) as Partial<HitlErrorResponse>;
    return {
      message: body.reason ?? body.message ?? `${fallback} (${res.status})`,
      code: typeof body.code === "string" ? body.code : undefined,
      currentAction: body.currentAction,
    };
  } catch {
    // ignore non-JSON errors
  }
  return { message: `${fallback} (${res.status})` };
}

async function postHitlAction(
  url: string,
  init: RequestInit,
  fallback: string,
): Promise<HitlCallOutcome> {
  try {
    const res = await fetch(url, init);
    if (res.status === 401) return { kind: "unauthorized" };
    if (!res.ok) {
      const error = await readHitlError(res, fallback);
      return res.status === 409
        ? { kind: "conflict", error }
        : { kind: "error", error };
    }
    return { kind: "ok", action: (await res.json()) as PendingAction };
  } catch {
    return { kind: "network" };
  }
}

/** `POST /api/actions/:id/confirm` con il payload (anche ritoccato) e la chiave di idempotenza. */
export function confirmHitlAction(params: {
  actionId: string;
  payload: unknown;
  requestId: string;
}): Promise<HitlCallOutcome> {
  const reqBody: ConfirmActionRequest = {
    payload: params.payload,
    requestId: params.requestId,
  };
  return postHitlAction(
    `/api/actions/${params.actionId}/confirm`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(reqBody),
    },
    t("hitl.confirmFailed"),
  );
}

/** `POST /api/actions/:id/reject` — la chiave viaggia nell'header `Idempotency-Key`. */
export function rejectHitlAction(params: {
  actionId: string;
  requestId: string;
}): Promise<HitlCallOutcome> {
  return postHitlAction(
    `/api/actions/${params.actionId}/reject`,
    {
      method: "POST",
      headers: { "Idempotency-Key": params.requestId },
      credentials: "include",
    },
    t("hitl.rejectFailed"),
  );
}
