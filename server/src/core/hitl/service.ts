import type {
  BatchItemResult,
  BatchPartialResponse,
  HitlErrorCode,
  PendingAction,
} from "@fuegolab/shared/hitl";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { chatSessions, pendingActions } from "../db/schema";
import { ensureDefaultInstance } from "../instances/store";
import { roleOf } from "../instances/membership";
import { AppError } from "../http/errors";
import { getBackendApp } from "../registry";
import type { HitlHandler } from "../registry/types";
import {
  HitlConflictError,
  HitlHttpError,
  HitlIdempotencyConflictError,
  HitlMissingHandlerError,
  HitlNotFoundError,
  HitlValidationError,
} from "./errors";
import {
  batchItemRequestId,
  decideRedelivery,
  payloadHashOf,
  REJECT_REQUEST_HASH,
  type HitlIntent,
  type RedeliveryParams,
} from "./idempotency";
import {
  runCommitSync,
  runPlan,
  safeAbortPlan,
  safeAfterCommit,
} from "./executeHandler";
import type { HitlActionContext } from "./handlerTypes";
import { wakeHitlWaitersForActions, type HitlWakeDeps } from "./waits";
import {
  cleanupPendingActionsForChat,
  listPendingActionsByType,
  proposePendingAction,
  toPendingActionDto,
  validatePayloadWithSchema,
  type HitlDatabase,
  type PendingActionRow,
  type ProposeActionInput,
  type ProposeActionResult,
  type SchemaValidationIssue,
} from "./propose";

export {
  cleanupPendingActionsForChat,
  listPendingActionsByType,
  proposePendingAction,
  toPendingActionDto,
  validatePayloadWithSchema,
  type HitlDatabase,
  type PendingActionRow,
  type ProposeActionInput,
  type ProposeActionResult,
  type SchemaValidationIssue,
};
export type GetBackendAppFn = typeof getBackendApp;

export interface HitlDeps {
  database?: HitlDatabase;
  getApp?: GetBackendAppFn;
  wake?: HitlWakeDeps;
}

export type { HitlWakeDeps };

function resolveHandler(
  getApp: GetBackendAppFn,
  appId: string,
  actionType: string,
  failedActionId?: string,
): HitlHandler {
  const handler = getApp(appId)?.hitlHandlers[actionType];
  if (!handler) {
    throw new HitlMissingHandlerError(actionType, { failedActionId });
  }
  return handler;
}

const HITL_ERROR_CODES: ReadonlySet<string> = new Set([
  "VALIDATION",
  "NOT_FOUND",
  "HITL_CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "INTERNAL",
]);

function toHitlErrorCode(code: string): HitlErrorCode {
  return HITL_ERROR_CODES.has(code) ? (code as HitlErrorCode) : "INTERNAL";
}

/**
 * Un errore del commit diventa un errore HITL **con `failedActionId`**: senza, un piano
 * multi-passo che fallisce a metà (es. `trips.itinerary` con un `dayId` inesistente)
 * risponde con l'`AppError` nudo e chi chiama non sa quale proposta ricaricare.
 * La proposta resta `pending` (rollback), quindi `failedActionId` è proprio l'id da rileggere.
 */
function mapSingleConfirmError(err: unknown, failedActionId?: string): never {
  if (err instanceof HitlHttpError) {
    if (!failedActionId || err.failedActionId) throw err;
    throw new HitlHttpError(err.status, err.code, err.message, {
      failedActionId,
      ...(err.reason ? { reason: err.reason } : {}),
      ...(err.details !== undefined ? { details: err.details } : {}),
      ...(err.currentAction ? { currentAction: err.currentAction } : {}),
    });
  }
  if (err instanceof AppError) {
    if (err.status === 409) {
      throw new HitlConflictError(err.message, {
        reason: err.message,
        ...(failedActionId ? { failedActionId } : {}),
      });
    }
    if (!failedActionId) {
      if (HITL_ERROR_CODES.has(err.code)) {
        throw new HitlHttpError(err.status, toHitlErrorCode(err.code), err.message);
      }
      throw err;
    }
    throw new HitlHttpError(
      err.status,
      toHitlErrorCode(err.code),
      err.message,
      { failedActionId },
    );
  }
  if (
    err &&
    typeof err === "object" &&
    "status" in err &&
    (err as { status?: unknown }).status === 409
  ) {
    const message =
      err instanceof Error ? err.message : "Conflitto durante la conferma";
    throw new HitlConflictError(message, {
      reason: message,
      ...(failedActionId ? { failedActionId } : {}),
    });
  }
  throw err;
}

function abortSettledPlans(
  prepared: Array<{ handler: HitlHandler | null }>,
  settledPlans: Array<PromiseSettledResult<unknown>>,
): void {
  for (let i = 0; i < settledPlans.length; i++) {
    const settled = settledPlans[i];
    const handler = prepared[i]?.handler;
    if (settled.status === "fulfilled" && handler) {
      safeAbortPlan(handler, settled.value);
    }
  }
}

function normalizeRequestId(requestId: string | undefined | null): string | undefined {
  if (typeof requestId !== "string") return undefined;
  const trimmed = requestId.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function conflictMessage(
  status: PendingActionRow["status"],
  intent: HitlIntent,
): string {
  if (status === "rejected") return "Azione già rifiutata";
  if (status === "confirmed") return "Azione già confermata";
  if (status === "expired") {
    // Dalla revisione film-v2/01 la scadenza non nasce più da un turno nuovo ma dal
    // superamento, dal TTL 24h, dall'archivio o dalla fine di un run di routine.
    return "Azione scaduta: non è più decidibile (chat archiviata, proposta superata o 24h passate)";
  }
  return `Azione non più in attesa di ${intent === "confirm" ? "conferma" : "scarto"}`;
}

/**
 * Applica le regole di idempotenza a un'azione già risolta: replay della risposta
 * salvata (200) oppure 409 `IDEMPOTENCY_CONFLICT` / `HITL_CONFLICT` con `currentAction`.
 */
function resolveRedelivery(
  row: PendingActionRow,
  params: RedeliveryParams,
  database?: HitlDatabase,
): PendingAction {
  const action = toPendingActionDto(row, database ? { database } : {});
  const decision = decideRedelivery(row, params);

  switch (decision.kind) {
    case "replay":
      return action;
    case "idempotency-conflict":
      throw new HitlIdempotencyConflictError(
        "Chiave di idempotenza già usata con un payload diverso",
        {
          failedActionId: row.id,
          reason: "IDEMPOTENCY_CONFLICT",
          currentAction: action,
        },
      );
    case "state-conflict":
    case "pending": {
      const message = conflictMessage(row.status, params.intent);
      throw new HitlConflictError(message, {
        failedActionId: row.id,
        reason: message,
        currentAction: action,
      });
    }
  }
}

/**
 * Confirms a single pending action with the three-phase contract:
 * 1) `plan` (async, fuori transazione: I/O, download, file temporanei)
 * 2) atomic claim + `commit(tx, plan)` (sync, dentro una transazione SQLite)
 * 3) `afterCommit` se il commit riesce, `abortPlan` se il claim è perso o la tx fallisce
 */
/**
 * L'istanza di una proposta HITL (ticket 171, 174): quella della chat che l'ha generata,
 * oppure — per chat legacy senza `instance_id` — l'istanza di default dell'app.
 */
function instanceIdForAction(
  database: HitlDatabase,
  params: {
    appId: string;
    userId: string;
    chatId: string;
    instanceId?: string | null;
  },
): string {
  if (params.instanceId) return params.instanceId;
  const chat = database
    .select({ instanceId: chatSessions.instanceId })
    .from(chatSessions)
    .where(eq(chatSessions.id, params.chatId))
    .get();
  if (chat?.instanceId) return chat.instanceId;
  return (
    ensureDefaultInstance(database, {
      userId: params.userId,
      appId: params.appId,
    })?.id ?? ""
  );
}

/**
 * La proposta è dell'**istanza** (ticket 174): la può toccare qualunque suo membro —
 * titolare o membro. Per le proposte legacy senza istanza resta l'autore (`user_id`),
 * come prima del ticket. La stessa regola di `canAccessChat`: fuori si risponde 404.
 */
export function canDecideAction(
  database: HitlDatabase,
  row: PendingActionRow,
  userId: string,
): boolean {
  const instanceId = actionInstanceId(database, row);
  if (instanceId) return roleOf(database, instanceId, userId) !== null;
  return row.userId === userId;
}

function actionInstanceId(
  database: HitlDatabase,
  row: PendingActionRow,
): string | null {
  if (row.instanceId) return row.instanceId;
  const chat = database
    .select({ instanceId: chatSessions.instanceId })
    .from(chatSessions)
    .where(eq(chatSessions.id, row.chatId))
    .get();
  return chat?.instanceId ?? null;
}

/**
 * Carica la proposta e verifica che l'utente possa deciderla. Un non-membro riceve
 * `404` (`HitlNotFoundError`), senza confermare che l'id esiste.
 */
export function findActionForUser(
  database: HitlDatabase,
  actionId: string,
  userId: string,
  failedActionId?: string,
): PendingActionRow {
  const row = database
    .select()
    .from(pendingActions)
    .where(eq(pendingActions.id, actionId))
    .get();
  if (!row || !canDecideAction(database, row, userId)) {
    throw new HitlNotFoundError(
      "Azione non trovata",
      failedActionId ? { failedActionId } : {},
    );
  }
  return row;
}

export async function confirmAction(
  params: {
    userId: string;
    actionId: string;
    editedPayload: unknown;
    /** Chiave di idempotenza della richiesta (opzionale per i client legacy). */
    requestId?: string;
  },
  deps: HitlDeps = {},
): Promise<PendingAction> {
  const database = deps.database ?? db;
  const getApp = deps.getApp ?? getBackendApp;
  const { userId, actionId, editedPayload } = params;
  const requestId = normalizeRequestId(params.requestId);
  const requestHash = payloadHashOf(editedPayload);
  const redelivery: Omit<RedeliveryParams, "intent"> = {
    requestId,
    requestHash,
  };

  const row = findActionForUser(database, actionId, userId);

  if (row.status !== "pending") {
    return resolveRedelivery(row, { ...redelivery, intent: "confirm" }, database);
  }

  const handler = resolveHandler(getApp, row.appId, row.actionType);

  const validation = validatePayloadWithSchema(
    handler.payloadSchema,
    editedPayload,
  );
  if (!validation.ok) {
    throw new HitlValidationError("Payload non valido", {
      failedActionId: actionId,
      details: validation.issues,
    });
  }

  const action = toPendingActionDto(row, { database });
  const instanceId = instanceIdForAction(database, {
    appId: row.appId,
    userId,
    chatId: row.chatId,
    instanceId: row.instanceId,
  });
  const ctx: HitlActionContext = { userId, instanceId, action, editedPayload };

  // Fase 1: pianificazione async, fuori transazione (I/O, download, file temporanei).
  const plan = await runPlan(handler, editedPayload, ctx);

  let result: unknown;
  let txOutcome: {
    dto: PendingAction;
    claimed: boolean;
    current?: PendingActionRow;
  };
  try {
    txOutcome = database.transaction(
      (tx) => {
        const resolvedAt = new Date();
        const claimedRows = tx
          .update(pendingActions)
          .set({
            payloadJson: JSON.stringify(editedPayload),
            status: "confirmed",
            resolvedAt,
            // Chi ha deciso (ticket 174): qualunque membro dell'istanza, non solo l'autore.
            decidedBy: userId,
            requestId: requestId ?? null,
            payloadHash: requestHash,
          })
          .where(
            and(
              eq(pendingActions.id, actionId),
              eq(pendingActions.status, "pending"),
            ),
          )
          .returning({ id: pendingActions.id })
          .all();

        if (claimedRows.length === 0) {
          const current = tx
            .select()
            .from(pendingActions)
            .where(eq(pendingActions.id, actionId))
            .get();

          if (!current) {
            throw new HitlNotFoundError("Azione non trovata");
          }
          return {
            dto: toPendingActionDto(current, { database }),
            claimed: false as const,
            current,
          };
        }

        // Fase 2: commit sincrono dentro la transazione, con la transazione esplicita.
        try {
          result = runCommitSync(row.actionType, handler, tx, plan, ctx);
        } catch (err) {
          mapSingleConfirmError(err, actionId);
        }

        const [updated] = tx
          .update(pendingActions)
          .set({ resultJson: JSON.stringify(result) })
          .where(eq(pendingActions.id, actionId))
          .returning()
          .all();

        return {
          dto: toPendingActionDto(updated, { database }),
          claimed: true,
        };
      },
      { behavior: "immediate" },
    );
  } catch (err) {
    // Rollback o claim perso: i file temporanei del piano non devono restare su disco.
    safeAbortPlan(handler, plan);
    throw err;
  }

  if (!txOutcome.claimed) {
    // Un'altra richiesta ha già risolto l'azione: il piano di questa richiesta è sprecato.
    safeAbortPlan(handler, plan);
    return resolveRedelivery(
      txOutcome.current ?? row,
      { ...redelivery, intent: "confirm" },
      database,
    );
  }

  // Fase 3: cleanup post-commit (rename copertina, unlink vecchi file).
  safeAfterCommit(handler, result, plan, ctx);

  wakeHitlWaitersForActions(database, [txOutcome.dto], deps.wake);

  return txOutcome.dto;
}

/**
 * Rejects a single pending action with atomic claim and idempotency.
 */
export async function rejectAction(
  params: { userId: string; actionId: string; requestId?: string },
  deps: HitlDeps = {},
): Promise<PendingAction> {
  const database = deps.database ?? db;
  const getApp = deps.getApp ?? getBackendApp;
  const { userId, actionId } = params;
  const requestId = normalizeRequestId(params.requestId);
  const redelivery: Omit<RedeliveryParams, "intent"> = {
    requestId,
    requestHash: REJECT_REQUEST_HASH,
  };

  const row = findActionForUser(database, actionId, userId);

  if (row.status !== "pending") {
    return resolveRedelivery(row, { ...redelivery, intent: "reject" }, database);
  }

  const handler = resolveHandler(getApp, row.appId, row.actionType);

  const claimOutcome = database.transaction(
    (tx) => {
      const [claimedRow] = tx
        .update(pendingActions)
        .set({
          status: "rejected",
          resolvedAt: new Date(),
          decidedBy: userId,
          requestId: requestId ?? null,
          payloadHash: REJECT_REQUEST_HASH,
        })
        .where(
          and(
            eq(pendingActions.id, actionId),
            eq(pendingActions.status, "pending"),
          ),
        )
        .returning()
        .all();

      if (!claimedRow) {
        const current = tx
          .select()
          .from(pendingActions)
          .where(eq(pendingActions.id, actionId))
          .get();

        if (!current) {
          throw new HitlNotFoundError("Azione non trovata");
        }
        return {
          dto: toPendingActionDto(current, { database }),
          claimed: false as const,
          current,
        };
      }

      return {
        dto: toPendingActionDto(claimedRow, { database }),
        claimed: true as const,
      };
    },
    { behavior: "immediate" },
  );

  if (!claimOutcome.claimed) {
    return resolveRedelivery(
      claimOutcome.current,
      { ...redelivery, intent: "reject" },
      database,
    );
  }

  if (handler.reject) {
    try {
      await handler.reject({ userId, action: claimOutcome.dto });
    } catch (err) {
      database
        .update(pendingActions)
        .set({
          status: "pending",
          resolvedAt: null,
          decidedBy: null,
          requestId: null,
          payloadHash: null,
        })
        .where(
          and(
            eq(pendingActions.id, actionId),
            eq(pendingActions.status, "rejected"),
          ),
        )
        .run();
      throw err;
    }
  }

  wakeHitlWaitersForActions(database, [claimOutcome.dto], deps.wake);

  return claimOutcome.dto;
}

export type BatchConfirmMode = "atomic" | "partial";

/** Esito del batch: 200 con la lista delle azioni, oppure 207 Multi-Status. */
export interface BatchConfirmResult {
  status: 200 | 207;
  body: PendingAction[] | BatchPartialResponse;
}

function assertValidBatch(
  items: Array<{ id: string; payload: unknown }>,
): void {
  if (!Array.isArray(items) || items.length === 0) {
    throw new HitlValidationError("Nessuna azione da confermare");
  }

  const seenIds = new Set<string>();
  for (const item of items) {
    if (seenIds.has(item.id)) {
      throw new HitlValidationError(
        `ID azione duplicato nel batch: ${item.id}`,
        { failedActionId: item.id },
      );
    }
    seenIds.add(item.id);
  }
}

/**
 * Regola 2 applicata al batch: la stessa chiave `<requestId>#<index>` non può puntare
 * a un'azione diversa da quella già risolta con quella chiave (bug del client che
 * ricicla la requestId per un altro batch). Stesso item + payload diverso è già
 * intercettato per item da `decideRedelivery`.
 */
function assertBatchKeyNotReused(
  database: HitlDatabase,
  params: {
    requestId?: string;
    items: Array<{ id: string; payload: unknown }>;
  },
): void {
  if (!params.requestId) return;

  for (let index = 0; index < params.items.length; index++) {
    const itemKey = batchItemRequestId(params.requestId, index);
    // La chiave è del client che ha fatto la richiesta (la genera lui): si cerca su
    // tutte le righe, non più solo su quelle dell'autore — a confermare può essere un
    // altro membro dell'istanza (ticket 174).
    const recorded = database
      .select({ id: pendingActions.id })
      .from(pendingActions)
      .where(eq(pendingActions.requestId, itemKey))
      .get();

    if (recorded && recorded.id !== params.items[index].id) {
      throw new HitlIdempotencyConflictError(
        "Chiave di idempotenza del batch già usata con item diversi",
        {
          failedActionId: params.items[index].id,
          reason: "IDEMPOTENCY_CONFLICT",
        },
      );
    }
  }
}

interface PreparedBatchItem {
  item: { id: string; payload: unknown };
  row: PendingActionRow;
  /** Istanza della proposta (ticket 171), risolta una volta per item. */
  instanceId: string;
  handler: HitlHandler | null;
  requestId?: string;
  requestHash: string;
  /** Presente se l'item era già risolto: risposta salvata da restituire (replay). */
  replay: PendingAction | null;
}

/**
 * `mode: "atomic"`: tutti gli item in una sola transazione. O tutto committa (200),
 * o il rollback è totale (409/404/400 con `failedActionId`). I piani (I/O) restano
 * fuori dalla transazione, come nel flusso Propose & Commit.
 */
async function batchConfirmAtomic(
  params: {
    userId: string;
    items: Array<{ id: string; payload: unknown }>;
    requestId?: string;
  },
  deps: HitlDeps,
): Promise<BatchConfirmResult> {
  const database = deps.database ?? db;
  const getApp = deps.getApp ?? getBackendApp;
  const { userId } = params;
  const requestId = normalizeRequestId(params.requestId);

  const prepared: PreparedBatchItem[] = params.items.map((item, index) => {
    const itemRequestId = requestId
      ? batchItemRequestId(requestId, index)
      : undefined;
    const requestHash = payloadHashOf(item.payload);

    const row = findActionForUser(database, item.id, userId, item.id);

    if (row.status !== "pending") {
      // Replay idempotente della risposta salvata, o 409 esplicito con `currentAction`.
      const replay = resolveRedelivery(
        row,
        {
          requestId: itemRequestId,
          requestHash,
          intent: "confirm",
        },
        database,
      );
      return {
        item,
        row,
        instanceId: "",
        handler: null,
        requestId: itemRequestId,
        requestHash,
        replay,
      };
    }

    const handler = resolveHandler(getApp, row.appId, row.actionType, item.id);
    const validation = validatePayloadWithSchema(
      handler.payloadSchema,
      item.payload,
    );
    if (!validation.ok) {
      throw new HitlValidationError(
        `Payload non valido per l'item ${item.id}`,
        { failedActionId: item.id, details: validation.issues },
      );
    }

    return {
      item,
      row,
      instanceId: instanceIdForAction(database, {
        appId: row.appId,
        userId,
        chatId: row.chatId,
        instanceId: row.instanceId,
      }),
      handler,
      requestId: itemRequestId,
      requestHash,
      replay: null,
    };
  });

  // Fase 1 del batch: pianifica tutto l'I/O fuori dalla transazione SQLite.
  const settledPlans = await Promise.allSettled(
    prepared.map(async (entry) => {
      if (entry.replay || !entry.handler) return undefined;
      return runPlan(entry.handler, entry.item.payload, {
        userId,
        instanceId: entry.instanceId,
        action: toPendingActionDto(entry.row, { database }),
        editedPayload: entry.item.payload,
      });
    }),
  );

  const plansList: unknown[] = [];
  for (let i = 0; i < settledPlans.length; i++) {
    const settled = settledPlans[i];
    if (settled.status === "rejected") {
      const failedId = prepared[i].item.id;
      const reason =
        settled.reason instanceof Error
          ? settled.reason.message
          : String(settled.reason);
      // I piani già creati dagli altri item non devono lasciare file orfani.
      abortSettledPlans(prepared, settledPlans);
      throw new HitlConflictError(
        `Batch confirm fallito sull'item ${failedId}: ${reason}`,
        { failedActionId: failedId, reason },
      );
    }
    plansList.push(settled.value);
  }

  const postCommitTargets: Array<{
    handler: HitlHandler;
    result: unknown;
    plan: unknown;
    ctx: HitlActionContext;
  }> = [];
  const committed: PendingAction[] = [];
  const newlyCommitted: PendingAction[] = [];

  try {
    database.transaction(
      (tx) => {
        const resolvedAt = new Date();

        for (let i = 0; i < prepared.length; i++) {
          const entry = prepared[i];
          const { item, row, handler } = entry;

          if (entry.replay) {
            committed.push(entry.replay);
            continue;
          }
          if (!handler) continue;

          const plan = plansList[i];
          const ctx: HitlActionContext = {
            userId,
            instanceId: entry.instanceId,
            action: toPendingActionDto(row, { database }),
            editedPayload: item.payload,
          };

          const claimedRows = tx
            .update(pendingActions)
            .set({
              payloadJson: JSON.stringify(item.payload),
              status: "confirmed",
              resolvedAt,
              decidedBy: userId,
              requestId: entry.requestId ?? null,
              payloadHash: entry.requestHash,
            })
            .where(
              and(
                eq(pendingActions.id, item.id),
                eq(pendingActions.status, "pending"),
              ),
            )
            .returning({ id: pendingActions.id })
            .all();

          if (claimedRows.length === 0) {
            const current = tx
              .select()
              .from(pendingActions)
              .where(eq(pendingActions.id, item.id))
              .get();

            if (!current) {
              throw new HitlNotFoundError("Azione non trovata", {
                failedActionId: item.id,
              });
            }

            committed.push(
              resolveRedelivery(
                current,
                {
                  requestId: entry.requestId,
                  requestHash: entry.requestHash,
                  intent: "confirm",
                },
                database,
              ),
            );
            continue;
          }

          let result: unknown;
          try {
            result = runCommitSync(row.actionType, handler, tx, plan, ctx);
          } catch (err) {
            if (err instanceof HitlHttpError && err.status === 500) {
              throw err;
            }
            const reason = err instanceof Error ? err.message : String(err);
            throw new HitlConflictError(
              `Batch confirm fallito sull'item ${item.id}: ${reason}`,
              { failedActionId: item.id, reason },
            );
          }

          const [updated] = tx
            .update(pendingActions)
            .set({ resultJson: JSON.stringify(result) })
            .where(eq(pendingActions.id, item.id))
            .returning()
            .all();

          const dto = toPendingActionDto(updated, { database });
          postCommitTargets.push({ handler, result, plan, ctx });
          committed.push(dto);
          newlyCommitted.push(dto);
        }
      },
      { behavior: "immediate" },
    );
  } catch (err) {
    // Rollback del batch: nessun effetto, quindi tutti i piani vanno abortiti.
    for (let i = 0; i < prepared.length; i++) {
      const handler = prepared[i].handler;
      if (handler) safeAbortPlan(handler, plansList[i]);
    }
    throw err;
  }

  for (const target of postCommitTargets) {
    safeAfterCommit(target.handler, target.result, target.plan, target.ctx);
  }

  wakeHitlWaitersForActions(database, newlyCommitted, deps.wake);

  return { status: 200, body: committed };
}

function failedBatchItem(
  id: string,
  err: HitlHttpError,
): BatchItemResult {
  return {
    id,
    ok: false,
    status: err.status as 400 | 404 | 409 | 500,
    code: err.code,
    message: err.message,
    ...(err.currentAction ? { currentAction: err.currentAction } : {}),
  };
}

/**
 * `mode: "partial"` (default, ticket 141): un item alla volta, ognuno nella propria
 * transazione breve. Gli item falliti non annullano quelli già committati: l'esito è
 * per item (207 se misto, 200 se tutti ok, il primo errore se nessuno è passato).
 *
 * Ogni item usa la sotto-chiave `<requestId>#<index>`: un retry dello stesso batch
 * dopo una caduta di rete non riesegue mai gli item già committati.
 */
async function batchConfirmPartial(
  params: {
    userId: string;
    items: Array<{ id: string; payload: unknown }>;
    requestId?: string;
  },
  deps: HitlDeps,
): Promise<BatchConfirmResult> {
  const requestId = normalizeRequestId(params.requestId);
  const results: BatchItemResult[] = [];
  let firstError: HitlHttpError | null = null;

  for (let index = 0; index < params.items.length; index++) {
    const item = params.items[index];
    try {
      const action = await confirmAction(
        {
          userId: params.userId,
          actionId: item.id,
          editedPayload: item.payload,
          requestId: requestId
            ? batchItemRequestId(requestId, index)
            : undefined,
        },
        deps,
      );
      results.push({ id: item.id, ok: true, status: 200, action });
    } catch (err) {
      if (!(err instanceof HitlHttpError)) {
        throw err;
      }
      firstError ??= err;
      results.push(failedBatchItem(item.id, err));
    }
  }

  const succeeded = results.filter((entry) => entry.ok).length;
  const failed = results.length - succeeded;

  if (failed === 0) {
    const actions: PendingAction[] = [];
    for (const entry of results) {
      if (entry.ok) actions.push(entry.action);
    }
    return { status: 200, body: actions };
  }

  if (succeeded === 0 && firstError) {
    throw firstError;
  }

  return {
    status: 207,
    body: { mode: "partial", succeeded, failed, results },
  };
}

/**
 * Conferma un batch di azioni.
 *
 * - `mode: "partial"` (default): una transazione breve per item, 207 se l'esito è misto;
 * - `mode: "atomic"`: una sola transazione, 200 o rollback totale.
 *
 * `requestId` rende la richiesta idempotente: replicala dopo una caduta di rete e gli
 * item già committati rispondono con la risposta salvata.
 */
export async function batchConfirmActions(
  params: {
    userId: string;
    items: Array<{ id: string; payload: unknown }>;
    requestId?: string;
    mode?: BatchConfirmMode;
  },
  deps: HitlDeps = {},
): Promise<BatchConfirmResult> {
  assertValidBatch(params.items);
  assertBatchKeyNotReused(deps.database ?? db, {
    requestId: normalizeRequestId(params.requestId),
    items: params.items,
  });

  if (params.mode === "atomic") {
    return batchConfirmAtomic(params, deps);
  }
  return batchConfirmPartial(params, deps);
}
