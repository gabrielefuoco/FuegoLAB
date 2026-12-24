import { and, asc, eq, inArray, or } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../auth/types";
import { makeChatTitle } from "../chat/prompt";
import { startDurableTurn } from "../chat/turns";
import { afterTurnDrain } from "../chat/queueDrain";
import { db as defaultDb } from "../db/client";
import { pendingActions } from "../db/schema";
import type { AutomationEnv } from "../env";
import { defineRoute } from "../http/defineRoute";
import { getRequestId, jsonError } from "../http/errors";
import { MAX_MESSAGE_CHARS } from "../http/rateLimit";
import {
  createInstanceResolver,
  requestInstanceId,
} from "../instances/request";
import { listAccessibleInstanceIds } from "../instances/access";
import {
  confirmAction,
  findActionForUser,
  HitlHttpError,
  rejectAction,
  toPendingActionDto,
  type HitlDeps,
} from "../hitl";
import { expireOverdueConfirmActions } from "../hitl/expiry";
import type { ProviderHost } from "../providers/types";
import type { BackendAppDefinition } from "../registry/types";
import { createAutomationQuota } from "./quota";
import {
  automationKey,
  chatBusyRetryAfterMs,
  findAutomationMessage,
  findOrCreateAutomationChat,
  readDelivery,
  releaseExpiredAutomationKey,
  runAutomationTurn,
} from "./turns";

/**
 * La **porta locale** (ticket 151): quattro rotte, nessuna identità nuova, nessuno store
 * nuovo.
 *
 * | metodo | percorso                                    | cosa fa                                  |
 * | ------ | ------------------------------------------- | ---------------------------------------- |
 * | `POST` | `/api/v1/agents/:appId/:agentId/messages`    | accoda un turno → `202 { messageId, deliveryId }` |
 * | `GET`  | `/api/v1/deliveries/:deliveryId`             | stato, errore e `answer` del turno        |
 * | `GET`  | `/api/v1/pending`                            | le `pending_actions` ancora aperte        |
 * | `POST` | `/api/v1/pending/:id/answer`                 | conferma o rifiuta una proposta           |
 *
 * Il delivery **è** il turno (`deliveryId === chat_turns.id`): la lettura dell'esito non
 * tiene stato proprio, e la chiave di idempotenza è `chat_messages.client_message_id`
 * (ticket 122) dentro una finestra di 24h. Vedi `docs/automation.md`.
 */

/** Chiave d'idempotenza di uno script: 1–128 caratteri, come il contratto OpenBot. */
export const MAX_AUTOMATION_KEY_CHARS = 128;

export interface AutomationRoutesDeps {
  db?: typeof defaultDb;
  sessionHost: ProviderHost;
  getApp: (appId: string) => BackendAppDefinition | undefined;
  env: AutomationEnv;
  dataDir?: string;
  now?: () => Date;
  /** Override della quota (test). Default: `env.requestsPerHour`. */
  requestsPerHour?: number;
  /** Orologio della finestra di quota (test): separato da `now`, che è quello dei dati. */
  quotaNow?: () => Date;
  /** Avvio del turno in background; iniettabile nei test che non vogliono una sessione. */
  launchTurn?: typeof runAutomationTurn;
}

function chatBusyResponse(c: Context<AppEnv>, retryAfterMs: number): Response {
  const requestId = getRequestId(c);
  c.header("X-Request-Id", requestId);
  c.header("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  return c.json(
    {
      code: "CHAT_BUSY",
      message:
        "La chat dell'agente è occupata da un altro turno: riprova fra poco.",
      requestId,
      retryAfterMs,
    },
    409,
  );
}

const AgentParams = Type.Object({
  appId: Type.String({ minLength: 1, maxLength: 64 }),
  agentId: Type.String({ minLength: 1, maxLength: 64 }),
});

const SendMessageBody = Type.Object({
  content: Type.String({ minLength: 1, maxLength: MAX_MESSAGE_CHARS }),
  /** Retry key dello script: stesso id → stesso `deliveryId`, per 24h. */
  clientMessageId: Type.Optional(
    Type.String({ minLength: 1, maxLength: MAX_AUTOMATION_KEY_CHARS }),
  ),
  /**
   * Istanza della porta (ticket 210): stesso schema delle altre rotte (`?instance=<id>`
   * nell'URL oppure `instanceId`/`instance` nel corpo). Senza, l'istanza di default
   * dell'app per il chiamante.
   */
  instanceId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  instance: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
});

const DeliveryParams = Type.Object({
  deliveryId: Type.String({ minLength: 1, maxLength: 128 }),
});

const PendingParams = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
});

const AnswerBody = Type.Object({
  /** Default `confirm`: uno script che risponde a una domanda sta confermando. */
  decision: Type.Optional(
    Type.Union([Type.Literal("confirm"), Type.Literal("reject")]),
  ),
  /** Payload dell'handler HITL (l'azione confermata, con le modifiche). */
  payload: Type.Optional(Type.Unknown()),
  /** Risposta testuale a una domanda: diventa `{ answer }` come payload. */
  answer: Type.Optional(Type.String({ maxLength: MAX_MESSAGE_CHARS })),
  requestId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
});

/** Il payload salvato con la proposta (JSON), `undefined` se non è JSON valido. */
function parseStoredPayload(raw: string | null | undefined): unknown {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function isUniqueKeyViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("UNIQUE constraint failed") &&
    message.includes("chat_messages")
  );
}

export function createAutomationRoutes(deps: AutomationRoutesDeps): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const dataDir = deps.dataDir;
  const launchTurn = deps.launchTurn ?? runAutomationTurn;
  const resolveInstance = createInstanceResolver(db);
  const router = new Hono<AppEnv>();

  // Quota oraria per token: le letture non consumano (regola 8).
  //
  // Vale **solo** per le rotte della porta locale (i due POST qui sotto): questo router è
  // montato su `/` e un `use("*")` diventerebbe un middleware su ogni rotta registrata
  // dopo (plugin, workspace, artefatti, routine…) — il collaudo dal vivo l'ha visto:
  // 60 scritture/ora del browser e la PWA andava in 429. Il prefisso `/v1/agents/*` e
  // `/v1/pending/*` è nostro e basta (le GET non consumano comunque).
  const quota = createAutomationQuota({
    limit: deps.requestsPerHour ?? deps.env.requestsPerHour,
    ...(deps.quotaNow ? { now: deps.quotaNow } : {}),
  });
  router.use("/v1/agents/*", quota);
  router.use("/v1/pending/*", quota);

  // POST /api/v1/agents/:appId/:agentId/messages
  defineRoute(router, {
    method: "post",
    path: "/v1/agents/:appId/:agentId/messages",
    params: AgentParams,
    body: SendMessageBody,
    status: 202,
    handler: ({ c, user, params, body }) => {
      const appDef = deps.getApp(params.appId);
      const agent = appDef?.agents[params.agentId];
      // Agente sconosciuto o fuori allowlist: `404`, come se non esistesse. La porta non
      // pubblicizza cosa c'è dietro (stessa scelta fatta per `AUTOMATION=off`).
      if (!appDef || !agent) {
        return jsonError(c, "NOT_FOUND", "Agente non trovato", 404);
      }
      const allowlist = deps.env.agents;
      if (allowlist && !allowlist.includes(`${params.appId}/${params.agentId}`)) {
        return jsonError(c, "NOT_FOUND", "Agente non trovato", 404);
      }

      const content = body.content.trim();
      if (!content) {
        return jsonError(c, "VALIDATION", "Messaggio vuoto", 400);
      }

      // L'istanza si risolve dopo le difese della porta (agente/allowlist), con la
      // convenzione unica: `?instance=` o `instanceId` nel corpo, altrimenti la default.
      const instanceId = requestInstanceId(
        c,
        user,
        params.appId,
        resolveInstance,
        body,
      );

      const key = body.clientMessageId
        ? automationKey(body.clientMessageId)
        : null;

      // Idempotenza (regola 6): la ricevuta è in `chat_messages`, non in una mappa.
      if (key) {
        const existing = findAutomationMessage(db, {
          userId: user.id,
          appId: params.appId,
          agentId: params.agentId,
          clientMessageId: key,
          instanceId,
          now: now(),
        });
        if (existing) {
          return c.json(
            { messageId: existing.id, deliveryId: existing.turnId },
            202,
          );
        }
      }

      const chat = findOrCreateAutomationChat(db, {
        userId: user.id,
        appId: params.appId,
        agentId: params.agentId,
        instanceId,
        dataDir,
        now: now(),
      });

      const turnId = crypto.randomUUID();
      const messageId = crypto.randomUUID();

      // Scadenza pigra delle chiavi fuori finestra: l'indice unico è `(chat_id, chiave)`,
      // e un lavoro di ieri non deve bloccare quello di oggi.
      if (key) {
        releaseExpiredAutomationKey(db, {
          chatId: chat.id,
          clientMessageId: key,
          now: now(),
        });
      }

      let started;
      try {
        started = startDurableTurn(db, {
          turnId,
          chatId: chat.id,
          userId: user.id,
          messageId,
          content,
          clientMessageId: key,
          title: chat.title === "Nuova chat" ? makeChatTitle(content) : undefined,
        });
      } catch (err) {
        // Corsa sulla stessa chiave: due retry in parallelo, uno solo ha vinto l'insert.
        if (key && isUniqueKeyViolation(err)) {
          const existing = findAutomationMessage(db, {
            userId: user.id,
            appId: params.appId,
            agentId: params.agentId,
            clientMessageId: key,
            instanceId,
            now: now(),
          });
          if (existing) {
            return c.json(
              { messageId: existing.id, deliveryId: existing.turnId },
              202,
            );
          }
        }
        if (err instanceof Error && err.message.includes("chat_turns")) {
          return chatBusyResponse(
            c,
            chatBusyRetryAfterMs(db, { chatId: chat.id, now: now() }),
          );
        }
        throw err;
      }

      if (!started.ok) {
        return chatBusyResponse(
          c,
          chatBusyRetryAfterMs(db, { chatId: chat.id, now: now() }),
        );
      }

      // Il turno corre senza client: la risposta `202` è già la ricevuta, e chi vuole
      // l'esito legge `/api/v1/deliveries/:id`. Nessuna attesa, nessun SSE. A turno finito
      // il drain riprende la coda della chat (ticket 152): uno script non deve lasciare in
      // fila i messaggi che aspettavano il suo turno.
      void Promise.resolve(
        launchTurn(
          { db, sessionHost: deps.sessionHost, getApp: deps.getApp, dataDir },
          {
            userId: user.id,
            appId: params.appId,
            agentId: params.agentId,
            chatId: chat.id,
            chatTitle: chat.title,
            turnId,
            assistantMessageId: crypto.randomUUID(),
            content,
          },
        ),
      )
        .catch(() => {})
        .finally(() => {
          afterTurnDrain(
            {
              db,
              sessionHost: deps.sessionHost,
              getApp: deps.getApp,
              dataDir,
            },
            chat.id,
          );
        });

      return { messageId, deliveryId: turnId };
    },
  });

  // GET /api/v1/deliveries/:deliveryId — non consuma quota, non scrive niente.
  defineRoute(router, {
    method: "get",
    path: "/v1/deliveries/:deliveryId",
    params: DeliveryParams,
    handler: ({ c, user, params }) => {
      const delivery = readDelivery(db, {
        userId: user.id,
        deliveryId: params.deliveryId,
      });
      if (!delivery) {
        return jsonError(c, "NOT_FOUND", "Delivery non trovato", 404);
      }
      return {
        status: delivery.status,
        turnId: delivery.turnId,
        error: delivery.error,
        answer: delivery.answer,
      };
    },
  });

  // GET /api/v1/pending — domande HITL e approvazioni che aspettano una persona.
  // Filtri opzionali `?app=` e `?instance=`: senza filtri si vedono le proposte di tutte
  // le app insieme (comodo per un umano, trappola per uno script).
  defineRoute(router, {
    method: "get",
    path: "/v1/pending",
    query: Type.Object({
      app: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
      instance: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    }),
    handler: ({ user, query }) => {
      // Le proposte sono dell'istanza (ticket 174): la porta locale vede quelle delle
      // istanze di cui l'utente è membro, più le proprie legacy senza istanza.
      const instanceIds = listAccessibleInstanceIds(db, user.id);
      const visible =
        instanceIds.length > 0
          ? or(
              eq(pendingActions.userId, user.id),
              inArray(pendingActions.instanceId, instanceIds),
            )
          : eq(pendingActions.userId, user.id);
      const filters = [visible, eq(pendingActions.status, "pending")];
      if (query?.app) filters.push(eq(pendingActions.appId, query.app));
      if (query?.instance) {
        filters.push(eq(pendingActions.instanceId, query.instance));
      }
      // TTL 24h lazy (ticket film-v2/01): una card `confirm` superata e più vecchia di un
      // giorno scade qui, alla lettura, così uno script non vede mai come `pending` una
      // card che non può più essere confermata.
      const candidates = db
        .select()
        .from(pendingActions)
        .where(and(visible, eq(pendingActions.status, "pending")))
        .all();
      if (candidates.length > 0) {
        expireOverdueConfirmActions(db as never, {
          rows: candidates,
          getApp: deps.getApp,
          now: now(),
        });
      }
      const rows = db
        .select()
        .from(pendingActions)
        .where(and(...filters))
        .orderBy(asc(pendingActions.createdAt), asc(pendingActions.id))
        .all();

      return {
        pending: rows.map((row) => {
          const action = toPendingActionDto(row, { database: db as never });
          return {
            ...action,
            /**
             * Una `pending_action` è un'**approvazione**: la risposta di uno script è
             * `confirm`/`reject` con un payload. Il campo esiste perché quando arriveranno
             * le domande riservate (rispondibili solo dentro l'app) la risposta lo dica con
             * un campo — non con un array vuoto che sembra «niente da fare».
             */
            kind: "approval" as const,
            answerable: true,
          };
        }),
      };
    },
  });

  // POST /api/v1/pending/:id/answer — chiude la proposta, o risponde `409` se è scaduta.
  defineRoute(router, {
    method: "post",
    path: "/v1/pending/:id/answer",
    params: PendingParams,
    body: AnswerBody,
    handler: async ({ c, user, params, body }) => {
      // La proposta è dell'istanza: la può toccare qualunque membro (ticket 174). Un
      // non-membro — o un id inesistente — riceve 404.
      let row;
      try {
        row = findActionForUser(db as never, params.id, user.id);
      } catch (err) {
        if (err instanceof HitlHttpError) {
          // `findActionForUser` lancia solo `NOT_FOUND` (404), che è un codice di `jsonError`.
          return jsonError(c, "NOT_FOUND", err.message, 404);
        }
        throw err;
      }

      // Una proposta scaduta (chat archiviata o nuovo turno) è un `409`: il client deve
      // ricaricare la lista, non ritentare. Mai un `500`.
      if (row.status !== "pending") {
        return c.json(
          {
            code:
              row.status === "expired" ? "PENDING_EXPIRED" : "PENDING_RESOLVED",
            message:
              row.status === "expired"
                ? "La proposta è scaduta: ricarica la lista invece di ritentare."
                : "La proposta è già stata risolta.",
            requestId: getRequestId(c),
            currentAction: toPendingActionDto(row, { database: db as never }),
          },
          409,
        );
      }

      const hitlDeps: HitlDeps = {
        database: db,
        getApp: deps.getApp,
        wake: {
          sessionHost: deps.sessionHost,
          getApp: deps.getApp,
          dataDir: deps.dataDir,
          now: deps.now,
        },
      };
      const decision = body.decision ?? "confirm";

      try {
        if (decision === "reject") {
          const action = await rejectAction(
            {
              userId: user.id,
              actionId: row.id,
              ...(body.requestId ? { requestId: body.requestId } : {}),
            },
            hitlDeps,
          );
          return { ok: true, decision, action };
        }

        // Senza `payload` né `answer` si conferma **così com'è**: il payload è quello
        // della card (`{"decision":"confirm"}` da solo è la cosa più naturale per uno
        // script, e il default di `decision` è già `confirm`).
        const payload =
          body.payload !== undefined
            ? body.payload
            : body.answer !== undefined
              ? { answer: body.answer }
              : parseStoredPayload(row.payloadJson);
        if (payload === undefined) {
          return jsonError(
            c,
            "VALIDATION",
            "Payload della proposta illeggibile: rimanda `payload` (azione confermata) oppure `answer` (risposta testuale)",
            400,
          );
        }

        const action = await confirmAction(
          {
            userId: user.id,
            actionId: row.id,
            editedPayload: payload,
            ...(body.requestId ? { requestId: body.requestId } : {}),
          },
          hitlDeps,
        );
        return { ok: true, decision, action };
      } catch (err) {
        if (err instanceof HitlHttpError) {
          return c.json(
            {
              code: err.code,
              message: err.message,
              requestId: getRequestId(c),
              ...(err.failedActionId ? { failedActionId: err.failedActionId } : {}),
              ...(err.currentAction ? { currentAction: err.currentAction } : {}),
            },
            err.status,
          );
        }
        throw err;
      }
    },
  });

  return router;
}
