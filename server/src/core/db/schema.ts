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
    /**
     * Contatore monotono dei messaggi della chat (ticket 122). È l'unica sorgente del
     * `chat_messages.seq`: si incrementa in transazione `IMMEDIATE`, mai con `MAX(seq)+1`,
     * così la cancellazione di un messaggio non ricicla mai un `seq` già usato.
     */
    lastSeq: integer("last_seq").notNull().default(0),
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
    /**
     * Chiave d'ordine **immutabile** per chat (ticket 122): assegnata una sola volta dal
     * contatore `chat_sessions.last_seq`, mai riscritta. `createdAt` resta un timestamp di
     * comodo (e cambia: la bolla dell'assistente nasce vuota e si riempie a fine turno).
     *
     * `null` solo per la bolla dell'assistente mentre il turno è in corso: la riga deve
     * esistere da subito per la FK di `deliver_file`, ma il suo `seq` si assegna alla fine,
     * così resta l'ultimo messaggio del turno anche se nel frattempo è arrivato uno steer.
     */
    seq: integer("seq"),
    /** Idempotenza dello steer (ticket 124): id del messaggio scelto dal client. */
    clientMessageId: text("client_message_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_messages_chat").on(t.chatId, t.createdAt),
    /**
     * Cursore O(log n) su `(chat_id, seq)` e garanzia strutturale di unicità. In SQLite i
     * `NULL` sono distinti in un indice unico, quindi più bolle in attesa non collidono.
     */
    uniqueIndex("uq_messages_chat_seq").on(t.chatId, t.seq),
    uniqueIndex("uq_messages_chat_client_id")
      .on(t.chatId, t.clientMessageId)
      .where(sql`${t.clientMessageId} IS NOT NULL`),
  ],
);

/**
 * Turni durevoli (ticket 122 per lo schema, 123 per la macchina a stati).
 *
 * L'indice unico **parziale** su `chat_id` dei soli `running` è il mutex del turno: al
 * massimo un turno in corso per chat, imposto dal DB e non dalla memoria del processo.
 */
export const chatTurns = sqliteTable(
  "chat_turns",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["running", "completed", "aborted", "failed"],
    }).notNull(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    lastHeartbeatAt: integer("last_heartbeat_at", {
      mode: "timestamp_ms",
    }).notNull(),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    assistantMessageId: text("assistant_message_id").references(
      () => chatMessages.id,
      { onDelete: "set null" },
    ),
    steerCount: integer("steer_count").notNull().default(0),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
  },
  (t) => [
    index("idx_turns_chat_status").on(t.chatId, t.status),
    uniqueIndex("uq_turns_single_running_per_chat")
      .on(t.chatId)
      .where(sql`${t.status} = 'running'`),
  ],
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
    /**
     * `expired` (ticket 146) = scaduta per evento: chat archiviata o nuovo turno nella
     * chat. È l'unico stato in cui la card resta visibile ma non è più confermabile.
     */
    status: text("status", {
      enum: ["pending", "confirmed", "rejected", "expired"],
    })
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
     * risolte (`confirmed`/`rejected`) e quelle scadute (`expired`, ticket 146) non entrano
     * nell'indice, quindi la storia della chat non occupa spazio né collide con le nuove
     * proposte. Il predicato resta `= 'pending'`: aggiungere stati non richiede migrazioni.
     */
    uniqueIndex("uq_pending_active_dedupe")
      .on(t.chatId, t.turnId, t.actionType, t.dedupeKey)
      .where(sql`${t.status} = 'pending' AND ${t.dedupeKey} IS NOT NULL`),
  ],
);

/**
 * Artefatti: un widget che la persona ha **fissato**.
 *
 * Tre livelli (DESIGN.md → «Ciclo di vita degli artefatti»): il turno vive nel messaggio e
 * non ha riga qui; `user` è questo (fissato da un utente); `global` non è una riga per
 * utente ma uno spec nel pacchetto del plugin. Lo `scope` esiste già per non dover
 * migrare quando arriva il terzo livello.
 *
 * `chatId`/`messageId` sono la provenienza, non la proprietà: se la chat viene cancellata
 * l'artefatto resta, perché è stato fissato proprio per non perderlo.
 */
export const artifacts = sqliteTable(
  "artifacts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    chatId: text("chat_id").references(() => chatSessions.id, {
      onDelete: "set null",
    }),
    messageId: text("message_id").references(() => chatMessages.id, {
      onDelete: "set null",
    }),
    scope: text("scope", { enum: ["user", "global"] })
      .notNull()
      .default("user"),
    /** Quale libreria ha generato la spec: una spec è valida solo contro la sua. */
    library: text("library", { enum: ["chat", "canvas", "dashboard"] })
      .notNull()
      .default("chat"),
    title: text("title").notNull(),
    spec: text("spec").notNull(),
    /** Sorgenti `query` collegate (fase «collega sorgente»): JSON, null = dati congelati. */
    dataBindingsJson: text("data_bindings_json"),
    pinnedAt: integer("pinned_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_artifacts_user_app").on(t.userId, t.appId, t.pinnedAt),
    index("idx_artifacts_chat").on(t.chatId),
  ],
);
