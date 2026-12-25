import type { HitlUserRef, PendingAction } from "@fuegolab/shared/hitl";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { TSchema } from "typebox";
import Value from "typebox/value";
import { db } from "../db/client";
import {
  instanceMembers,
  pendingActions,
  user as userTable,
} from "../db/schema";
import { notify, type PresenceCheck } from "../notifications/notify";
import { normalizeDedupeKey } from "./dedupeKey";
import { expireSupersededConfirmActions } from "./expiry";
import type { HitlAppLookup } from "./nature";

export type HitlDatabase = typeof db;
export type PendingActionRow = typeof pendingActions.$inferSelect;

export interface ProposeActionInput<TPayload = unknown> {
  userId: string;
  appId: string;
  chatId: string;
  turnId: string;
  actionType: string;
  payload: TPayload;
  /**
   * Chiave di deduplica dichiarata dal dominio (`HitlHandler.computeDedupeKey`).
   * `null`/assente = nessuna deduplica. Il confronto avviene sull'indice unico parziale
   * `uq_pending_active_dedupe` su `(chat_id, turn_id, action_type, dedupe_key)`
   * `WHERE status = 'pending' AND dedupe_key IS NOT NULL` (ticket 128): O(log n), senza
   * leggere né parsare il payload delle altre righe.
   */
  dedupeKey?: string | null;
  /**
   * L'istanza della proposta (ticket 174): quella della chat, che il tool legge dal
   * proprio `ToolContext` (`chatInstanceId`). `null`/assente = chat storica senza istanza:
   * a decidere resta l'autore (`userId`). Non si legge dal database perché i tool dei
   * plugin girano su uno scoped db che `chat_sessions` non lo vede (ticket 134).
   */
  instanceId?: string | null;
  /**
   * Chi propone (ticket 174): l'autore del messaggio che ha generato il turno
   * (`ToolContext.authorId`). Assente = `userId`, il comportamento di prima del ticket.
   */
  proposedBy?: string | null;
}

export interface ProposeActionResult {
  action: PendingAction;
  deduplicated: boolean;
}

export interface SchemaValidationIssue {
  path: string;
  message: string;
}

export function toPendingActionDto(
  row: PendingActionRow,
  deps: { database?: HitlDatabase } = {},
): PendingAction {
  const database = deps.database ?? db;
  // I nomi di chi ha proposto e di chi ha deciso (ticket 174), in una query sola. La
  // lettura è viva su `user`: un membro tolto dall'istanza resta col suo nome.
  const ids = [row.proposedBy, row.decidedBy].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  const names = namesFor(database, ids);
  const ref = (id: string | null): HitlUserRef | null =>
    id ? { id, name: names.get(id) ?? id } : null;
  const proposedBy = ref(row.proposedBy);
  const decidedBy = ref(row.decidedBy);
  return {
    id: row.id,
    appId: row.appId,
    chatId: row.chatId,
    turnId: row.turnId,
    actionType: row.actionType,
    status: row.status,
    payload: JSON.parse(row.payloadJson),
    result: row.resultJson ? JSON.parse(row.resultJson) : null,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    ...(proposedBy ? { proposedBy } : {}),
    ...(decidedBy ? { decidedBy } : {}),
    // La data della decisione è `resolved_at`: su una scadenza `decided_by` è `NULL`,
    // quindi `decidedAt` resta `null` (non è stata una persona a decidere).
    decidedAt: decidedBy && row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

/**
 * I nomi delle persone coinvolte. Se il database è lo **scoped db** di un plugin
 * (ticket 134) la tabella `user` è fuori dal confine: si torna vuoto e i nomi li risolve
 * il Core quando trasmette o rilegge la proposta (`hitl_proposed` in `chat/routes`).
 */
function namesFor(
  database: HitlDatabase,
  ids: readonly string[],
): Map<string, string> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  try {
    for (const person of database
      .select({ id: userTable.id, name: userTable.name })
      .from(userTable)
      .where(inArray(userTable.id, [...ids]))
      .all()) {
      names.set(person.id, person.name);
    }
  } catch (err) {
    if (!(err instanceof Error) || err.name !== "TableBoundaryError") throw err;
  }
  return names;
}

export function validatePayloadWithSchema(
  schema: TSchema,
  payload: unknown,
): { ok: true } | { ok: false; issues: SchemaValidationIssue[] } {
  if (Value.Check(schema, payload)) {
    return { ok: true };
  }
  const issues: SchemaValidationIssue[] = [];
  for (const err of Value.Errors(schema, payload)) {
    issues.push({
      path: err.instancePath || "/",
      message: err.message,
    });
  }
  return { ok: false, issues };
}

/**
 * Propone una nuova azione HITL `pending`.
 *
 * Deduplica su `(chatId, turnId, actionType, dedupeKey)` tramite l'indice unico parziale
 * `uq_pending_active_dedupe`: nessuna scansione in memoria dei candidati, nessun parse dei
 * payload altrui. Una proposta con `dedupeKey` `null` non viene mai deduplicata.
 *
 * Nella **stessa transazione** dell'inserimento scadono le card `confirm` **superate**
 * (ticket film-v2/01): quelle di altri turni che hanno già un messaggio utente dopo. La
 * natura si risolve dall'handler registrato (`getApp`; senza, il default del registry
 * registrato all'avvio — vedi `nature.ts`), quindi anche i plugin che chiamano questa
 * funzione direttamente restano corretti.
 */
export function proposePendingAction(
  input: ProposeActionInput,
  deps: { database?: HitlDatabase; getApp?: HitlAppLookup } = {},
): ProposeActionResult {
  const database = deps.database ?? db;
  const getApp = deps.getApp;
  const dedupeKey = normalizeDedupeKey(input.dedupeKey);
  const instanceId = input.instanceId ?? null;
  const proposedBy = input.proposedBy ?? input.userId;

  return database.transaction(
    (tx) => {
      if (dedupeKey) {
        // `SELECT` sulla chiave: l'indice parziale copre esattamente queste colonne.
        const existing = tx
          .select()
          .from(pendingActions)
          .where(
            and(
              eq(pendingActions.chatId, input.chatId),
              eq(pendingActions.turnId, input.turnId),
              eq(pendingActions.actionType, input.actionType),
              eq(pendingActions.status, "pending"),
              eq(pendingActions.dedupeKey, dedupeKey),
            ),
          )
          .get();
        if (existing) {
          return {
            action: toPendingActionDto(existing, { database }),
            deduplicated: true,
          };
        }
      }

      const now = new Date();
      const [inserted] = tx
        .insert(pendingActions)
        .values({
          id: crypto.randomUUID(),
          userId: input.userId,
          instanceId,
          proposedBy,
          appId: input.appId,
          chatId: input.chatId,
          turnId: input.turnId,
          actionType: input.actionType,
          payloadJson: JSON.stringify(input.payload),
          status: "pending",
          createdAt: now,
          dedupeKey,
        })
        .returning()
        .all();

      // Solo una card **nuova** fa scadere le superate: una deduplicata non cambia il
      // discorso della chat.
      expireSupersededConfirmActions(tx, {
        chatId: input.chatId,
        turnId: input.turnId,
        getApp,
        now,
      });

      return {
        action: toPendingActionDto(inserted, { database }),
        deduplicated: false,
      };
    },
    { behavior: "immediate" },
  );
}

/**
 * Le proposte ancora `pending` di un tipo, nello stesso perimetro in cui sono valide:
 * l'**istanza** della chat (tutte le chat e tutti i membri, ticket 174) oppure, per le
 * chat storiche senza istanza, il solo autore. Nessun TTL qui: le `post` non scadono
 * per tempo e chi legge (es. `proponi_voti`, film-v2/06) deve vederle tutte per non
 * ripetere in una nuova card ciò che è già in un'altra card aperta.
 */
export function listPendingActionsByType(
  params: {
    appId: string;
    actionType: string;
    userId: string;
    instanceId?: string | null;
  },
  deps: { database?: HitlDatabase } = {},
): PendingActionRow[] {
  const database = deps.database ?? db;
  const scope = params.instanceId
    ? eq(pendingActions.instanceId, params.instanceId)
    : and(
        isNull(pendingActions.instanceId),
        eq(pendingActions.userId, params.userId),
      );
  return database
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.appId, params.appId),
        eq(pendingActions.actionType, params.actionType),
        eq(pendingActions.status, "pending"),
        scope,
      ),
    )
    .all();
}

/**
 * Le proposte già risolte (`confirmed`) di un tipo, nello stesso perimetro di
 * `listPendingActionsByType`: l'**istanza** della chat (tutte le chat e tutti i membri)
 * oppure, per le chat storiche senza istanza, il solo autore. Nessuna finestra temporale:
 * funge da memoria persistente degli esiti (es. i titoli saltati in `film.voti`).
 */
export function listResolvedActionsByType(
  params: {
    appId: string;
    actionType: string;
    userId: string;
    instanceId?: string | null;
  },
  deps: { database?: HitlDatabase } = {},
): PendingActionRow[] {
  const database = deps.database ?? db;
  const scope = params.instanceId
    ? eq(pendingActions.instanceId, params.instanceId)
    : and(
        isNull(pendingActions.instanceId),
        eq(pendingActions.userId, params.userId),
      );
  return database
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.appId, params.appId),
        eq(pendingActions.actionType, params.actionType),
        eq(pendingActions.status, "confirmed"),
        scope,
      ),
    )
    .all();
}

/**
 * Explicit cleanup hook for chat deletion (complements the DB `ON DELETE CASCADE`
 * FK on `pending_actions.chat_id`). Returns the number of deleted rows.
 */
export function cleanupPendingActionsForChat(
  userId: string,
  chatId: string,
  deps: { database?: HitlDatabase } = {},
): number {
  const database = deps.database ?? db;
  const deleted = database
    .delete(pendingActions)
    .where(
      and(
        eq(pendingActions.userId, userId),
        eq(pendingActions.chatId, chatId),
      ),
    )
    .returning({ id: pendingActions.id })
    .all();
  return deleted.length;
}

/**
 * La **notifica di una proposta HITL** (ticket 191): una riga `type: "hitl"` per ogni
 * membro dell'istanza, con il collegamento alla chat dove vive la card.
 *
 * La proposta l'ha fatta l'agente (`actorId` = `null`), quindi il destinatario è chiunque
 * sia membro — compreso chi ha chiesto la modifica: se è ancora in quella chat la presenza
 * la zittisce, altrimenti la card in chat non l'ha vista. Presenza e preferenze le applica
 * `notify()`. Restituisce quante righe sono nate.
 */
export function notifyHitlProposed(
  db: HitlDatabase,
  params: {
    action: PendingAction;
    /** Nome dell'agente che propone (es. «Curatore»). */
    agentName: string;
    /** L'istanza della chat, `null` per le chat storiche senza. */
    instanceId: string | null;
    now?: () => Date;
    newId?: () => string;
    presenceCheck?: PresenceCheck;
  },
): number {
  const { action } = params;
  const instanceId = params.instanceId;
  if (!instanceId) return 0;

  const members = db
    .select({ userId: instanceMembers.userId })
    .from(instanceMembers)
    .where(eq(instanceMembers.instanceId, instanceId))
    .all();
  if (members.length === 0) return 0;

  const title = `Il ${params.agentName} propone: ${proposalObjectLabel(action)}`;
  let written = 0;
  for (const member of members) {
    const created = notify(
      db,
      {
        instanceId,
        recipientId: member.userId,
        type: "hitl",
        title,
        link: { kind: "chat", appId: action.appId, chatId: action.chatId },
        actorId: null,
      },
      {
        ...(params.now ? { now: params.now } : {}),
        ...(params.newId ? { newId: params.newId } : {}),
        ...(params.presenceCheck ? { presenceCheck: params.presenceCheck } : {}),
      },
    );
    if (created) written += 1;
  }
  return written;
}

const PROPOSAL_LABEL_MAX = 60;

/**
 * L'**oggetto breve** di una proposta per il titolo della notifica: il primo campo
 * descrittivo del payload che i domini già usano per la card (`title`, `name`,
 * `description`, `videoTitle`, `exerciseName`, `metadata.title`, il primo artista), o
 * l'`actionType` se non ce n'è nessuno. Troncato a `PROPOSAL_LABEL_MAX` caratteri.
 */
export function proposalObjectLabel(action: PendingAction): string {
  const payload =
    action.payload && typeof action.payload === "object"
      ? (action.payload as Record<string, unknown>)
      : {};
  const metadata =
    payload.metadata && typeof payload.metadata === "object"
      ? (payload.metadata as Record<string, unknown>)
      : null;
  const raw = [
    payload.title,
    payload.name,
    payload.description,
    payload.videoTitle,
    payload.exerciseName,
    metadata?.title,
  ].find((value): value is string => typeof value === "string" && value.trim() !== "");
  const artist = Array.isArray(payload.artists)
    ? payload.artists.find(
        (value): value is string => typeof value === "string" && value.trim() !== "",
      )
    : undefined;
  const label = (raw ?? artist ?? action.actionType).trim();
  return label.length > PROPOSAL_LABEL_MAX
    ? `${label.slice(0, PROPOSAL_LABEL_MAX - 1)}…`
    : label;
}
