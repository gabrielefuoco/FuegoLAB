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

/**
 * Natura di una card HITL (ticket film-v2/01).
 *
 * - `confirm`: l'agente chiede prima di fare e aspetta la decisione (`hitl_wait`);
 *   la card ha le regole di scadenza piene (superamento + TTL 24h, vedi `expiry.ts`).
 * - `post`: la card è un messaggio da leggere/compilare quando si vuole; non scade mai
 *   per tempo, superamento o fine run di routine, non apre attese e si accumula.
 *
 * La natura vive **solo sull'handler** (nessuna colonna nuova in `pending_actions`): il
 * Core la risolve a runtime dall'handler registrato per `(appId, actionType)`. Assente =
 * `confirm`, il comportamento storico.
 */
export type HitlCardNature = "post" | "confirm";

/** Contesto comune a `plan`, `commit` e `afterCommit`. */
export interface HitlActionContext<TPayload = unknown> {
  readonly userId: string;
  /**
   * L'istanza della chat che ha generato la proposta (ticket 171): i dati del plugin
   * vivono nell'istanza, non dell'utente. Risolta dal Core da `chat_sessions.instance_id`
   * (o dall'istanza di default dell'app) e passata a `plan`/`commit`/`afterCommit`.
   */
  readonly instanceId: string;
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
  /** Natura della card (`confirm` se assente): vedi `HitlCardNature`. */
  readonly nature?: HitlCardNature;
  /**
   * Identità di dominio della proposta (ticket 128): due proposte con la stessa chiave,
   * nello stesso turno e per lo stesso `actionType`, sono la stessa card.
   *
   * Si calcola **solo** dal payload: nessuna query, nessun I/O (viene chiamata prima
   * dell'INSERT). Restituire `null` quando l'identità non è certa: meglio nessuna
   * deduplica che una chiave ambigua che nasconde una proposta legittima.
   */
  readonly computeDedupeKey?: (payload: Static<TSchemaDef>) => string | null;
  /**
   * Chiavi di dominio della card (ticket film-v2/02), ricavate dal **payload**: es.
   * `"film:cure:<profilo>"` per una proposta di riga, `"film:profilo:<id>"` per
   * l'eliminazione di un profilo.
   *
   * Servono a far scadere la card quando un'azione **diretta** (PUT/DELETE) cambia lo
   * stesso stato: il chiamante passa i propri topic a `invalidatePendingActionsByTopics`
   * e il Core scade le `confirm` pending che ne condividono almeno uno. Nome al plurale
   * perché una card può abbracciare più chiavi (es. riga + profilo); chi ne ha una sola
   * restituisce una stringa.
   *
   * Si calcola **solo** dal payload: nessuna query, nessun I/O. Assente = la card non è
   * soggetta a invalidazione (resta valida finché l'utente decide, o per sempre se `post`).
   * L'invalidazione vale anche per i `post` che dichiarano topic (film-v2/04): un `post`
   * senza topic resta invece intoccato da qualunque azione diretta.
   */
  readonly topics?: (
    payload: Static<TSchemaDef>,
  ) => string | string[] | null | undefined;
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
  /** Natura della card (`confirm` se assente): vedi `HitlCardNature`. */
  readonly nature?: HitlCardNature;
  /** Identità di dominio della proposta (ticket 128); default: nessuna deduplica. */
  readonly computeDedupeKey?: (payload: any) => string | null;
  /** Chiavi di dominio che la card rappresenta (ticket film-v2/02); assente = mai invalidata. */
  readonly topics?: (payload: any) => string | string[] | null | undefined;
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
