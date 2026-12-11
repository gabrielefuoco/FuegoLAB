import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema";

export * from "./auth-schema";

// Tutte le colonne temporali di piattaforma usano mode: "timestamp_ms" (epoch ms, mai secondi).

export const apiTokens = sqliteTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes").notNull(),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_api_tokens_hash").on(t.tokenHash),
    index("idx_api_tokens_user").on(t.userId),
  ],
);

export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    agentId: text("agent_id").notNull(),
    title: text("title").notNull().default("Nuova chat"),
    piSessionPath: text("pi_session_path").notNull(),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    lastContextTokens: integer("last_context_tokens"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_chats_user_app").on(t.userId, t.appId, t.archived, t.updatedAt),
  ],
);

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    turnId: text("turn_id").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    toolSummaryJson: text("tool_summary_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [index("idx_messages_chat").on(t.chatId, t.createdAt)],
);

/**
 * File allegati ai messaggi. Il nome su disco è l'id: il nome originale resta solo come
 * etichetta, quindi non può uscire dalla cartella dell'utente.
 */
export const attachments = sqliteTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    chatId: text("chat_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => chatMessages.id, {
      onDelete: "cascade",
    }),
    filename: text("filename").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_attachments_chat").on(t.chatId, t.createdAt),
    index("idx_attachments_message").on(t.messageId),
    index("idx_attachments_user").on(t.userId),
  ],
);

export const pendingActions = sqliteTable(
  "pending_actions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    turnId: text("turn_id").notNull(),
    actionType: text("action_type").notNull(),
    payloadJson: text("payload_json").notNull(),
    resultJson: text("result_json"),
    status: text("status", { enum: ["pending", "confirmed", "rejected"] })
      .notNull()
      .default("pending"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
    /** `requestId` della richiesta che ha risolto l'azione (replay idempotente). */
    requestId: text("request_id"),
    /** sha256 del JSON canonico del payload che ha risolto l'azione. */
    payloadHash: text("payload_hash"),
    /**
     * Chiave di deduplica dichiarata dal dominio (ticket 128): identifica l'entità che la
     * proposta rappresenta. `null` = nessuna deduplica (default: meglio nessuna deduplica
     * che una chiave ambigua che nasconde proposte legittime).
     */
    dedupeKey: text("dedupe_key"),
  },
  (t) => [
    index("idx_pending_chat_turn").on(t.chatId, t.turnId),
    index("idx_pending_user_status").on(t.userId, t.appId, t.status),
    index("idx_pending_user_request").on(t.userId, t.requestId),
    /**
     * Deduplica O(log n) delle proposte attive (ticket 128). Indice **parziale**: le righe
     * risolte (`confirmed`/`rejected`) e quelle senza chiave non entrano nell'indice, quindi
     * la storia della chat non occupa spazio né collide con le nuove proposte.
     */
    uniqueIndex("uq_pending_active_dedupe")
      .on(t.chatId, t.turnId, t.actionType, t.dedupeKey)
      .where(sql`${t.status} = 'pending' AND ${t.dedupeKey} IS NOT NULL`),
  ],
);
