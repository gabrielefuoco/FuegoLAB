import type { PendingAction } from "@fuegolab/shared/hitl";
import type { Static, TSchema } from "typebox";
import type { HitlDatabase } from "./propose";

/**
 * Transazione sincrona di Drizzle su bun:sqlite.
 * È il tipo che `commit` riceve: dentro una transazione bun:sqlite non si può sospendere,
 * quindi tutte le query devono essere sincrone.
 */
export type HitlTransaction = Parameters<
  Parameters<HitlDatabase["transaction"]>[0]
>[0];

/**
 * Esclude a livello di tipo qualunque Promise/Thenable.
 * Usato sul valore restituito da `commit`: una `async function` restituisce una `Promise`,
 * quindi non è assegnabile a `SyncResult<T>` e il compilatore rifiuta l'handler.
 */
export type SyncResult<T> = T extends PromiseLike<unknown> ? never : T;

/** Contesto comune a `plan`, `commit` e `afterCommit`. */
export interface HitlActionContext<TPayload = unknown> {
  readonly userId: string;
  readonly action: PendingAction<TPayload>;
  readonly editedPayload: TPayload;
}

/**
 * Contratto HITL in tre fasi:
 *
 * 1. `plan(payload, ctx)` — **async, fuori transazione**: rete, download, magic bytes,
 *    validazioni che leggono il DB, scrittura di file temporanei. Tutto l'I/O sta qui.
 * 2. `commit(tx, plan, ctx)` — **sincrono, dentro `db.transaction`**: solo query Drizzle
 *    su `tx`. Il tipo di ritorno è `SyncResult<TResult>`: un `async commit` non compila.
 * 3. `afterCommit(result, plan, ctx)` — dopo il commit riuscito (rename, `unlink` dei file
 *    vecchi); `abortPlan(plan)` — se il claim fallisce o la transazione fa rollback
 *    (cancella i file temporanei creati da `plan`).
 */
export interface TypedHitlHandler<
  TSchemaDef extends TSchema = TSchema,
  TPlan = any,
  TResult = any,
> {
  readonly payloadSchema: TSchemaDef;
  /** Fase 1: pianificazione con I/O, fuori transazione. */
  readonly plan?: (
    payload: Static<TSchemaDef>,
    ctx: HitlActionContext<Static<TSchemaDef>>,
  ) => Promise<TPlan>;
  /** Fase 2: solo query sincrone su `tx`. Mai `async`. */
  readonly commit: (
    tx: HitlTransaction,
    plan: TPlan,
    ctx: HitlActionContext<Static<TSchemaDef>>,
  ) => SyncResult<TResult>;
  /** Fase 3a: cleanup dopo commit riuscito (sincrono, best-effort). */
  readonly afterCommit?: (
    result: TResult,
    plan: TPlan,
    ctx: HitlActionContext<Static<TSchemaDef>>,
  ) => void;
  /** Fase 3b: cleanup se il claim è perso o la transazione fallisce (sincrono, best-effort). */
  readonly abortPlan?: (plan: TPlan) => void;
  readonly reject?: (ctx: {
    userId: string;
    action: PendingAction<Static<TSchemaDef>>;
  }) => Promise<void>;
}

/**
 * Tipo "di stoccaggio" usato dal registry e dal motore HITL: payload, piano e risultato
 * sono opachi. I parametri sono `any` di proposito, così un handler tipato con uno schema
 * concreto resta assegnabile; il controllo compile-time vive in `defineHitlHandler`.
 */
export interface HitlHandler {
  readonly payloadSchema: TSchema;
  readonly plan?: (payload: any, ctx: HitlActionContext<any>) => Promise<any>;
  readonly commit: (
    tx: HitlTransaction,
    plan: any,
    ctx: HitlActionContext<any>,
  ) => SyncResult<any>;
  readonly afterCommit?: (
    result: any,
    plan: any,
    ctx: HitlActionContext<any>,
  ) => void;
  readonly abortPlan?: (plan: any) => void;
  readonly reject?: (ctx: {
    userId: string;
    action: PendingAction<any>;
  }) => Promise<void>;
}

/**
 * Helper identità: serve solo a inferire `TPlan`/`TResult` dal literal dell'handler,
 * così `defineHitlHandler({ async commit() {…} })` fallisce il typecheck.
 */
export function defineHitlHandler<
  TSchemaDef extends TSchema,
  TPlan = undefined,
  TResult = never,
>(
  handler: TypedHitlHandler<TSchemaDef, TPlan, TResult>,
): TypedHitlHandler<TSchemaDef, TPlan, TResult> {
  return handler;
}
