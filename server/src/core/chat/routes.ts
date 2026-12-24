import { resolveUi } from "@fuegolab/shared/plugin";
import fs from "node:fs";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ChatAuthorDto, ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import type { PendingAction } from "@fuegolab/shared/hitl";
import {
  finalizeStreamParts,
  reduceStreamParts,
  type SseEvent,
  type StreamPart,
} from "@fuegolab/shared/sse";
import type { AppEnv } from "../auth/types";
import { db as defaultDb, getDefaultDb } from "../db/client";
import {
  chatMessages,
  chatSessions,
  pendingActions,
  user as userTable,
} from "../db/schema";
import { jsonError } from "../http/errors";
import { MAX_MESSAGE_CHARS } from "../http/rateLimit";
import type { MetricsRegistry } from "../observability/metrics";
import { workspaceDirFor, workspaceKeyForChat } from "../workspace/paths";
import { accessibleChatWhere, findAccessibleChat } from "../instances/access";
import { assertMember } from "../instances/membership";
import { ensureDefaultInstance, findInstanceById } from "../instances/store";
import { CORE_TOOL_LABELS } from "../attachments/readTool";
import {
  attachmentsForMessages,
  bindAttachments,
  deleteChatAttachmentFiles,
  serializeAttachment,
  stageAttachmentsForAgent,
  stagedAttachmentsDir,
} from "../attachments/routes";
import {
  InvalidPathSegmentError,
  buildPiSessionPath,
  getDataDir,
  safeResolveUnder,
  sessionsDirFor,
  sandboxDirFor,
  sessionsRootDir,
} from "../pi/paths";
import {
  ChatBusyError,
  ProviderBusyError,
  type OpenedSession,
  type ProviderHost,
} from "../providers/types";
import {
  getDefaultProviderHost,
} from "../providers/defaultHost";
import type { ProviderEvent } from "@fuegolab/shared/provider";
import { BoundedSseWriter, type SseWriterStats } from "./sseWriter";
import { makeChatTitle, resolvePromptText } from "./prompt";
import { parseCompactCommand, isCompactionProviderEvent, toSseCompactionEvents } from "./compaction";
import { toSseEvents } from "./turnEvents";
import {
  fetchMessagesPage,
  finalizeChatMessageWithSeq,
  insertChatMessageWithSeq,
  parseMessageCursor,
} from "./messagesRepo";
import { notifyMentions, usernameOf, type MentionChat } from "./mentions";
import { humanContextForTurn, parseHumanMessage } from "./human";
import { hitlOutcomeContextForTurn } from "../hitl/outcome";
import {
  findAcceptedSteer,
  performIdempotentSteer,
  steerDispositionOf,
} from "./steer";
import {
  deleteQueueItem,
  enqueueChatMessage,
  readQueueSnapshot,
  setQueuePaused,
} from "./queue";
import { MAX_CHAT_QUEUE_ITEMS } from "@fuegolab/shared/queue";
import { afterTurnDrain } from "./queueDrain";
import { publishQueueChanged, subscribeChatQueue } from "./queueEvents";
import {
  findRunningTurn,
  finishDurableTurn,
  startDurableTurn,
  touchTurnHeartbeat,
  type TerminalTurnStatus,
  type TurnErrorCode,
} from "./turns";
import { getBackendApp as defaultGetBackendApp } from "../registry";
import {
  expireOverdueConfirmActionsForChat,
  expirePendingActionsForChat,
} from "../hitl/expiry";
import { notifyHitlProposed, toPendingActionDto } from "../hitl/propose";
import type { BackendAgentDefinition, BackendAppDefinition } from "../registry/types";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;
/** `GET /api/chats/recent` (D11 / T09): quante chat recenti di default e il tetto. */
const DEFAULT_RECENT_CHATS_LIMIT = 10;
const MAX_RECENT_CHATS_LIMIT = 50;
const DEFAULT_HEARTBEAT_MS = 15_000;
/** Lunghezza massima di `clientMessageId` (ticket 124): è una chiave, non un payload. */
export const MAX_CLIENT_MESSAGE_ID_CHARS = 80;
/** Coda SSE per turno: oltre, si droppa/coalesce invece di crescere in memoria. */
export const DEFAULT_SSE_QUEUE_SIZE = 64;

/**
 * Politica alla **disconnessione del client** (ticket 125, Q5): cosa succede al turno
 * quando la socket si chiude a metà stream (tab chiusa, tunnel che cade).
 *
 * - `"detach"` (default): il server smette di scrivere, il turno **prosegue** e viene
 *   salvato come `completed`, senza marcatore di interruzione. Al refetch il messaggio è
 *   intero. È la scelta giusta per una PWA: coprire lo schermo o cambiare rete non deve
 *   troncare una generazione in corso.
 * - `"abort"`: la disconnessione vale come Stop (`session.abort()`), il turno finisce
 *   `aborted`/`USER_ABORT` con il parziale e `⚠︎ interrotto`.
 *
 * Attenzione: la politica riguarda **solo** la perdita della connessione. Lo Stop
 * esplicito (`POST /abort`) abortisce sempre, in entrambe le configurazioni.
 */
export type ClientDisconnectPolicy = "detach" | "abort";

/** Messaggio stabile del timeout del turno (90 s): lo mostra il client, non cambia. */
export const TURN_TIMEOUT_MESSAGE =
  "Il modello ha impiegato troppo tempo a rispondere. Parziale salvato.";

export interface ChatRoutesDeps {
  db?: typeof defaultDb;
  /**
   * Il provider degli agenti (ticket 155). Il Core parla solo `ProviderHost`:
   * chi apre le sessioni è un adapter, non questa rotta.
   */
  sessionHost?: ProviderHost;
  /** Le capability servono per sapere se il plugin accende la superficie OpenUI. */
  getApp?: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string;
  heartbeatIntervalMs?: number;
  /** Slot della coda SSE (default 64). */
  sseQueueSize?: number;
  /** Da questa profondità i `thinking_delta` si droppano (default metà coda). */
  sseThinkingDropThreshold?: number;
  /** Osservabilità: statistiche del writer a fine turno (ticket 131). */
  onSseStats?: (stats: SseWriterStats) => void;
  /**
   * Registro delle metriche del Core (ticket 138). Se assente le rotte non misurano
   * niente: i test che non le riguardano non pagano nulla.
   */
  metrics?: MetricsRegistry;
  /**
   * Cosa fare se il client chiude lo stream (ticket 125): `"detach"` (default) lascia
   * correre il turno e lo salva, `"abort"` chiama `session.abort()` come lo Stop.
   */
  disconnectPolicy?: ClientDisconnectPolicy;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * `clientMessageId` (ticket 124): è una chiave di idempotenza, non un payload. Vuoto o
 * non stringa = `null` (nessuna deduplica, comportamento di sempre); troppo lungo viene
 * troncato perché due id diversi non devono collidere per un errore del client.
 */
function parseClientMessageId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_CLIENT_MESSAGE_ID_CHARS);
}

/**
 * Risposta del ramo steer di `POST /messages`: **un solo evento** `steer_queued`, con la
 * forma di prima (i campi `seq` e `clientMessageId` sono additivi). Retrocompatibile con
 * la PWA e la CLI già installate, che leggono `turnId`/`userMessageId`/`status`.
 */
function steerQueuedSseResponse(
  c: Context<AppEnv>,
  data: {
    turnId: string;
    userMessageId: string;
    status: "queued" | "handled";
    seq: number | null;
    clientMessageId: string | null;
  },
): Response {
  const res = streamSSE(c, async (stream) => {
    let closed = false;
    stream.onAbort(() => {
      closed = true;
    });
    if (closed || stream.closed || stream.aborted) return;
    try {
      await stream.writeSSE({
        event: "steer_queued",
        data: JSON.stringify({
          turnId: data.turnId,
          userMessageId: data.userMessageId,
          status: data.status,
          seq: data.seq,
          ...(data.clientMessageId
            ? { clientMessageId: data.clientMessageId }
            : {}),
        }),
      });
    } catch {
      closed = true;
    }
  });
  res.headers.set("X-Accel-Buffering", "no");
  res.headers.set("Cache-Control", "no-cache, no-transform");
  return res;
}

function sanitizePersistedParts(rawParts: unknown[]): StreamPart[] {
  const result: StreamPart[] = [];
  for (const item of rawParts) {
    if (!isRecord(item) || typeof item.kind !== "string") continue;
    if (item.kind === "thinking" && typeof item.text === "string") {
      result.push({ kind: "thinking", text: item.text, done: true });
    } else if (
      item.kind === "tool" &&
      typeof item.id === "string" &&
      typeof item.name === "string" &&
      typeof item.label === "string" &&
      (item.status === "running" ||
        item.status === "done" ||
        item.status === "error")
    ) {
      result.push({
        kind: "tool",
        id: item.id,
        name: item.name,
        label: item.label,
        status: item.status,
      });
    } else if (item.kind === "text" && typeof item.text === "string") {
      result.push({ kind: "text", text: item.text, done: true });
    } else if (
      item.kind === "compaction" &&
      (item.status === "running" ||
        item.status === "done" ||
        item.status === "error")
    ) {
      // Il divisore di compaction sopravvive al reload dentro il messaggio in cui è
      // avvenuto (auto-compaction a metà turno). Il `/compact` manuale non crea messaggi:
      // lì il divisore è solo live, ed è documentato che non torni dopo un refresh.
      result.push({
        kind: "compaction",
        reason:
          item.reason === "manual" || item.reason === "overflow"
            ? item.reason
            : "threshold",
        tokensBefore: typeof item.tokensBefore === "number" ? item.tokensBefore : null,
        tokensAfter: typeof item.tokensAfter === "number" ? item.tokensAfter : null,
        status: item.status === "running" ? "done" : item.status,
      });
    }
  }
  return result;
}

export interface ParsedToolSummaryJson {
  toolSummary: Array<{ toolName: string; ok: boolean }> | null;
  parts: StreamPart[] | null;
}

/** Parse chat_messages.toolSummaryJson supporting both legacy flat arrays and `{ parts }` objects. */
export function parseToolSummaryJson(raw: string | null): ParsedToolSummaryJson {
  if (!raw) return { toolSummary: null, parts: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const legacy = parsed.filter(
        (item): item is { toolName: string; ok: boolean } =>
          isRecord(item) &&
          typeof item.toolName === "string" &&
          typeof item.ok === "boolean",
      );
      return {
        toolSummary: legacy.length > 0 ? legacy : null,
        parts: null,
      };
    }
    if (isRecord(parsed) && Array.isArray(parsed.parts)) {
      const parts = sanitizePersistedParts(parsed.parts);
      const tools = parts
        .filter((p): p is Extract<StreamPart, { kind: "tool" }> => p.kind === "tool")
        .map((p) => ({ toolName: p.name, ok: p.status === "done" }));
      return {
        toolSummary: tools.length > 0 ? tools : null,
        parts: parts.length > 0 ? parts : null,
      };
    }
    return { toolSummary: null, parts: null };
  } catch {
    return { toolSummary: null, parts: null };
  }
}

/**
 * Gli autori delle bolle (ticket 173), in una query sola: nome, username derivato e
 * avatar. La lettura è **viva** su `user`: togliere un membro dall'istanza non tocca
 * l'utente, quindi i suoi messaggi restano col suo nome.
 */
function authorsForMessages(
  db: typeof defaultDb,
  rows: Array<typeof chatMessages.$inferSelect>,
): Map<string, ChatAuthorDto> {
  const ids = [
    ...new Set(
      rows
        .map((row) => row.authorId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  if (ids.length === 0) return new Map();
  const users = db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      image: userTable.image,
    })
    .from(userTable)
    .where(inArray(userTable.id, ids))
    .all();
  return new Map(
    users.map((u) => [
      u.id,
      {
        id: u.id,
        name: u.name,
        username: usernameOf(u),
        image: u.image ?? null,
      } satisfies ChatAuthorDto,
    ]),
  );
}

function serializeMessage(
  row: typeof chatMessages.$inferSelect,
  attachments?: ChatMessageDto["attachments"],
  author?: ChatAuthorDto | null,
): ChatMessageDto {
  const { toolSummary, parts } = parseToolSummaryJson(row.toolSummaryJson);
  return {
    id: row.id,
    chatId: row.chatId,
    turnId: row.turnId,
    role: row.role,
    ...(author ? { author } : {}),
    content: row.content,
    ...(toolSummary ? { toolSummary } : {}),
    ...(parts ? { parts } : {}),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    seq: row.seq ?? null,
    ...(row.clientMessageId ? { clientMessageId: row.clientMessageId } : {}),
    ...(row.hidden ? { hidden: true } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * La proposta come la vede il client (ticket 174): il DTO del motore HITL, con i nomi di
 * chi l'ha proposta e di chi l'ha decisa. Nella chat le proposte sono **della chat**, non
 * di una persona: le vede qualunque membro dell'istanza.
 */
/**
 * I nomi di chi propone/decide una proposta HITL (ticket 174). I tool dei plugin girano
 * sullo scoped db (dove `user` è fuori confine): il DTO che trasmettono ha l'id al posto
 * del nome. Qui, nel Core, il nome si risolve prima di mandarlo al client.
 */
function withResolvedUsers(
  action: PendingAction,
  database: typeof defaultDb,
): PendingAction {
  const ids = [action.proposedBy?.id, action.decidedBy?.id].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  if (ids.length === 0) return action;
  const names = new Map(
    database
      .select({ id: userTable.id, name: userTable.name })
      .from(userTable)
      .where(inArray(userTable.id, ids))
      .all()
      .map((u) => [u.id, u.name] as const),
  );
  return {
    ...action,
    ...(action.proposedBy
      ? {
          proposedBy: {
            ...action.proposedBy,
            name: names.get(action.proposedBy.id) ?? action.proposedBy.name,
          },
        }
      : {}),
    ...(action.decidedBy
      ? {
          decidedBy: {
            ...action.decidedBy,
            name: names.get(action.decidedBy.id) ?? action.decidedBy.name,
          },
        }
      : {}),
  };
}

function serializePendingAction(
  row: typeof pendingActions.$inferSelect,
  database: typeof defaultDb,
): PendingAction {
  return toPendingActionDto(row, { database: database as never });
}

function serializeChatSummary(
  chat: typeof chatSessions.$inferSelect,
  pendingCount: number,
): ChatSummary {
  return {
    id: chat.id,
    appId: chat.appId,
    agentId: chat.agentId,
    title: chat.title,
    archived: chat.archived,
    lastContextTokens: chat.lastContextTokens ?? null,
    pendingCount,
    updatedAt: chat.updatedAt.toISOString(),
  };
}

function resolveValidatedSessionPath(
  piSessionPath: string,
  dataDir?: string,
): string {
  const root = sessionsRootDir(dataDir);
  const rawSegments = piSessionPath.split("/");
  if (rawSegments.length === 0 || rawSegments.some((s) => s.length === 0)) {
    throw new InvalidPathSegmentError(
      `piSessionPath non valido: "${piSessionPath}"`,
    );
  }
  return safeResolveUnder(root, ...rawSegments);
}

function removeResolvedSessionPath(resolvedPath: string): void {
  if (!fs.existsSync(resolvedPath)) return;
  const stat = fs.statSync(resolvedPath);
  if (stat.isDirectory()) {
    fs.rmSync(resolvedPath, { recursive: true, force: true });
  } else if (stat.isFile()) {
    fs.unlinkSync(resolvedPath);
  }
}

function parsePaginationLimit(
  limitRaw: string | undefined,
): { ok: true; limit: number } | { ok: false; message: string } {
  let limit = DEFAULT_PAGE_LIMIT;
  if (limitRaw !== undefined && limitRaw.trim() !== "") {
    const parsed = Number(limitRaw);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return { ok: false, message: "Parametro limit non valido" };
    }
    limit = Math.min(parsed, MAX_PAGE_LIMIT);
  }
  return { ok: true, limit };
}

export function createChatRoutes(deps: ChatRoutesDeps = {}): Hono<AppEnv> {
  const db = deps.db ?? getDefaultDb();
  const sessionHost = deps.sessionHost ?? getDefaultProviderHost();
  // `defaultGetBackendApp` restituisce l app registrata, che porta le capability: il cast
  // serve solo perché il tipo pubblico di `BackendAppDefinition` non le espone.
  const getApp: NonNullable<ChatRoutesDeps["getApp"]> =
    deps.getApp ?? (defaultGetBackendApp as NonNullable<ChatRoutesDeps["getApp"]>);

  /**
   * `pendingCount` dell'elenco chat dopo il TTL lazy (ticket film-v2/01): una card
   * `confirm` scaduta in lettura non deve più fare pallino nella sidebar. Il conteggio
   * arriva dalla query aggregata; qui si sottraggono le righe appena scadute.
   */
  const pendingCountAfterSweep = (chatId: string, count: number): number => {
    if (count <= 0) return count;
    const expired = expireOverdueConfirmActionsForChat(db, { chatId, getApp });
    return Math.max(0, count - expired);
  };
  const dataDir = deps.dataDir ? getDataDir(deps.dataDir) : undefined;
  // Politica dichiarativa (ticket 125): letta una volta sola, non può cambiare a metà.
  const disconnectPolicy: ClientDisconnectPolicy =
    deps.disconnectPolicy ?? "detach";

  /**
   * `/skill:nome richiesta` (ticket 151): l'espansione vive in `chat/prompt.ts`, così il
   * turno headless dell'automazione applica esattamente la stessa regola.
   */
  const resolvePrompt = (
    text: string,
    agent: BackendAgentDefinition,
    instanceId: string,
  ): string => resolvePromptText(text, agent, instanceId, dataDir);
  const heartbeatIntervalMs =
    deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_MS;
  const sseQueueSize = deps.sseQueueSize ?? DEFAULT_SSE_QUEUE_SIZE;

  const router = new Hono<AppEnv>();

  /**
   * Il **drain** della coda (ticket 152). Una chiamata sola, nel punto in cui il turno
   * finisce: niente polling, come il `release()` della sessione. Mai `await`: il client
   * non deve aspettare il turno successivo per ricevere `turn_end`.
   */
  const drainQueue = (chatId: string): void => {
    afterTurnDrain({ db, sessionHost, getApp, dataDir }, chatId);
  };

  /**
   * La chat per chi la chiede (ticket 172): membro dell'istanza della chat, oppure autore
   * per le chat storiche senza istanza. `null` = 404, senza confermare che l'id esiste.
   */
  const loadChat = (chatId: string, userId: string) =>
    findAccessibleChat(db, chatId, userId);

  /**
   * `POST /messages` su chat occupata: `202` con la ricevuta della coda, non più `409`.
   *
   * Il `409 CHAT_BUSY` sparisce **solo** da qui: allegati in coda non ci vanno (una
   * transazione in più = un rischio in più) e il tetto globale resta `PROVIDER_BUSY`
   * dentro lo stream, perché lì non c'è nessun elemento da accodare.
   */
  const enqueueResponse = (
    c: Context<AppEnv>,
    params: {
      chatId: string;
      userId: string;
      text: string;
      clientMessageId: string | null;
      holdReason?: "paused" | "server-busy" | null;
      /** La chat e chi scrive: la menzione si notifica solo a un accodamento nuovo. */
      chat: MentionChat;
      author: { id: string; name: string };
    },
  ): Response => {
    const result = enqueueChatMessage(db, {
      chatId: params.chatId,
      userId: params.userId,
      text: params.text,
      clientMessageId: params.clientMessageId,
      holdReason: params.holdReason ?? null,
    });

    if (!result.ok) {
      return jsonError(
        c,
        "VALIDATION",
        `La coda di questa chat è piena (${MAX_CHAT_QUEUE_ITEMS} messaggi): attendi che finisca.`,
        429,
      );
    }

    // Retry dello stesso messaggio (`clientMessageId` già in coda): nessuna seconda
    // notifica di menzione (ticket 191).
    if (!result.deduped) {
      notifyMentions(db, {
        chat: params.chat,
        author: params.author,
        text: params.text,
      });
    }

    // La coda è cambiata: chi ha uno stream aperto su questa chat lo sa subito, senza
    // interrogare il DB. Chi non conosce l'evento lo ignora (SSE_EVENT_MAP).
    publishQueueChanged(db, params.chatId);

    return c.json(
      {
        messageId: result.item.id,
        delivery: {
          id: result.item.id,
          status: result.item.status,
          position: result.item.position,
          holdReason: result.item.holdReason,
          turnId: result.item.turnId,
          clientMessageId: result.item.clientMessageId,
          deduped: result.deduped,
        },
      },
      202,
    );
  };

  // GET /api/chats/recent?limit=10 (D11 / T09)
  // Le chat **non archiviate** delle istanze di cui l'utente è membro (più le storiche
  // di cui è autore: `accessibleChatWhere` è la stessa regola dell'elenco per app),
  // dalla più recente. Stessa serializzazione di `/apps/:appId/chats` + `instanceId`:
  // la Home sa dove aprire la chat (app + istanza). Cap a 50.
  router.get("/chats/recent", (c) => {
    const user = c.get("user");
    const limitRaw = c.req.query("limit");
    let limit = DEFAULT_RECENT_CHATS_LIMIT;
    if (limitRaw !== undefined && limitRaw.trim() !== "") {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return jsonError(c, "VALIDATION", "Parametro limit non valido", 400);
      }
      limit = Math.min(parsed, MAX_RECENT_CHATS_LIMIT);
    }

    const rows = db
      .select({
        chat: chatSessions,
        pendingCount: sql<number>`count(case when ${pendingActions.status} = 'pending' then 1 end)`,
      })
      .from(chatSessions)
      .leftJoin(pendingActions, eq(pendingActions.chatId, chatSessions.id))
      .where(
        and(
          eq(chatSessions.archived, false),
          accessibleChatWhere(db, user.id),
        ),
      )
      .groupBy(chatSessions.id)
      .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id))
      .limit(limit)
      .all();

    return c.json(
      rows.map(({ chat, pendingCount }) => ({
        ...serializeChatSummary(
          chat,
          pendingCountAfterSweep(chat.id, Number(pendingCount ?? 0)),
        ),
        instanceId: chat.instanceId ?? null,
      })),
    );
  });

  // GET /api/apps/:appId/chats
  router.get("/apps/:appId/chats", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    if (!getApp(appId)) {
      return jsonError(c, "NOT_FOUND", "App non trovata", 404);
    }

    // `?instance=<id>` (o `instanceId`) restringe a una sola istanza: chi non ne è membro
    // riceve 404, come sulle rotte dei plugin.
    const requestedInstance = (
      c.req.query("instance") ??
      c.req.query("instanceId") ??
      ""
    ).trim();
    if (requestedInstance) {
      assertMember(db, requestedInstance, user.id);
    }

    const rows = await db
      .select({
        chat: chatSessions,
        pendingCount: sql<number>`count(case when ${pendingActions.status} = 'pending' then 1 end)`,
      })
      .from(chatSessions)
      .leftJoin(
        pendingActions,
        // La proposta è della chat (ticket 174): il conteggio è per tutti i membri,
        // non solo per chi ha fatto il turno.
        and(eq(pendingActions.chatId, chatSessions.id)),
      )
      .where(
        and(
          eq(chatSessions.appId, appId),
          // Le chat delle istanze di cui è titolare o membro, più le storiche senza
          // istanza di cui è autore (ticket 172: dalla proprietà all'appartenenza).
          accessibleChatWhere(db, user.id),
          ...(requestedInstance
            ? [eq(chatSessions.instanceId, requestedInstance)]
            : []),
        ),
      )
      .groupBy(chatSessions.id)
      .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id));

    return c.json(
      rows.map(({ chat, pendingCount }) =>
        serializeChatSummary(
          chat,
          pendingCountAfterSweep(chat.id, Number(pendingCount ?? 0)),
        ),
      ),
    );
  });

  // POST /api/apps/:appId/chats
  router.post("/apps/:appId/chats", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    const appDef = getApp(appId);
    if (!appDef) {
      return jsonError(c, "NOT_FOUND", "App non trovata", 404);
    }

    const body = await c.req
      .json<{ agentId?: unknown; instanceId?: unknown }>()
      .catch(() => null);
    if (
      body !== null &&
      body.agentId !== undefined &&
      typeof body.agentId !== "string"
    ) {
      return jsonError(c, "VALIDATION", "agentId deve essere una stringa", 400);
    }
    if (
      body !== null &&
      body.instanceId !== undefined &&
      typeof body.instanceId !== "string"
    ) {
      return jsonError(c, "VALIDATION", "instanceId deve essere una stringa", 400);
    }

    const requestedAgentId =
      typeof body?.agentId === "string" ? body.agentId.trim() : undefined;
    const agentId = requestedAgentId || Object.keys(appDef.agents)[0];
    if (!agentId || !appDef.agents[agentId]) {
      return jsonError(c, "VALIDATION", "Agente non valido", 400);
    }

    let instanceId =
      typeof body?.instanceId === "string" ? body.instanceId.trim() : undefined;
    if (instanceId) {
      // Chi crea una chat in un'istanza deve esserne membro: un non-membro riceve 404.
      assertMember(db, instanceId, user.id);
      const instance = findInstanceById(db, instanceId);
      if (!instance || instance.appId !== appId) {
        return jsonError(c, "NOT_FOUND", "Istanza non trovata", 404);
      }
    } else {
      instanceId = ensureDefaultInstance(db, { userId: user.id, appId })?.id;
    }

    const id = crypto.randomUUID();
    let piSessionPath: string;
    try {
      const sessionsDir = sessionsDirFor(
        user.id,
        appId,
        agentId,
        id,
        dataDir,
      );
      fs.mkdirSync(sessionsDir, { recursive: true });
      piSessionPath = buildPiSessionPath(user.id, appId, agentId, id);
    } catch (err) {
      if (err instanceof InvalidPathSegmentError) {
        return jsonError(c, "VALIDATION", err.message, 400);
      }
      throw err;
    }

    const now = new Date();
    const [inserted] = await db
      .insert(chatSessions)
      .values({
        id,
        userId: user.id,
        appId,
        agentId,
        instanceId: instanceId ?? null,
        title: "Nuova chat",
        piSessionPath,
        archived: false,
        lastContextTokens: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return c.json(serializeChatSummary(inserted!, 0), 201);
  });

  // GET /api/chats/:chatId/messages
  router.get("/chats/:chatId/messages", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const chat = loadChat(chatId, user.id);

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    const parsedCursor = parseMessageCursor(
      c.req.query("before"),
      c.req.query("beforeId"),
    );
    if (!parsedCursor.ok) {
      return jsonError(c, "VALIDATION", parsedCursor.message, 400);
    }
    const parsedLimit = parsePaginationLimit(c.req.query("limit"));
    if (!parsedLimit.ok) {
      return jsonError(c, "VALIDATION", parsedLimit.message, 400);
    }

    const { limit } = parsedLimit;
    const cursor = parsedCursor.cursor;
    // Sta paginando all'indietro? Le azioni HITL non devono essere richieste di nuovo a
    // ogni pagina vecchia: il flag sostituisce il vecchio `beforeDate != null`.
    const pagingBackwards = cursor.kind !== "none";

    const page = fetchMessagesPage(db, chatId, cursor, limit);
    const attachmentMap = await attachmentsForMessages(
      db,
      page.rows.map((row) => row.id),
    );
    const authorMap = authorsForMessages(db, page.rows);
    const messages = page.rows.map((row) =>
      serializeMessage(
        row,
        attachmentMap.get(row.id),
        row.authorId ? (authorMap.get(row.authorId) ?? null) : null,
      ),
    );

    const hasMore = page.hasMore;
    const nextCursor = page.nextCursor;

    // Fonte di verità: la riga `running` di `chat_turns`, non il registro in memoria.
    // Dopo un riavvio del processo il registro è vuoto ma il DB no (finché il recovery non
    // gira), quindi il client non perde mai il turno che stava seguendo.
    const activeTurnId = findRunningTurn(db, chatId)?.id ?? null;
    const turnIds = Array.from(
      new Set([
        ...messages.map((m) => m.turnId),
        ...(activeTurnId ? [activeTurnId] : []),
      ]),
    );

    // Le proposte sono della **chat** (ticket 174): l'accesso l'ha già verificato
    // `loadChat` (membro dell'istanza), quindi qui non si filtra più per autore.
    const actionWhere = pagingBackwards
      ? turnIds.length > 0
        ? and(
            eq(pendingActions.chatId, chatId),
            inArray(pendingActions.turnId, turnIds),
          )
        : null
      : turnIds.length > 0
        ? and(
            eq(pendingActions.chatId, chatId),
            or(
              inArray(pendingActions.turnId, turnIds),
              eq(pendingActions.status, "pending"),
            ),
          )
        : and(
            eq(pendingActions.chatId, chatId),
            eq(pendingActions.status, "pending"),
          );

    // TTL 24h lazy (ticket film-v2/01): una card `confirm` superata da un messaggio
    // utente e più vecchia di un giorno scade qui, alla lettura, con write-back in
    // transazione: il client riceve già lo stato definitivo e l'attesa collegata chiusa.
    expireOverdueConfirmActionsForChat(db, { chatId, getApp });

    const actionRows = actionWhere
      ? await db
          .select()
          .from(pendingActions)
          .where(actionWhere)
          .orderBy(asc(pendingActions.createdAt), asc(pendingActions.id))
      : [];

    return c.json({
      messages,
      actions: actionRows.map((row) => serializePendingAction(row, db)),
      activeTurnId,
      hasMore,
      nextCursor,
    });
  });

  // PATCH /api/chats/:chatId
  router.patch("/chats/:chatId", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const chat = loadChat(chatId, user.id);

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    if (sessionHost.isBusy(chat.userId, chatId)) {
      return jsonError(
        c,
        "CHAT_BUSY",
        "Impossibile modificare la chat mentre è in corso una risposta.",
        409,
      );
    }

    const body = await c.req
      .json<{ title?: unknown; archived?: unknown }>()
      .catch(() => null);
    if (!body || typeof body !== "object") {
      return jsonError(c, "VALIDATION", "Body JSON non valido", 400);
    }

    const patch: Partial<typeof chatSessions.$inferInsert> = {};
    let hasChanges = false;

    if (body.title !== undefined) {
      if (typeof body.title !== "string" || body.title.trim().length === 0) {
        return jsonError(c, "VALIDATION", "Titolo non valido", 400);
      }
      patch.title = body.title.trim().slice(0, 120);
      hasChanges = true;
    }

    if (body.archived !== undefined) {
      if (typeof body.archived !== "boolean") {
        return jsonError(
          c,
          "VALIDATION",
          "archived deve essere un booleano",
          400,
        );
      }
      patch.archived = body.archived;
      hasChanges = true;
    }

    if (!hasChanges) {
      return jsonError(
        c,
        "VALIDATION",
        "Nessun campo valido da aggiornare",
        400,
      );
    }

    patch.updatedAt = new Date();

    /**
     * Ticket 146: archiviare la chat chiude il discorso, quindi le proposte ancora `pending`
     * scadono nella **stessa transazione** dell'update. Il ripristino non le riapre: una
     * proposta vale solo nel contesto in cui è nata.
     */
    const [updated] = db.transaction(
      (tx) => {
        const rows = tx
          .update(chatSessions)
          .set(patch)
          .where(eq(chatSessions.id, chatId))
          .returning()
          .all();

        if (rows.length > 0 && patch.archived === true) {
          expirePendingActionsForChat(tx, chatId);
        }

        return rows;
      },
      { behavior: "immediate" },
    );

    if (!updated) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    return c.json({
      ok: true,
      id: updated.id,
      title: updated.title,
      archived: updated.archived,
      updatedAt: updated.updatedAt.toISOString(),
    });
  });

  // DELETE /api/chats/:chatId
  router.delete("/chats/:chatId", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const chat = loadChat(chatId, user.id);

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    if (sessionHost.isBusy(chat.userId, chatId)) {
      return jsonError(
        c,
        "CHAT_BUSY",
        "Impossibile eliminare la chat mentre è in corso una risposta.",
        409,
      );
    }

    let resolvedPath: string;
    try {
      resolvedPath = resolveValidatedSessionPath(chat.piSessionPath, dataDir);
    } catch (err) {
      if (err instanceof InvalidPathSegmentError) {
        return jsonError(c, "VALIDATION", err.message, 400);
      }
      throw err;
    }

    sessionHost.dispose(chat.userId, chatId);

    // I file su disco non seguono il cascade SQL: si tolgono esplicitamente. Oltre a
    // `uploads/`, si portano via le **copie fatte per l'agente** in `<ws>/inbox/`: senza
    // questo il workspace cresceva per sempre, una chat cancellata alla volta (ticket 149).
    // Solo quelle: il nome deriva dall'`attachmentId`, i file dell'agente restano.
    const agent = getApp(chat.appId)?.agents[chat.agentId];
    await deleteChatAttachmentFiles(db, {
      userId: user.id,
      chatId,
      dataDir,
      stagedDir: stagedAttachmentsDir({
        userId: user.id,
        sandboxDir: sandboxDirFor(dataDir),
        workspaceDir: agent?.toolbox?.workspace
          ? workspaceDirFor(workspaceKeyForChat(chat), dataDir)
          : undefined,
      }),
    });

    await db
      .delete(chatSessions)
      .where(eq(chatSessions.id, chatId));

    removeResolvedSessionPath(resolvedPath);

    return c.json({ ok: true });
  });

  // POST /api/chats/:chatId/abort — Stop esplicito (ticket 125).
  //
  // Idempotente: se non c'è un turno vivo risponde `200 { aborted: false, turnId: null }`
  // (non è un errore: premere Stop due volte, o su una chat già ferma, è normale). Se il
  // turno è vivo chiama `session.abort()`, che lo chiude `aborted`/`USER_ABORT` con il
  // parziale e `⚠︎ interrotto` — la scrittura la fa il `finally` del turno, qui si risponde
  // solo con l'esito della richiesta di stop.
  router.post("/chats/:chatId/abort", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const chat = loadChat(chatId, user.id);

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    const activeTurnId = sessionHost.getActiveTurnId(chat.userId, chatId);
    if (!activeTurnId) {
      return c.json({ aborted: false, turnId: null });
    }

    // `false` = il turno era già stato fermato da un altro Stop (o la sessione non è
    // ancora aperta): niente eccezione, solo l'esito.
    const aborted = await sessionHost.abort(chat.userId, chatId);
    return c.json({ aborted, turnId: aborted ? activeTurnId : null });
  });

  // POST /api/chats/:chatId/steer
  //
  // Steer idempotente (ticket 124). Risponde **JSON** e non SSE: un solo evento non
  // merita uno stream. Il messaggio utente è persistito sempre (anche `"handled"`),
  // `clientMessageId` è la chiave di idempotenza e non c'è `steer()` doppio su retry.
  // `POST /messages` resta retrocompatibile e delega qui quando il turno è attivo.
  router.post("/chats/:chatId/steer", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const body = await c.req
      .json<{ content?: unknown; clientMessageId?: unknown }>()
      .catch(() => null);
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    const clientMessageId = parseClientMessageId(body?.clientMessageId);

    if (!content) {
      return jsonError(c, "VALIDATION", "Messaggio vuoto", 400);
    }
    if (content.length > MAX_MESSAGE_CHARS) {
      return jsonError(
        c,
        "VALIDATION",
        `Messaggio troppo lungo (massimo ${MAX_MESSAGE_CHARS} caratteri)`,
        413,
      );
    }
    // `/compact` è un comando che abortisce il turno in corso: non è uno steer e non si
    // può incrociare con uno. Il posto giusto è `POST /messages`, a chat libera.
    if (parseCompactCommand(content)) {
      return jsonError(
        c,
        "CHAT_BUSY",
        "/compact non può essere inviato come steer: attendi la fine del turno.",
        409,
      );
    }

    const chat = loadChat(chatId, user.id);

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    const outcome = await performIdempotentSteer({
      db,
      sessionHost,
      userId: chat.userId,
      authorId: user.id,
      chatId,
      content,
      clientMessageId,
    });

    if (outcome.kind === "no_active_turn") {
      return jsonError(
        c,
        "CHAT_BUSY",
        "Nessun turno attivo su cui inviare steer.",
        409,
      );
    }

    if (!outcome.response.deduplicated) {
      notifyMentions(db, {
        chat,
        author: { id: user.id, name: user.name },
        text: content,
      });
    }

    return c.json(outcome.response, 200);
  });

  /**
   * Coda della chat (ticket 152).
   *
   * Quattro rotte minime e nessun editor: leggere la fila, fermarla, riprenderla, togliere
   * un elemento che non è ancora partito. Il riordino e la modifica di un elemento trattenuto
   * non ci sono di proposito: sono una feature, non una conseguenza della coda.
   */
  router.get("/chats/:chatId/queue", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");
    const chat = loadChat(chatId, user.id);
    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }
    return c.json(readQueueSnapshot(db, chatId));
  });

  // POST /api/chats/:chatId/queue/pause — il drain non parte, gli elementi restano `queued`.
  router.post("/chats/:chatId/queue/pause", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");
    const chat = loadChat(chatId, user.id);
    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }
    setQueuePaused(db, { chatId, paused: true });
    publishQueueChanged(db, chatId);
    return c.json(readQueueSnapshot(db, chatId));
  });

  // POST /api/chats/:chatId/queue/resume — riparte subito, senza aspettare il prossimo turno.
  router.post("/chats/:chatId/queue/resume", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");
    const chat = loadChat(chatId, user.id);
    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }
    setQueuePaused(db, { chatId, paused: false });
    publishQueueChanged(db, chatId);
    drainQueue(chatId);
    return c.json(readQueueSnapshot(db, chatId));
  });

  /**
   * DELETE /api/chats/:chatId/queue/:itemId — cancella un elemento **non ancora partito** e
   * non crea nessun turno. Un elemento già in corso non si cancella da qui (404): il turno
   * esiste, e fermarlo è `POST /abort`, non una cancellazione a tradimento.
   */
  router.delete("/chats/:chatId/queue/:itemId", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");
    const itemId = c.req.param("itemId");
    const chat = loadChat(chatId, user.id);
    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }
    const removed = deleteQueueItem(db, { chatId, itemId });
    if (!removed) {
      return jsonError(
        c,
        "NOT_FOUND",
        "Elemento non in coda (già partito o inesistente)",
        404,
      );
    }
    publishQueueChanged(db, chatId);
    return c.json({ ok: true, queue: readQueueSnapshot(db, chatId) });
  });

  // POST /api/chats/:chatId/messages
  router.post("/chats/:chatId/messages", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const body = await c.req
      .json<{
        content?: unknown;
        attachmentIds?: unknown;
        clientMessageId?: unknown;
        hidden?: unknown;
      }>()
      .catch(() => null);
    const rawContent =
      body && typeof body.content === "string" ? body.content : "";
    const content = rawContent.trim();
    const clientMessageId = parseClientMessageId(body?.clientMessageId);
    // Solo `true` booleano rende il messaggio silenzioso; qualsiasi altro valore vale falso.
    const hidden = body?.hidden === true;
    const attachmentIds = Array.isArray(body?.attachmentIds)
      ? body.attachmentIds.filter((id): id is string => typeof id === "string").slice(0, 20)
      : [];

    if (!content && attachmentIds.length === 0) {
      return jsonError(c, "VALIDATION", "Messaggio vuoto", 400);
    }
    if (content.length > MAX_MESSAGE_CHARS) {
      return jsonError(
        c,
        "VALIDATION",
        `Messaggio troppo lungo (massimo ${MAX_MESSAGE_CHARS} caratteri)`,
        413,
      );
    }

    const chat = loadChat(chatId, user.id);

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    /**
     * `/human` (ticket 173): un messaggio fra persone. **Non sveglia l'agente** — nessun
     * turno, niente coda, niente steer — ma è un messaggio normale: riga in
     * `chat_messages` col `seq` del contatore della chat e il suo autore. Il turno
     * successivo lo ritrova nello storico tramite il preambolo di `human.ts`.
     */
    if (parseHumanMessage(content)) {
      if (attachmentIds.length > 0) {
        return jsonError(c, "VALIDATION", "/human non accetta allegati", 400);
      }
      const now = new Date();
      const messageId = crypto.randomUUID();
      // `turn_id` sintetico: nessuna riga in `chat_turns` con questo id. È l'assenza a
      // dire «questo messaggio non ha fatto partire un turno» (vedi `human.ts`).
      const syntheticTurnId = crypto.randomUUID();
      const inserted = insertChatMessageWithSeq(db, {
        id: messageId,
        chatId,
        turnId: syntheticTurnId,
        role: "user",
        authorId: user.id,
        content,
        createdAt: now,
      });
      db.update(chatSessions)
        .set({ updatedAt: now })
        .where(eq(chatSessions.id, chatId))
        .run();
      notifyMentions(db, {
        chat,
        author: { id: user.id, name: user.name },
        text: content,
      });
      return c.json(
        {
          ok: true,
          mode: "human",
          messageId: inserted.id,
          turnId: syntheticTurnId,
          seq: inserted.seq ?? null,
        },
        200,
      );
    }

    const appDef = getApp(chat.appId);
    const agent = appDef?.agents[chat.agentId];
    if (!appDef || !agent) {
      return jsonError(c, "INTERNAL", "Agente non disponibile", 500);
    }

    /**
     * Tetto **globale** di turni simultanei (`MAX_CONCURRENT_TURNS`). Si controlla qui,
     * prima di aprire il turno durevole: così il messaggio resta `queued` con
     * `hold_reason = "server-busy"` e **nessun** turno nasce `failed` per un limite che non
     * è colpa sua (ticket 142 → 152). La guardia dentro il provider resta l'arbitro finale.
     */
    const atCapacity = (): boolean =>
      sessionHost.getActiveTurnCount() >= sessionHost.maxConcurrentTurns;

    /**
     * `/compact [istruzioni]` (ticket 147). È un **comando**, non un messaggio: apre la
     * sessione dal JSONL, fa compattare Pi e chiude lo stream. Nessuna riga in
     * `chat_messages`: il riassunto vero vive nel JSONL della sessione (`CompactionEntry`),
     * quindi il contesto resta compattato al reload anche se il divisore sparisce.
     *
     * Mai chiamarlo mentre un turno gira: `compact()` abortisce l'operazione in corso.
     */
    const compactCommand = parseCompactCommand(content);
    if (compactCommand) {
      if (attachmentIds.length > 0) {
        return jsonError(c, "VALIDATION", "/compact non accetta allegati", 400);
      }
      if (sessionHost.isBusy(chat.userId, chatId)) {
        return jsonError(
          c,
          "CHAT_BUSY",
          "Attendi il completamento della risposta precedente.",
          409,
        );
      }

      let compactSession: OpenedSession;
      try {
        compactSession = await sessionHost.openSession({
          userId: chat.userId,
          appId: chat.appId,
          agent,
          chatId,
          instanceId: workspaceKeyForChat(chat),
          turnRuntime: { turnId: crypto.randomUUID(), emitHitlProposed: () => {} },
        });
      } catch (err) {
        if (err instanceof ChatBusyError) {
          return jsonError(
            c,
            "CHAT_BUSY",
            "Attendi il completamento della risposta precedente.",
            409,
          );
        }
        if (err instanceof ProviderBusyError) {
          return jsonError(c, "AGENT_ERROR", err.message, 503);
        }
        return jsonError(
          c,
          "AGENT_ERROR",
          err instanceof Error
            ? err.message
            : "Errore durante l'apertura della sessione.",
          502,
        );
      }

      const compactRes = streamSSE(c, async (stream) => {
        let streamClosed = false;
        let unsubscribe: (() => void) | null = null;
        let compactionErrorEmitted = false;

        const writer = new BoundedSseWriter(
          {
            writeSSE: ({ event, data }) => stream.writeSSE({ event, data }),
            writeRaw: (chunk) => stream.write(chunk),
            isClosed: () => streamClosed || stream.closed || stream.aborted,
          },
          {
            maxQueueSize: sseQueueSize,
            thinkingDropThreshold: deps.sseThinkingDropThreshold,
          },
        );

        stream.onAbort(() => {
          streamClosed = true;
          writer.markClosed();
        });

        // `/compact` è uno stream SSE come un turno: conta in `activeStreams`.
        deps.metrics?.onStreamOpen();

        const emit = (ev: SseEvent): Promise<void> => {
          writer.enqueue(ev);
          return Promise.resolve();
        };

        // Una compaction può durare minuti: senza heartbeat un proxy può chiudere lo
        // stream prima che arrivi `compaction_end`.
        const heartbeatTimer = setInterval(() => {
          writer.enqueueHeartbeat();
        }, heartbeatIntervalMs);
        heartbeatTimer.unref?.();

        unsubscribe = compactSession.session.subscribe((ev) => {
          if (!isCompactionProviderEvent(ev)) return;
          if (ev.type === "compaction_end" && ev.errorMessage) {
            compactionErrorEmitted = true;
          }
          for (const sseEv of toSseCompactionEvents(ev)) void emit(sseEv);
        });

        try {
          await compactSession.session.compact(
            compactCommand.instructions || undefined,
          );
        } catch (err) {
          // Se la sessione ha emesso `compaction_end` con `errorMessage`, l'evento
          // `COMPACTION_FAILED` è già partito: qui si copre solo il caso muto.
          if (!compactionErrorEmitted) {
            deps.metrics?.onSseError("COMPACTION_FAILED");
            await emit({
              event: "error",
              data: {
                code: "COMPACTION_FAILED",
                message:
                  err instanceof Error && err.message
                    ? err.message
                    : "Errore durante la compattazione.",
              },
            });
          }
        } finally {
          clearInterval(heartbeatTimer);
          unsubscribe?.();
          compactSession.release();
          await writer.drain();
          deps.onSseStats?.(writer.stats);
          deps.metrics?.onStreamClose(writer.stats);
        }
      });

      compactRes.headers.set("X-Accel-Buffering", "no");
      compactRes.headers.set("Cache-Control", "no-cache, no-transform");
      return compactRes;
    }

    // Se un run è già attivo, instrada con steer() sullo stesso turnId (ticket 124:
    // idempotente e con persistenza **sempre**, anche per disposizione `"handled"`).
    const activeTurnId = sessionHost.getActiveTurnId(chat.userId, chatId);
    if (activeTurnId) {
      if (!content) {
        // Un turno in corso non può ricevere allegati (non esiste un turno nuovo a cui
        // legarli) e senza testo non c'è niente da steerare.
        return jsonError(
          c,
          "CHAT_BUSY",
          "Attendi il completamento della risposta precedente.",
          409,
        );
      }
      const outcome = await performIdempotentSteer({
        db,
        sessionHost,
        userId: chat.userId,
        authorId: user.id,
        chatId,
        content,
        clientMessageId,
        ...(hidden ? { hidden: true } : {}),
      });
      if (outcome.kind === "ok") {
        if (!outcome.response.deduplicated) {
          notifyMentions(db, {
            chat,
            author: { id: user.id, name: user.name },
            text: content,
          });
        }
        return steerQueuedSseResponse(c, {
          turnId: outcome.response.turnId,
          userMessageId: outcome.response.userMessageId,
          status: outcome.response.disposition,
          seq: outcome.response.seq,
          clientMessageId,
        });
      }
      // `no_active_turn`: la sessione sta ancora aprendo. Si prosegue e il mutex del DB
      // risponde 409, esattamente come prima.
    } else if (clientMessageId) {
      // Retry di un messaggio già accettato (anche a turno finito): stessa bolla, nessun
      // secondo turno e nessun secondo prompt all'agente.
      const persisted = findAcceptedSteer(db, chatId, clientMessageId);
      if (persisted) {
        return steerQueuedSseResponse(c, {
          turnId: persisted.turnId,
          userMessageId: persisted.id,
          status: steerDispositionOf(persisted.toolSummaryJson),
          seq: persisted.seq ?? null,
          clientMessageId,
        });
      }
    }

    const turnId = crypto.randomUUID();
    const userMessageId = crypto.randomUUID();
    const assistantMessageId = crypto.randomUUID();
    let onHitlProposed: (action: PendingAction) => void = () => {};

    /**
     * Mutex e avvio in un colpo solo (ticket 123). Il turno `running` e il primo messaggio
     * utente nascono nella stessa transazione `IMMEDIATE`: se c'è già un `running` per
     * questa chat, l'indice unico parziale fa fallire l'insert. Il registro in memoria resta
     * la via veloce per `steer`/`abort`, ma l'arbitro è il DB — quindi vale anche fra
     * processi diversi.
     *
     * Ticket 152: quando l'arbitro dice "occupata", il messaggio va **in coda** (`202`), non
     * in un `409`. Il `409` resta solo per gli allegati, che hanno una transazione propria e
     * non si accodano in questa iterazione.
     */
    if (sessionHost.isBusy(chat.userId, chatId) || atCapacity()) {
      if (attachmentIds.length > 0) {
        return jsonError(
          c,
          "CHAT_BUSY",
          "Attendi il completamento della risposta precedente.",
          409,
        );
      }
      notifyMentions(db, {
        chat,
        author: { id: user.id, name: user.name },
        text: content,
      });
      return enqueueResponse(c, {
        chatId,
        userId: user.id,
        text: content,
        clientMessageId,
        holdReason: atCapacity() ? "server-busy" : null,
        chat,
        author: { id: user.id, name: user.name },
      });
    }

    const started = startDurableTurn(db, {
      turnId,
      chatId,
      userId: user.id,
      // L'autore del messaggio (ticket 173): in un'istanza condivisa può essere un membro
      // diverso dal titolare della chat.
      authorId: user.id,
      messageId: userMessageId,
      content,
      clientMessageId,
      ...(hidden ? { hidden: true } : {}),
      // Un turno silenzioso non deve rinominare una chat ancora senza titolo.
      ...(!hidden && chat.title === "Nuova chat"
        ? { title: makeChatTitle(content) }
        : {}),
    });
    if (!started.ok) {
      // Corsa persa: un altro processo ha aperto il turno fra il controllo e l'insert.
      if (attachmentIds.length > 0) {
        return jsonError(
          c,
          "CHAT_BUSY",
          "Attendi il completamento della risposta precedente.",
          409,
        );
      }
      notifyMentions(db, {
        chat,
        author: { id: user.id, name: user.name },
        text: content,
      });
      return enqueueResponse(c, {
        chatId,
        userId: user.id,
        text: content,
        clientMessageId,
        chat,
        author: { id: user.id, name: user.name },
      });
    }

    // La menzione notifica subito (ticket 173): il turno parte comunque.
    notifyMentions(db, {
      chat,
      author: { id: user.id, name: user.name },
      text: content,
    });

    // Il turno è accettato: da qui la durata è quella che interessa le metriche.
    const turnStartedAtMs = Date.now();
    deps.metrics?.onTurnStart(turnStartedAtMs);

    let acquired: OpenedSession | null = null;
    let bound: Awaited<ReturnType<typeof bindAttachments>> = [];
    try {
      if (attachmentIds.length > 0) {
        bound = await bindAttachments(db, {
          userId: user.id,
          chatId,
          messageId: userMessageId,
          attachmentIds,
        });
      }
      acquired = await sessionHost.openSession({
        userId: chat.userId,
        appId: chat.appId,
        agent,
        chatId,
        instanceId: workspaceKeyForChat(chat),
        turnRuntime: {
          turnId,
          emitHitlProposed: (action) => onHitlProposed(action),
          // Chi ha scritto il messaggio che apre il turno e l'istanza vera della chat
          // (ticket 174): le proposte HITL nascono già dell'istanza e con il loro autore.
          authorId: user.id,
          chatInstanceId: chat.instanceId ?? null,
        },
        // La superficie è di default (vedi `resolveUi`): `ui: false` è la via d'uscita
        // esplicita per un agente senza workspace, che la skill non potrebbe leggere.
        ...(resolveUi(getApp(chat.appId)?.capabilities)
          ? { ui: { preset: resolveUi(getApp(chat.appId)?.capabilities)!.preset ?? "minimal" } }
          : {}),
      });
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Errore durante l'inizializzazione dell'agente.";
      const isChatBusy = err instanceof ChatBusyError;
      const isProviderBusy = err instanceof ProviderBusyError;

      // Il turno durevole esiste già: va chiuso subito, altrimenti il mutex nel DB
      // lascerebbe la chat occupata fino al prossimo riavvio.
      finishDurableTurn(db, {
        turnId,
        status: "failed",
        assistantMessageId: null,
        errorCode: isProviderBusy
          ? "PROVIDER_BUSY"
          : isChatBusy
            ? "CHAT_BUSY"
            : "PROVIDER_ERROR",
        errorMessage: message,
      });
      // Il turno non è mai arrivato allo stream: le metriche lo contano comunque.
      deps.metrics?.onTurnEnd({
        status: "failed",
        durationMs: Date.now() - turnStartedAtMs,
      });

      if (isChatBusy) {
        return jsonError(
          c,
          "CHAT_BUSY",
          "Attendi il completamento della risposta precedente.",
          409,
        );
      }
      if (isProviderBusy) {
        // Saturazione (ticket 142): niente 503, niente toast. Il messaggio utente resta
        // in cronologia, il turno è `failed` con `PROVIDER_BUSY` e l'errore compare
        // **in chat** (ticket 123: non solo SSE).
        const busyMessage = message;

        const busyRes = streamSSE(c, async (stream) => {
          try {
            deps.metrics?.onSseError("PROVIDER_BUSY");
            await stream.writeSSE({
              event: "error",
              data: JSON.stringify({ code: "PROVIDER_BUSY", message: busyMessage }),
            });
            await stream.writeSSE({
              event: "turn_end",
              data: JSON.stringify({
                turnId,
                assistantMessageId,
                contextTokens: null,
                aborted: true,
              }),
            });
          } catch {
            // client disconnesso: gli eventi non servono più a nessuno
          }
        });
        busyRes.headers.set("X-Accel-Buffering", "no");
        busyRes.headers.set("Cache-Control", "no-cache, no-transform");
        return busyRes;
      }
      return jsonError(c, "AGENT_ERROR", message, 502);
    }

    // Sessione aperta: da qui in poi il turno è vivo e va chiuso comunque nel `finally`.
    const opened = acquired;

    let res: Response;
    try {
      res = streamSSE(c, async (stream) => {
        let streamClosed = false;
        let unsubscribe: (() => void) | null = null;
        /** Coda (ticket 152): gli eventi che nascono **fuori** da questo turno. */
        let unsubscribeQueue: (() => void) | null = null;

        // Coda limitata: un client lento non fa crescere la memoria, e un turno lungo non
        // blocca l'heartbeat (il ping entra solo se la coda è vuota).
        const writer = new BoundedSseWriter(
          {
            writeSSE: ({ event, data }) => stream.writeSSE({ event, data }),
            writeRaw: (chunk) => stream.write(chunk),
            isClosed: () => streamClosed || stream.closed || stream.aborted,
          },
          {
            maxQueueSize: sseQueueSize,
            thinkingDropThreshold: deps.sseThinkingDropThreshold,
          },
        );

        stream.onAbort(() => {
          streamClosed = true;
          writer.markClosed();
          // Disconnessione (ticket 125): `detach` lascia correre il turno, `abort` lo
          // ferma come uno Stop. Mai fatale: qui non si può più rispondere a nessuno.
          if (disconnectPolicy === "abort") {
            void sessionHost.abort(chat.userId, chatId).catch(() => {});
          }
        });

        deps.metrics?.onStreamOpen();

        /** Accodare è sincrono: l'ordine resta quello di arrivo, l'attesa la fa il pump. */
        const emit = (ev: SseEvent): Promise<void> => {
          writer.enqueue(ev);
          return Promise.resolve();
        };

        /**
         * La coda cambia anche fuori da questo turno (un messaggio accodato dalla stessa
         * persona, il drain che parte): gli eventi arrivano qui e prendono la stessa strada
         * degli altri, con lo stesso buffer. Un client che non li conosce li ignora.
         */
        unsubscribeQueue = subscribeChatQueue(chatId, (ev) => {
          void emit(ev);
        });

        const emitHeartbeat = (): Promise<void> => {
          writer.enqueueHeartbeat();
          return Promise.resolve();
        };

        const heartbeatTimer = setInterval(() => {
          void emitHeartbeat();
          // Heartbeat **durevole**: `last_heartbeat_at` dice quanto era viva la risposta se
          // il processo muore, e il recovery non deve indovinare. Mai fatale: la chiusura
          // del turno passa comunque dal `finally`.
          try {
            touchTurnHeartbeat(db, turnId);
          } catch {
            // DB chiuso o in errore: l'heartbeat è il primo a poter essere sacrificato.
          }
        }, heartbeatIntervalMs);
        heartbeatTimer.unref?.();

        onHitlProposed = (action) => {
          // La proposta è dell'agente: la notifica va a chi non è in questa chat (ticket
          // 191). Presenza e preferenze le applica `notify()`.
          notifyHitlProposed(db, {
            action,
            agentName: agent.name,
            instanceId: chat.instanceId ?? null,
          });
          void emit({
            event: "hitl_proposed",
            data: { action: withResolvedUsers(action, db) },
          });
        };

        opened.turnRef.current = {
          turnId,
          authorId: user.id,
          chatInstanceId: chat.instanceId ?? null,
          emitHitlProposed: onHitlProposed,
          assistantMessageId,
          // Il file consegnato compare subito nella UI, non solo dopo un refresh.
          emitDelivered: (attachment) => {
            void emit({
              event: "attachment_delivered",
              data: { attachment, turnId },
            });
          },
        };

        /** Esito durevole del turno: deciso in `try`, scritto nel `finally`. */
        let turnOutcome: {
          status: TerminalTurnStatus;
          errorCode: TurnErrorCode | null;
          errorMessage: string | null;
        } = {
          status: "failed",
          errorCode: "PROVIDER_ERROR",
          errorMessage: "Turno interrotto senza esito.",
        };
        /** `false` se la bolla dell'assistente è stata rimossa: la FK non deve puntarla. */
        let assistantRowPersisted = false;
        /** Token di contesto a fine turno: li legge il `finally` per le metriche. */
        let turnContextTokens: number | null = null;

        try {

          // Il messaggio dell'assistente esiste **da subito**: `deliver_file` ci lega i
          // file durante il turno, e la FK ha bisogno della riga. Il contenuto e il `seq`
          // arrivano alla fine (`finalizeChatMessageWithSeq`), così la risposta resta
          // l'ultimo messaggio del turno anche se nel frattempo è arrivato uno steer.
          // `seq` nullo = bolla in attesa: non è né un cursore né una posizione stabile.
          // Spostare la nascita a fine turno richiede `attachments.turn_id` (migrazione
          // dedicata): fuori dallo scope del ticket 123.
          db.insert(chatMessages)
            .values({
              id: assistantMessageId,
              chatId,
              turnId,
              role: "assistant",
              content: "",
              createdAt: new Date(),
            })
            .run();
          assistantRowPersisted = true;

          const attachmentNote =
            bound.length > 0
              ? stageAttachmentsForAgent({
                  userId: user.id,
                  agentId: chat.agentId,
                  sandboxDir: sandboxDirFor(dataDir),
                  // Con un workspace gli allegati finiscono in <ws>/inbox: gli stessi file
                  // sono visibili sia a `read` sia a `bash` (/work/inbox).
                  workspaceDir: agent.toolbox?.workspace
                    ? workspaceDirFor(workspaceKeyForChat(chat), dataDir)
                    : undefined,
                  files: bound,
                  dataDir,
                })
              : "";

          await emit({
            event: "turn_start",
            data: {
              turnId,
              userMessageId,
              attachments: bound.map(serializeAttachment),
            },
          });

          let deltaBuffer = "";
          let settledAborted = false;
          let parts: StreamPart[] = [];
          // Le etichette dei tool sono copy del Core (i plugin possono dichiararle):
          // l'adapter manda solo il nome (ticket 155).
          const turnSseContext = { toolLabels: agent.toolLabels };

          unsubscribe = opened.session.subscribe((ev) => {
            // Il Core non conosce nessun evento di vendor (ticket 155):
            // `ProviderEvent` → SSE è una traduzione pura, in `turnEvents.ts`.
            if (ev.type === "turn_settled") {
              settledAborted = ev.aborted;
              return;
            }
            if (ev.type === "text_delta") deltaBuffer += ev.delta;
            // Metriche per tool (ticket 138): solo il nome e l'esito, mai gli argomenti.
            if (ev.type === "tool_end") deps.metrics?.onToolEnd(ev.toolName, ev.ok);
            for (const sseEv of toSseEvents(ev, turnSseContext)) {
              parts = reduceStreamParts(parts, sseEv);
              void emit(sseEv);
            }
          });

          const turnResult = await sessionHost.runTurn(
            opened.session,
            // I messaggi `/human` arrivati dopo l'ultimo turno chiuso precedono il prompt
            // del turno (ticket 173): l'agente li trova nello storico che vede.
            hitlOutcomeContextForTurn(db, chatId) +
              humanContextForTurn(db, chatId) +
              resolvePrompt(content, agent, workspaceKeyForChat(chat)) +
              attachmentNote,
          );

          const isAborted = turnResult.aborted || settledAborted;
          const rawText =
            opened.session.assistantText() ?? deltaBuffer;
          const finalText = isAborted
            ? rawText.trimEnd()
              ? `${rawText.trimEnd()}\n\n⚠︎ interrotto`
              : "⚠︎ interrotto"
            : rawText;

          let finalizedParts = finalizeStreamParts(parts, isAborted);
          const textPartsCount = finalizedParts.filter(
            (p) => p.kind === "text",
          ).length;
          if (textPartsCount === 1 && finalText && rawText !== deltaBuffer) {
            finalizedParts = finalizedParts.map((p) =>
              p.kind === "text" ? { ...p, text: finalText, done: true } : p,
            );
          } else if (textPartsCount === 0 && finalText) {
            finalizedParts = [
              ...finalizedParts,
              { kind: "text", text: finalText, done: true },
            ];
          }

          const shouldPersistParts =
            finalizedParts.some((p) => p.kind !== "text") ||
            finalizedParts.length > 1;

          const finishedAt = new Date();

          const contextTokens =
            opened.session.contextTokens() ?? null;
          const candidateTitle =
            !hidden && chat.title === "Nuova chat"
              ? makeChatTitle(content)
              : undefined;
          const newTitle =
            candidateTitle && candidateTitle !== chat.title
              ? candidateTitle
              : undefined;

          // Contenuto definitivo + `seq` finale in una sola transazione IMMEDIATE: è
          // l'unica scrittura che decide la posizione della risposta, e non cambia più.
          const finalized = finalizeChatMessageWithSeq(db, {
            chatId,
            messageId: assistantMessageId,
            content: finalText,
            toolSummaryJson: shouldPersistParts
              ? JSON.stringify({ parts: finalizedParts })
              : null,
          });

          await db
            .update(chatSessions)
            .set({
              ...(newTitle ? { title: newTitle } : {}),
              ...(contextTokens !== null
                ? { lastContextTokens: contextTokens }
                : {}),
              updatedAt: finishedAt,
            })
            .where(eq(chatSessions.id, chatId));

          // Timeout del turno (ticket 125): il client deve ricevere un codice stabile
          // **prima** di `turn_end`, così mostra il messaggio d'errore e chiude comunque
          // la bolla di streaming. `turn_end { aborted: true }` arriva subito dopo.
          if (turnResult.timedOut) {
            deps.metrics?.onSseError("TURN_TIMEOUT");
            await emit({
              event: "error",
              data: { code: "TURN_TIMEOUT", message: TURN_TIMEOUT_MESSAGE },
            });
          }

          await emit({
            event: "turn_end",
            data: {
              turnId,
              assistantMessageId,
              seq: finalized.seq,
              contextTokens,
              aborted: isAborted,
              ...(newTitle ? { chatTitle: newTitle } : {}),
            },
          });

          // Transizioni esplicite: il testo «aborted» del client non basta, la riga
          // `chat_turns` deve dire *perché* il turno è finito.
          turnOutcome = isAborted
            ? {
                status: "aborted",
                errorCode: turnResult.timedOut ? "TURN_TIMEOUT" : "USER_ABORT",
                errorMessage: turnResult.timedOut ? TURN_TIMEOUT_MESSAGE : null,
              }
            : { status: "completed", errorCode: null, errorMessage: null };
          turnContextTokens = contextTokens;
        } catch (err) {
          // La riga dell'assistente è stata creata all'inizio: se il turno muore senza
          // produrre niente, non deve restare una bolla vuota nella cronologia.
          try {
            const [row] = await db
              .select({ content: chatMessages.content })
              .from(chatMessages)
              .where(eq(chatMessages.id, assistantMessageId));
            if (row && row.content === "") {
              await db.delete(chatMessages).where(eq(chatMessages.id, assistantMessageId));
              assistantRowPersisted = false;
            }
          } catch {
            // best effort: non mascherare l'errore vero
          }

          const message =
            err instanceof Error && err.message
              ? err.message
              : "Errore durante la generazione.";
          turnOutcome = {
            status: "failed",
            errorCode: "PROVIDER_ERROR",
            errorMessage: message,
          };
          const sseErrorCode =
            err instanceof ChatBusyError ? "CHAT_BUSY" : "AGENT_ERROR";
          deps.metrics?.onSseError(sseErrorCode);
          await emit({
            event: "error",
            data: { code: sseErrorCode, message },
          });
        } finally {
          clearInterval(heartbeatTimer);
          unsubscribe?.();
          // Chiusura durevole **prima** del rilascio: finché la riga è `running`, la chat
          // è occupata anche per un altro processo. `WHERE status='running'` rende questa
          // scrittura un no-op se il turno è già stato chiuso (es. dal recovery).
          try {
            finishDurableTurn(db, {
              turnId,
              status: turnOutcome.status,
              assistantMessageId: assistantRowPersisted
                ? assistantMessageId
                : null,
              errorCode: turnOutcome.errorCode,
              errorMessage: turnOutcome.errorMessage,
            });
          } catch {
            // DB chiuso: il turno verrà chiuso dal recovery al prossimo avvio.
          }
          // `release()` chiude la sessione del turno: niente pool, niente sessioni oziose.
          opened.release();
          /**
           * Ticket 152: il drain della coda parte **qui**, senza polling, come il `release`.
           * Non si aspetta: il turno accodato può durare minuti e questo stream deve
           * chiudersi adesso. La prologue del drain (claim + turno durevole + eventi) è
           * sincrona, quindi `queue_changed`/`delivery_updated` finiscono nella coda del
           * writer **prima** del `drain()` qui sotto.
           */
          drainQueue(chatId);
          unsubscribeQueue?.();
          unsubscribeQueue = null;
          // Prima di chiudere la risposta, l'ultimo frame (turn_end/error) deve uscire:
          // l'accodamento è sincrono, il pump è l'unico che scrive davvero.
          await writer.drain();
          deps.onSseStats?.(writer.stats);
          deps.metrics?.onStreamClose(writer.stats);
          deps.metrics?.onTurnEnd({
            status: turnOutcome.status,
            timedOut: turnOutcome.errorCode === "TURN_TIMEOUT",
            durationMs: Date.now() - turnStartedAtMs,
            contextTokens: turnContextTokens,
          });
          // Una riga `[turn]` per turno finito (ticket 156): la misura l'ha riempita
          // l'adapter, l'esito lo decide questo blocco. Una chiamata sola, di proposito.
          opened.measure.finish({
            status: turnOutcome.status,
            errorCode: turnOutcome.errorCode,
            elapsedMs: Date.now() - turnStartedAtMs,
          });
        }
      });
    } catch (err) {
      opened.release();
      throw err;
    }

    res.headers.set("X-Accel-Buffering", "no");
    res.headers.set("Cache-Control", "no-cache, no-transform");
    return res;
  });

  return router;
}
