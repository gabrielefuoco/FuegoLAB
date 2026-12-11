import fs from "node:fs";
import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { ChatMessageDto, ChatSummary } from "@fuegolab/shared/apps";
import type { PendingAction } from "@fuegolab/shared/hitl";
import {
  finalizeStreamParts,
  reduceStreamParts,
  type SseEvent,
  type StreamPart,
} from "@fuegolab/shared/sse";
import type { AppEnv } from "../auth/types";
import { db as defaultDb, getDefaultDb } from "../db/client";
import { chatMessages, chatSessions, pendingActions } from "../db/schema";
import { jsonError } from "../http/errors";
import { MAX_MESSAGE_CHARS } from "../http/rateLimit";
import {
  findSkill,
  loadAgentSkills,
  parseSkillCommand,
  skillBody,
} from "../workspace/skills";
import { workspaceDirFor } from "../workspace/paths";
import { CORE_TOOL_LABELS } from "../attachments/readTool";
import {
  attachmentsForMessages,
  bindAttachments,
  deleteChatAttachmentFiles,
  serializeAttachment,
  stageAttachmentsForAgent,
} from "../attachments/routes";
import {
  InvalidPathSegmentError,
  agentDirFor,
  buildPiSessionPath,
  getDataDir,
  safeResolveUnder,
  sessionsDirFor,
  sandboxDirFor,
  sessionsRootDir,
} from "../pi/paths";
import {
  type OpenedSession,
  ChatBusyError,
  ProviderBusyError,
  type PiSessionHost,
  getDefaultSessionHost,
} from "../pi/sessionHost";
import { BoundedSseWriter, type SseWriterStats } from "./sseWriter";
import { parseCompactCommand, toSseCompactionEvents } from "./compaction";
import { getBackendApp as defaultGetBackendApp } from "../registry";
import type { BackendAgentDefinition, BackendAppDefinition } from "../registry/types";

const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 200;
const DEFAULT_HEARTBEAT_MS = 15_000;
/** Coda SSE per turno: oltre, si droppa/coalesce invece di crescere in memoria. */
export const DEFAULT_SSE_QUEUE_SIZE = 64;

export interface ChatRoutesDeps {
  db?: typeof defaultDb;
  sessionHost?: PiSessionHost;
  getApp?: (appId: string) => BackendAppDefinition | undefined;
  dataDir?: string;
  heartbeatIntervalMs?: number;
  /** Slot della coda SSE (default 64). */
  sseQueueSize?: number;
  /** Da questa profondità i `thinking_delta` si droppano (default metà coda). */
  sseThinkingDropThreshold?: number;
  /** Osservabilità: statistiche del writer a fine turno (metriche del ticket 138). */
  onSseStats?: (stats: SseWriterStats) => void;
}

function makeChatTitle(firstPrompt: string): string {
  const cleaned = firstPrompt.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Nuova chat";
  return cleaned.length > 48 ? `${cleaned.slice(0, 45)}...` : cleaned;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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

function serializeMessage(
  row: typeof chatMessages.$inferSelect,
  attachments?: ChatMessageDto["attachments"],
): ChatMessageDto {
  const { toolSummary, parts } = parseToolSummaryJson(row.toolSummaryJson);
  return {
    id: row.id,
    chatId: row.chatId,
    turnId: row.turnId,
    role: row.role,
    content: row.content,
    ...(toolSummary ? { toolSummary } : {}),
    ...(parts ? { parts } : {}),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

function serializePendingAction(
  row: typeof pendingActions.$inferSelect,
): PendingAction {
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
  };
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

function parsePaginationParams(
  beforeRaw: string | undefined,
  beforeIdRaw: string | undefined,
  limitRaw: string | undefined,
):
  | {
      ok: true;
      limit: number;
      beforeDate: Date | null;
      beforeId: string | null;
    }
  | { ok: false; message: string } {
  let limit = DEFAULT_PAGE_LIMIT;
  if (limitRaw !== undefined && limitRaw.trim() !== "") {
    const parsed = Number(limitRaw);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return { ok: false, message: "Parametro limit non valido" };
    }
    limit = Math.min(parsed, MAX_PAGE_LIMIT);
  }

  if (beforeRaw === undefined || beforeRaw.trim() === "") {
    return { ok: true, limit, beforeDate: null, beforeId: null };
  }

  const trimmed = beforeRaw.trim();
  const pipeIdx = trimmed.indexOf("|");
  let isoPart = trimmed;
  let idPart: string | null = beforeIdRaw?.trim() || null;

  if (pipeIdx !== -1) {
    isoPart = trimmed.slice(0, pipeIdx);
    const cursorId = trimmed.slice(pipeIdx + 1).trim();
    if (!cursorId) {
      return { ok: false, message: "Cursore before non valido" };
    }
    idPart = cursorId;
  }

  const beforeDate = new Date(isoPart);
  if (Number.isNaN(beforeDate.getTime())) {
    return { ok: false, message: "Parametro before non valido" };
  }

  return { ok: true, limit, beforeDate, beforeId: idPart };
}

export function createChatRoutes(deps: ChatRoutesDeps = {}): Hono<AppEnv> {
  const db = deps.db ?? getDefaultDb();
  const sessionHost = deps.sessionHost ?? getDefaultSessionHost();
  const getApp = deps.getApp ?? defaultGetBackendApp;
  const dataDir = deps.dataDir ? getDataDir(deps.dataDir) : undefined;

  /**
   * `/skill:nome richiesta` → il corpo della skill davanti alla richiesta, così il modello
   * la applica anche quando non l'avrebbe scelta da sé. Il messaggio salvato resta quello
   * scritto dall'utente: l'espansione vale solo per il turno.
   */
  const resolvePromptText = (
    text: string,
    agent: BackendAgentDefinition,
    userId: string,
  ): string => {
    const parsed = parseSkillCommand(text);
    if (!parsed || !agent.toolbox?.workspace) return text;

    const workspaceDir = workspaceDirFor(userId, agent.id, dataDir);
    const { skills } = loadAgentSkills({
      workspaceDir,
      sandboxDir: sandboxDirFor(dataDir),
      agentDir: agentDirFor(dataDir),
    });
    const skill = findSkill(skills, parsed.name);
    if (!skill) return text;

    return [
      `Segui questa procedura (skill "${skill.name}").`,
      "",
      skillBody(skill),
      "",
      "---",
      parsed.request
        ? `Richiesta: ${parsed.request}`
        : "Richiesta: applica la procedura.",
    ].join("\n");
  };
  const heartbeatIntervalMs =
    deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_MS;
  const sseQueueSize = deps.sseQueueSize ?? DEFAULT_SSE_QUEUE_SIZE;

  const router = new Hono<AppEnv>();

  // GET /api/apps/:appId/chats
  router.get("/apps/:appId/chats", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    if (!getApp(appId)) {
      return jsonError(c, "NOT_FOUND", "App non trovata", 404);
    }

    const rows = await db
      .select({
        chat: chatSessions,
        pendingCount: sql<number>`count(case when ${pendingActions.status} = 'pending' then 1 end)`,
      })
      .from(chatSessions)
      .leftJoin(
        pendingActions,
        and(
          eq(pendingActions.chatId, chatSessions.id),
          eq(pendingActions.userId, user.id),
        ),
      )
      .where(
        and(eq(chatSessions.userId, user.id), eq(chatSessions.appId, appId)),
      )
      .groupBy(chatSessions.id)
      .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id));

    return c.json(
      rows.map(({ chat, pendingCount }) =>
        serializeChatSummary(chat, Number(pendingCount ?? 0)),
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
      .json<{ agentId?: unknown }>()
      .catch(() => null);
    if (
      body !== null &&
      body.agentId !== undefined &&
      typeof body.agentId !== "string"
    ) {
      return jsonError(c, "VALIDATION", "agentId deve essere una stringa", 400);
    }

    const requestedAgentId =
      typeof body?.agentId === "string" ? body.agentId.trim() : undefined;
    const agentId = requestedAgentId || Object.keys(appDef.agents)[0];
    if (!agentId || !appDef.agents[agentId]) {
      return jsonError(c, "VALIDATION", "Agente non valido", 400);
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

    const [chat] = await db
      .select()
      .from(chatSessions)
      .where(
        and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)),
      );

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    const parsed = parsePaginationParams(
      c.req.query("before"),
      c.req.query("beforeId"),
      c.req.query("limit"),
    );
    if (!parsed.ok) {
      return jsonError(c, "VALIDATION", parsed.message, 400);
    }

    const { limit, beforeDate, beforeId } = parsed;

    const cursorCond = beforeDate
      ? beforeId
        ? or(
            lt(chatMessages.createdAt, beforeDate),
            and(
              eq(chatMessages.createdAt, beforeDate),
              lt(chatMessages.id, beforeId),
            ),
          )
        : lt(chatMessages.createdAt, beforeDate)
      : undefined;

    const msgRowsDesc = await db
      .select()
      .from(chatMessages)
      .where(
        cursorCond
          ? and(eq(chatMessages.chatId, chatId), cursorCond)
          : eq(chatMessages.chatId, chatId),
      )
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(limit + 1);

    const hasMore = msgRowsDesc.length > limit;
    const pageDesc = hasMore ? msgRowsDesc.slice(0, limit) : msgRowsDesc;
    const attachmentMap = await attachmentsForMessages(
      db,
      pageDesc.map((row) => row.id),
    );
    const messages = pageDesc
      .reverse()
      .map((row) => serializeMessage(row, attachmentMap.get(row.id)));

    const oldest = messages[0];
    const nextCursor =
      hasMore && oldest ? `${oldest.createdAt}|${oldest.id}` : null;

    const activeTurnId = sessionHost.getActiveTurnId(user.id, chatId);
    const turnIds = Array.from(
      new Set([
        ...messages.map((m) => m.turnId),
        ...(activeTurnId ? [activeTurnId] : []),
      ]),
    );

    const actionWhere = beforeDate
      ? turnIds.length > 0
        ? and(
            eq(pendingActions.chatId, chatId),
            eq(pendingActions.userId, user.id),
            inArray(pendingActions.turnId, turnIds),
          )
        : null
      : turnIds.length > 0
        ? and(
            eq(pendingActions.chatId, chatId),
            eq(pendingActions.userId, user.id),
            or(
              inArray(pendingActions.turnId, turnIds),
              eq(pendingActions.status, "pending"),
            ),
          )
        : and(
            eq(pendingActions.chatId, chatId),
            eq(pendingActions.userId, user.id),
            eq(pendingActions.status, "pending"),
          );

    const actionRows = actionWhere
      ? await db
          .select()
          .from(pendingActions)
          .where(actionWhere)
          .orderBy(asc(pendingActions.createdAt), asc(pendingActions.id))
      : [];

    return c.json({
      messages,
      actions: actionRows.map(serializePendingAction),
      activeTurnId,
      hasMore,
      nextCursor,
    });
  });

  // PATCH /api/chats/:chatId
  router.patch("/chats/:chatId", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const [chat] = await db
      .select()
      .from(chatSessions)
      .where(
        and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)),
      );

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    if (sessionHost.isBusy(user.id, chatId)) {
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

    const [updated] = await db
      .update(chatSessions)
      .set(patch)
      .where(
        and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)),
      )
      .returning();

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

    const [chat] = await db
      .select()
      .from(chatSessions)
      .where(
        and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)),
      );

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    if (sessionHost.isBusy(user.id, chatId)) {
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

    sessionHost.dispose(user.id, chatId);

    // I file su disco non seguono il cascade SQL: si tolgono esplicitamente.
    await deleteChatAttachmentFiles(db, { userId: user.id, chatId, dataDir });

    await db
      .delete(chatSessions)
      .where(
        and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)),
      );

    removeResolvedSessionPath(resolvedPath);

    return c.json({ ok: true });
  });

  // POST /api/chats/:chatId/abort
  router.post("/chats/:chatId/abort", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const [chat] = await db
      .select({ id: chatSessions.id })
      .from(chatSessions)
      .where(
        and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)),
      );

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    const aborted = await sessionHost.abort(user.id, chatId);
    return c.json({ aborted });
  });

  // POST /api/chats/:chatId/messages
  router.post("/chats/:chatId/messages", async (c) => {
    const user = c.get("user");
    const chatId = c.req.param("chatId");

    const body = await c.req
      .json<{ content?: unknown; attachmentIds?: unknown }>()
      .catch(() => null);
    const rawContent =
      body && typeof body.content === "string" ? body.content : "";
    const content = rawContent.trim();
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

    const [chat] = await db
      .select()
      .from(chatSessions)
      .where(
        and(eq(chatSessions.id, chatId), eq(chatSessions.userId, user.id)),
      );

    if (!chat) {
      return jsonError(c, "NOT_FOUND", "Chat non trovata", 404);
    }

    const appDef = getApp(chat.appId);
    const agent = appDef?.agents[chat.agentId];
    if (!appDef || !agent) {
      return jsonError(c, "INTERNAL", "Agente non disponibile", 500);
    }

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
      if (sessionHost.isBusy(user.id, chatId)) {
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
          userId: user.id,
          appId: chat.appId,
          agent,
          chatId,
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
          if (ev.type !== "compaction_start" && ev.type !== "compaction_end") return;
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
        }
      });

      compactRes.headers.set("X-Accel-Buffering", "no");
      compactRes.headers.set("Cache-Control", "no-cache, no-transform");
      return compactRes;
    }

    // Se un run è già attivo, instrada con steer() sullo stesso turnId.
    const activeTurnIdBefore = sessionHost.getActiveTurnId(user.id, chatId);
    const steerStatus = await sessionHost.steer(user.id, chatId, content);
    if (steerStatus !== "no_session") {
      const activeTurnId =
        sessionHost.getActiveTurnId(user.id, chatId) ??
        activeTurnIdBefore ??
        "";

      let userMessageId: string | null = null;
      if (steerStatus === "queued") {
        userMessageId = crypto.randomUUID();
        await db.insert(chatMessages).values({
          id: userMessageId,
          chatId,
          turnId: activeTurnId,
          role: "user",
          content,
          createdAt: new Date(),
        });
      }

      const steerRes = streamSSE(c, async (stream) => {
        let closed = false;
        stream.onAbort(() => {
          closed = true;
        });
        if (closed || stream.closed || stream.aborted) return;
        try {
          await stream.writeSSE({
            event: "steer_queued",
            data: JSON.stringify({
              turnId: activeTurnId,
              userMessageId,
              status: steerStatus,
            }),
          });
        } catch {
          closed = true;
        }
      });
      steerRes.headers.set("X-Accel-Buffering", "no");
      steerRes.headers.set("Cache-Control", "no-cache, no-transform");
      return steerRes;
    }

    const turnId = crypto.randomUUID();
    const userMessageId = crypto.randomUUID();
    const assistantMessageId = crypto.randomUUID();
    let onHitlProposed: (action: PendingAction) => void = () => {};

    let acquired: OpenedSession;
    try {
      acquired = await sessionHost.openSession({
        userId: user.id,
        appId: chat.appId,
        agent,
        chatId,
        turnRuntime: {
          turnId,
          emitHitlProposed: (action) => onHitlProposed(action),
        },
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
        // Saturazione (ticket 142): niente 503, niente toast. Il messaggio utente resta
        // in cronologia, il turno nasce `failed` e l'errore compare **in chat**.
        const busyMessage = err.message;
        try {
          await db.insert(chatMessages).values({
            id: userMessageId,
            chatId,
            turnId,
            role: "user",
            content,
            createdAt: new Date(),
          });
          if (attachmentIds.length > 0) {
            await bindAttachments(db, {
              userId: user.id,
              chatId,
              messageId: userMessageId,
              attachmentIds,
            });
          }
        } catch {
          // Best effort: il turno fallisce anche se la cronologia non si aggiorna.
        }

        const busyRes = streamSSE(c, async (stream) => {
          try {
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
      return jsonError(
        c,
        "AGENT_ERROR",
        err instanceof Error
          ? err.message
          : "Errore durante l'inizializzazione dell'agente.",
        502,
      );
    }

    let res: Response;
    try {
      res = streamSSE(c, async (stream) => {
        let streamClosed = false;
        let unsubscribe: (() => void) | null = null;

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
        });

        /** Accodare è sincrono: l'ordine resta quello di arrivo, l'attesa la fa il pump. */
        const emit = (ev: SseEvent): Promise<void> => {
          writer.enqueue(ev);
          return Promise.resolve();
        };

        const emitHeartbeat = (): Promise<void> => {
          writer.enqueueHeartbeat();
          return Promise.resolve();
        };

        const heartbeatTimer = setInterval(() => {
          void emitHeartbeat();
        }, heartbeatIntervalMs);
        heartbeatTimer.unref?.();

        onHitlProposed = (action) => {
          void emit({ event: "hitl_proposed", data: { action } });
        };

        acquired.turnRef.current = {
          turnId,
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

        try {
          const userCreatedAt = new Date();
          await db.insert(chatMessages).values({
            id: userMessageId,
            chatId,
            turnId,
            role: "user",
            content,
            createdAt: userCreatedAt,
          });

          // Il messaggio dell'assistente esiste **da subito**: `deliver_file` ci lega i
          // file durante il turno, e la FK ha bisogno della riga. Il contenuto si scrive
          // alla fine.
          await db.insert(chatMessages).values({
            id: assistantMessageId,
            chatId,
            turnId,
            role: "assistant",
            content: "",
            createdAt: new Date(userCreatedAt.getTime() + 1),
          });

          const bound =
            attachmentIds.length > 0
              ? await bindAttachments(db, {
                  userId: user.id,
                  chatId,
                  messageId: userMessageId,
                  attachmentIds,
                })
              : [];
          const attachmentNote =
            bound.length > 0
              ? stageAttachmentsForAgent({
                  userId: user.id,
                  agentId: chat.agentId,
                  sandboxDir: sandboxDirFor(dataDir),
                  // Con un workspace gli allegati finiscono in <ws>/inbox: gli stessi file
                  // sono visibili sia a `read` sia a `bash` (/work/inbox).
                  workspaceDir: agent.toolbox?.workspace
                    ? workspaceDirFor(user.id, chat.agentId, dataDir)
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

          unsubscribe = acquired.session.subscribe((ev) => {
            if (ev.type === "message_update") {
              const ame = ev.assistantMessageEvent;
              if (ame?.type === "thinking_start") {
                const sseEv: SseEvent = { event: "thinking_start", data: {} };
                parts = reduceStreamParts(parts, sseEv);
                void emit(sseEv);
              } else if (ame?.type === "thinking_delta") {
                const delta = ame.delta ?? "";
                if (delta) {
                  const sseEv: SseEvent = {
                    event: "thinking_delta",
                    data: { delta },
                  };
                  parts = reduceStreamParts(parts, sseEv);
                  void emit(sseEv);
                }
              } else if (ame?.type === "thinking_end") {
                const content = ame.content ?? "";
                const sseEv: SseEvent = {
                  event: "thinking_end",
                  data: content ? { content } : {},
                };
                parts = reduceStreamParts(parts, sseEv);
                void emit(sseEv);
              } else if (ame?.type === "text_delta") {
                const delta = ame.delta ?? "";
                if (delta) {
                  deltaBuffer += delta;
                  const sseEv: SseEvent = {
                    event: "text_delta",
                    data: { delta },
                  };
                  parts = reduceStreamParts(parts, sseEv);
                  void emit(sseEv);
                }
              }
            } else if (ev.type === "tool_execution_start") {
              const label =
                agent.toolLabels?.[ev.toolName] ??
                CORE_TOOL_LABELS[ev.toolName] ?? `Eseguo ${ev.toolName}...`;
              const sseEv: SseEvent = {
                event: "tool_start",
                data: {
                  toolCallId: ev.toolCallId,
                  toolName: ev.toolName,
                  label,
                },
              };
              parts = reduceStreamParts(parts, sseEv);
              void emit(sseEv);
            } else if (ev.type === "tool_execution_end") {
              const sseEv: SseEvent = {
                event: "tool_end",
                data: {
                  toolCallId: ev.toolCallId,
                  toolName: ev.toolName,
                  ok: !ev.isError,
                },
              };
              parts = reduceStreamParts(parts, sseEv);
              void emit(sseEv);
            } else if (ev.type === "compaction_start" || ev.type === "compaction_end") {
              // Il timer dei 90 s vive in `runTurn` e si sospende da sé su questi eventi:
              // qui si emette solo il divisore per il client.
              for (const sseEv of toSseCompactionEvents(ev)) {
                parts = reduceStreamParts(parts, sseEv);
                void emit(sseEv);
              }
            } else if (ev.type === "agent_settled") {
              settledAborted = Boolean(ev.aborted);
            }
          });

          const turnResult = await sessionHost.runTurn(
            acquired.session,
            resolvePromptText(content, agent, user.id) + attachmentNote,
          );

          const isAborted = turnResult.aborted || settledAborted;
          const rawText =
            acquired.session.getLastAssistantText() ?? deltaBuffer;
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

          const [latestRow] = await db
            .select({ maxCreatedAt: sql<number | null>`max(${chatMessages.createdAt})` })
            .from(chatMessages)
            .where(eq(chatMessages.chatId, chatId));
          const latestMsgMs =
            latestRow?.maxCreatedAt != null ? Number(latestRow.maxCreatedAt) : 0;
          const minNextMs = Math.max(
            userCreatedAt.getTime(),
            Number.isFinite(latestMsgMs) ? latestMsgMs : 0,
          );
          const nowMs = Date.now();
          const finishedAt = new Date(nowMs <= minNextMs ? minNextMs + 1 : nowMs);

          const contextTokens =
            acquired.session.getContextUsage()?.tokens ?? null;
          const candidateTitle =
            chat.title === "Nuova chat" ? makeChatTitle(content) : undefined;
          const newTitle =
            candidateTitle && candidateTitle !== chat.title
              ? candidateTitle
              : undefined;

          await db
            .update(chatMessages)
            .set({
              content: finalText,
              toolSummaryJson: shouldPersistParts
                ? JSON.stringify({ parts: finalizedParts })
                : null,
              createdAt: finishedAt,
            })
            .where(eq(chatMessages.id, assistantMessageId));

          await db
            .update(chatSessions)
            .set({
              ...(newTitle ? { title: newTitle } : {}),
              ...(contextTokens !== null
                ? { lastContextTokens: contextTokens }
                : {}),
              updatedAt: finishedAt,
            })
            .where(
              and(
                eq(chatSessions.id, chatId),
                eq(chatSessions.userId, user.id),
              ),
            );

          await emit({
            event: "turn_end",
            data: {
              turnId,
              assistantMessageId,
              contextTokens,
              aborted: isAborted,
              ...(newTitle ? { chatTitle: newTitle } : {}),
            },
          });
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
            }
          } catch {
            // best effort: non mascherare l'errore vero
          }

          const message =
            err instanceof Error && err.message
              ? err.message
              : "Errore durante la generazione.";
          await emit({
            event: "error",
            data: {
              code: err instanceof ChatBusyError ? "CHAT_BUSY" : "AGENT_ERROR",
              message,
            },
          });
        } finally {
          clearInterval(heartbeatTimer);
          unsubscribe?.();
          // `release()` chiude la sessione del turno: niente pool, niente sessioni oziose.
          acquired.release();
          // Prima di chiudere la risposta, l'ultimo frame (turn_end/error) deve uscire:
          // l'accodamento è sincrono, il pump è l'unico che scrive davvero.
          await writer.drain();
          deps.onSseStats?.(writer.stats);
        }
      });
    } catch (err) {
      acquired.release();
      throw err;
    }

    res.headers.set("X-Accel-Buffering", "no");
    res.headers.set("Cache-Control", "no-cache, no-transform");
    return res;
  });

  return router;
}
