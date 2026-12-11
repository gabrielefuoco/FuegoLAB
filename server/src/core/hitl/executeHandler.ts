import { HitlHttpError } from "./errors";
import type {
  HitlActionContext,
  HitlHandler,
  HitlTransaction,
} from "./handlerTypes";

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * Esegue `plan` (async, fuori transazione). Se l'handler non ne dichiara uno, il piano è
 * `undefined`.
 */
export async function runPlan(
  handler: HitlHandler,
  payload: unknown,
  ctx: HitlActionContext,
): Promise<unknown> {
  if (!handler.plan) return undefined;
  return await handler.plan(payload, ctx);
}

/**
 * Esegue `commit` dentro la transazione SQLite sincrona.
 *
 * Il tipo `SyncResult<TResult>` impedisce già a compile-time un `async commit`; questa
 * cintura di sicurezza intercetta solo il caso in cui qualcuno aggiri il compilatore con
 * un cast (`as any`) e restituisca una Promise.
 */
export function runCommitSync(
  actionType: string,
  handler: HitlHandler,
  tx: HitlTransaction,
  plan: unknown,
  ctx: HitlActionContext,
): unknown {
  const outcome = handler.commit(tx, plan, ctx);
  if (isThenable(outcome)) {
    // Evita unhandledRejection se qualcuno ha forzato un `async` via `as any`
    void Promise.resolve(outcome).catch(() => {});
    throw new HitlHttpError(
      500,
      "INTERNAL",
      `Handler HITL "${actionType}.commit" ha restituito una Promise dentro db.transaction`,
    );
  }
  return outcome;
}

export function safeAfterCommit(
  handler: HitlHandler,
  result: unknown,
  plan: unknown,
  ctx: HitlActionContext,
): void {
  if (!handler.afterCommit) return;
  try {
    handler.afterCommit(result, plan, ctx);
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "hitl_after_commit_error",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

export function safeAbortPlan(handler: HitlHandler, plan: unknown): void {
  if (!handler.abortPlan) return;
  try {
    handler.abortPlan(plan);
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "hitl_abort_plan_error",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}
