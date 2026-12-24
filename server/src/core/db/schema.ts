import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema";

export * from "./auth-schema";

// Tutte le colonne temporali di piattaforma usano mode: "timestamp_ms" (epoch ms, mai secondi).

/**
 * **Istanza** (ticket 170): il contenitore con un nome che possiede dati, file e membri.
 * È l'unità di proprietà: al suo interno vivono 1..N agenti (definizioni del plugin) e
 * 1..N membri. `instance_members.role = 'owner'` è il titolare, chi l'ha creata.
 */
export const instances = sqliteTable(
  "instances",
  {
    id: text("id").primaryKey(),
    appId: text("app_id").notNull(),
    name: text("name").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_instances_app").on(t.appId),
    index("idx_instances_created").on(t.createdAt),
  ],
);

/** Gli agenti dell'istanza: definizioni del plugin, con nome e ordine di presentazione. */
export const instanceAgents = sqliteTable(
  "instance_agents",
  {
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    agentId: text("agent_id").notNull(),
    name: text("name"),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.agentId] }),
    index("idx_instance_agents_instance").on(t.instanceId, t.sort),
  ],
);

/** I membri dell'istanza: il titolare (chi l'ha creata) e gli altri membri. */
export const instanceMembers = sqliteTable(
  "instance_members",
  {
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "member"] })
      .notNull()
      .default("member"),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.userId] }),
    index("idx_instance_members_user").on(t.userId),
    uniqueIndex("uq_instance_members_owner")
      .on(t.instanceId)
      .where(sql`${t.role} = 'owner'`),
  ],
);

/**
 * **Segreti delle istanze** (ticket 208): un valore riservato per (istanza, chiave).
 *
 * Il valore sta **solo cifrato** (`value_ciphertext`, AES-256-GCM con `SECRETS_KEY`, vedi
 * `core/secrets/crypto.ts`): un dump del DB non lo rivela. Lo dichiara il plugin nel suo
 * contratto di backend, lo scrive **solo il titolare** dalle rotte del Core, e lo legge
 * solo il server (il contesto del plugin) — mai il client, il prompt o i log.
 *
 * `updated_by` è l'id dell'utente che l'ha scritto: nessuna FK, così il segreto resta
 * valido anche se l'account che l'ha scritto viene rimosso.
 */
export const instanceSecrets = sqliteTable(
  "instance_secrets",
  {
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    valueCiphertext: text("value_ciphertext").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    updatedBy: text("updated_by").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.key] }),
    index("idx_instance_secrets_instance").on(t.instanceId),
  ],
);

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
    /**
     * L'istanza di cui è la chat (ticket 170). Nullable per le chat storiche delle app
     * senza istanza di default e per il backfill: le rotte nuove la valorizzano sempre
     * quando l'app ha un'istanza.
     */
    instanceId: text("instance_id").references(() => instances.id, {
      onDelete: "cascade",
    }),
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
    /**
     * Coda in pausa (ticket 152): il drain non parte e gli elementi restano `queued` con
     * `hold_reason = "paused"`. Vive sulla chat, non su un elemento: "ferma la coda" è una
     * proprietà della conversazione, non del singolo messaggio.
     */
    queuePaused: integer("queue_paused", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_chats_user_app").on(t.userId, t.appId, t.archived, t.updatedAt),
    index("idx_chats_instance").on(t.instanceId, t.archived, t.updatedAt),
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
    /**
     * L'autore del messaggio (ticket 173): solo per `role = 'user'`, `NULL` per
     * l'assistente. `ON DELETE SET NULL`: togliere un membro (o cancellare l'utente) non
     * porta via il messaggio dall'istanza — la chat resta la storia di chi ci ha scritto.
     */
    authorId: text("author_id").references(() => user.id, {
      onDelete: "set null",
    }),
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
    /**
     * Turno silenzioso (es. auto-riparazione widget): il modello lo vede nello storico,
     * la UI non lo disegna.
     */
    hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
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
 * Coda durevole per chat (ticket 152): i **desideri di turno**, non i turni.
 *
 * `chat_turns` dice chi lavora (il mutex vive la, indice unico parziale sui `running`),
 * `chat_queue` dice chi aspetta. Un elemento non è un messaggio in cronologia finché non
 * parte: `chat_messages` compare solo quando il turno nasce (`turn_id` qui è il legame).
 *
 * Ordine: `position` è la posizione in fila (1 = prossimo), `0` = non aspetta più. Si
 * rinumera dentro la stessa transazione `IMMEDIATE` di ogni uscita dalla fila, così due
 * letture consecutive non possono mostrare due elementi con la stessa posizione.
 *
 * Idempotenza: indice unico `(chat_id, client_message_id)`; `expires_at` è la finestra di
 * 24h (oltre, la stessa chiave è lavoro nuovo). In SQLite i `NULL` sono distinti in un
 * indice unico, quindi i messaggi senza chiave non collidono.
 */
export const chatQueue = sqliteTable(
  "chat_queue",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    clientMessageId: text("client_message_id"),
    status: text("status", {
      enum: [
        "queued",
        "starting",
        "running",
        "completed",
        "failed",
        "cancelled",
        "interrupted",
      ],
    })
      .notNull()
      .default("queued"),
    holdReason: text("hold_reason"),
    position: integer("position").notNull().default(0),
    turnId: text("turn_id"),
    errorCode: text("error_code"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_chat_queue_client_id").on(t.chatId, t.clientMessageId),
    index("idx_chat_queue_chat_status").on(t.chatId, t.status, t.position),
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
    /**
     * L'**istanza** della proposta (ticket 174): quella della chat che l'ha generata (o
     * l'istanza di default dell'app per le chat legacy). La decide qualunque suo membro:
     * l'appartenenza si legge da qui, non più da `user_id`.
     */
    instanceId: text("instance_id").references(() => instances.id, {
      onDelete: "cascade",
    }),
    /**
     * Chi ha **proposto** (ticket 174): l'autore del messaggio che ha generato il turno.
     * `NULL` per le proposte nate prima del ticket o senza messaggio (fallback su `user_id`).
     */
    proposedBy: text("proposed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    /**
     * Chi ha **deciso** (ticket 174): il membro che ha confermato o annullato. La data è
     * `resolved_at` (valorizzata anche dalle scadenze, con `decided_by` `NULL`).
     */
    decidedBy: text("decided_by").references(() => user.id, {
      onDelete: "set null",
    }),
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
    /** Le proposte di un'istanza (ticket 174): l'inbox e le rotte leggono da qui. */
    index("idx_pending_instance_status").on(t.instanceId, t.status),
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
 * **Attese HITL asincrone**: collegamento fra una `pending_action` e un agente che ha
 * dichiarato `hitl_wait` chiudendo il turno per essere risvegliato appena l'utente decide.
 *
 * - Aperta = `closed_at IS NULL`. La chiusura (`UPDATE ... WHERE closed_at IS NULL RETURNING`)
 *   funge da claim atomico: due conferme concorrenti non svegliano mai due volte.
 * - `ON DELETE CASCADE` sia su `chat_sessions` sia su `pending_actions`: cancellando chat
 *   o proposta la riga sparisce senza orfani.
 */
export const hitlWaits = sqliteTable(
  "hitl_waits",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    agentId: text("agent_id").notNull(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    openedTurnId: text("opened_turn_id").notNull(),
    actionId: text("action_id")
      .notNull()
      .references(() => pendingActions.id, { onDelete: "cascade" }),
    note: text("note"),
    openedAt: integer("opened_at", { mode: "timestamp_ms" }).notNull(),
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    closedReason: text("closed_reason", {
      enum: ["woken", "expired", "closed_by_agent"],
    }),
  },
  (t) => [
    index("idx_hitl_waits_action_open").on(t.actionId, t.closedAt),
    index("idx_hitl_waits_chat_open").on(t.chatId, t.closedAt),
    uniqueIndex("uq_hitl_waits_open_action")
      .on(t.chatId, t.actionId)
      .where(sql`${t.closedAt} IS NULL`),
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
/**
 * **Artefatti** (ticket 182): un documento del workspace (markdown o pagina HTML) che
 * l'agente registra passando il path (`save_artifact`). La riga è solo la voce d'indice: il
 * file è la verità, e il `path` — relativo alla radice del workspace, unico per istanza —
 * è l'identità dell'artefatto (stesso path = stesso artefatto: upsert).
 *
 * Prima era una **spec di widget** fissata (userId, scope, library, spec): l'ha sostituita
 * il ticket 182 (ADR 0002). Le righe della vecchia forma le converte in file markdown
 * `migrateLegacyArtifacts()` (server/src/core/artifacts/legacyMigration.ts).
 */
export const artifacts = sqliteTable(
  "artifacts",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    /** Percorso del documento, relativo alla radice del workspace dell'istanza. */
    path: text("path").notNull(),
    /** Dedotto dal file: markdown (`.md`) o pagina HTML (`.html`). */
    kind: text("kind", { enum: ["md", "html"] }).notNull(),
    title: text("title").notNull(),
    /**
     * Le **proprietà** del frontmatter (ticket 202), copiate dal file alla registrazione:
     * cinque colonne per filtrare e ordinare in SQL, più il frontmatter grezzo in JSON.
     * Il file comanda; la riga è la copia indicizzata.
     */
    date: integer("date", { mode: "timestamp_ms" }),
    tags: text("tags").notNull().default("[]"),
    status: text("status", { enum: ["bozza", "pubblicata"] }),
    /** `order` del frontmatter: il numero che ordina le serie (`real`: 1.5 sta fra 1 e 2). */
    sortOrder: real("sort_order"),
    frontmatter: text("frontmatter").notNull().default("{}"),
    /** Chi l'ha salvato: una persona (`user`) o l'agente (`agent`). */
    createdByKind: text("created_by_kind", { enum: ["user", "agent"] }).notNull(),
    /** Id dell'utente o dell'agente, a seconda di `createdByKind`. */
    createdBy: text("created_by").notNull(),
    /** Provenienza: la chat in cui l'agente l'ha salvato (o `null`). */
    chatId: text("chat_id").references(() => chatSessions.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_artifacts_instance_path").on(t.instanceId, t.path),
    index("idx_artifacts_instance_updated").on(t.instanceId, t.updatedAt),
    index("idx_artifacts_instance_date").on(t.instanceId, t.date),
    index("idx_artifacts_instance_status").on(t.instanceId, t.status),
    index("idx_artifacts_chat").on(t.chatId),
  ],
);

/**
 * **Routine** (ticket 153): un'istruzione legata a un agente che deve succedere *senza che
 * nessuno apra l'app*.
 *
 * Un trigger solo per routine, e il trigger appartiene alla routine: `schedule` (un
 * `cron` di cinque campi, letto in casa) **oppure** `webhook` (un segreto). Cambiare tipo
 * di trigger non cambia l'`id` né lo storico dei run: è un `UPDATE`, non un delete+insert.
 *
 * Il segreto del webhook **non** è in chiaro: si salva `sha256(secret)` in
 * `webhook_secret_hash` e si confronta a tempo costante. Ruotarlo sostituisce l'hash
 * (il vecchio smette di funzionare subito), revocarlo lo azzera — la routine resta, il
 * canale no.
 */
export const routines = sqliteTable(
  "routines",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** L'istanza a cui appartiene la routine (ticket 170). */
    instanceId: text("instance_id").references(() => instances.id, {
      onDelete: "cascade",
    }),
    appId: text("app_id").notNull(),
    agentId: text("agent_id").notNull(),
    name: text("name").notNull(),
    instruction: text("instruction").notNull(),
    triggerKind: text("trigger_kind", {
      enum: ["schedule", "webhook"],
    }).notNull(),
    /** `m h dom mon dow` — obbligatorio per `schedule`, `NULL` per `webhook`. */
    cron: text("cron"),
    /** Obbligatorio: un cron senza fuso sbaglia di un'ora due volte l'anno. */
    timezone: text("timezone").notNull().default("Europe/Rome"),
    /** `sha256(secret)`: il segreto in chiaro si vede una volta sola, alla creazione. */
    webhookSecretHash: text("webhook_secret_hash"),
    /** Al tetto globale di turni: aspetta in coda (`wait`) o salta il run (`skip`). */
    limitPolicy: text("limit_policy", { enum: ["wait", "skip"] })
      .notNull()
      .default("wait"),
    paused: integer("paused", { mode: "boolean" }).notNull().default(false),
    /** Prossima occorrenza (solo `schedule`): la calcola il cron, non un timer. */
    nextRunAt: integer("next_run_at", { mode: "timestamp_ms" }),
    lastRunAt: integer("last_run_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    index("idx_routines_due").on(t.paused, t.triggerKind, t.nextRunAt),
    index("idx_routines_user_app").on(t.userId, t.appId, t.agentId),
    index("idx_routines_instance").on(t.instanceId, t.appId),
  ],
);

/**
 * Lo **storico dei run**: una riga per occorrenza, non per turno.
 *
 * Il run è un normale turno **in coda** (`queue_item_id`), non un meccanismo parallelo: lo
 * stato qui è una proiezione di quello dell'elemento in coda, e `turn_id` arriva quando il
 * drain lo fa partire. L'indice unico su `(routine_id, scheduled_for)` è la chiave di
 * idempotenza dello scheduler: due tick non accodano la stessa occorrenza due volte.
 *
 * `wait_id` esiste già (nullable) per il ticket `154` (routine interattiva): un run che
 * risveglia un'attesa. Non lo valorizza nessuno in questa iterazione.
 */
export const routineRuns = sqliteTable(
  "routine_runs",
  {
    id: text("id").primaryKey(),
    routineId: text("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["queued", "running", "completed", "failed", "cancelled", "skipped"],
    }).notNull(),
    /** `schedule` | `webhook` | `manual` («esegui adesso»). */
    source: text("source", { enum: ["schedule", "webhook", "manual"] }).notNull(),
    /** Payload del trigger (webhook o «esegui adesso»). Mai salvato se troppo grande. */
    payload: text("payload"),
    /** Occorrenza che ha generato il run: `NULL` per webhook e «esegui adesso». */
    scheduledFor: integer("scheduled_for", { mode: "timestamp_ms" }),
    /** L'elemento di `chat_queue` che il run è diventato. */
    queueItemId: text("queue_item_id"),
    turnId: text("turn_id"),
    /** Ticket 154: il run che risveglia un'attesa. Sempre `NULL` oggi. */
    waitId: text("wait_id"),
    /** Quanti tentativi: un riavvio lo rimette in fila **una** volta, poi fallisce. */
    attempt: integer("attempt").notNull().default(0),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    uniqueIndex("uq_routine_runs_occurrence")
      .on(t.routineId, t.scheduledFor)
      .where(sql`${t.scheduledFor} IS NOT NULL`),
    index("idx_routine_runs_routine").on(t.routineId, t.createdAt),
    index("idx_routine_runs_open").on(t.status),
  ],
);

/**
 * **Attese** (ticket 154): una riga per «sto aspettando un evento».
 *
 * Non è uno stato del turno, ed è la decisione che tiene in piedi il ticket: `chat_turns`
 * resta invariante (un solo `running` per chat, chiuso quando il modello tace) e l'attesa
 * vive **accanto** al turno, in una riga con un id che l'agente mostra all'utente. La chat
 * quindi non è occupata: si può scrivere, e nessun messaggio chiude l'attesa.
 *
 * Tre proprietà che si leggono dallo schema:
 *
 * 1. **Aperta = `closed_at IS NULL`.** `closed_at`/`closed_reason` sono ciò che OpenBot non
 *    ha (lì un'attesa chiusa viene cancellata): qui si può dire «l'ha chiusa l'agente il 3
 *    marzo». `expired` è nel vocabolario ma in v1 non lo scrive nessuno: un'attesa non
 *    scade da sola (nessun `expires_at`), la chiudono solo `close_wait`, il risveglio e la
 *    cancellazione della chat.
 * 2. **`chat_deleted` è il `CASCADE`**, non una scrittura: cancellando la chat la riga
 *    sparisce (con `closed_reason` non valorizzato). Il valore resta nell'enum perché il
 *    vocabolario è quello del ticket, e perché chi legge le righe *chiuse* non deve
 *    dedurre «che fine ha fatto» da un'assenza.
 * 3. **`routine_id` è `ON DELETE SET NULL`**: cancellare la routine *libera* l'attesa, e da
 *    lì la sveglia qualunque run dell'agente (stessa scelta di OpenBot, ed è una scelta).
 *
 * `opened_turn_id` non ha FK: il turno è dentro la stessa chat, quindi il `CASCADE` della
 * chat copre già la riga, e un turno non si cancella da solo (`chat_turns` non ha delete
 * nel codice). Da lì il risveglio rilegge la richiesta originale.
 */
export const agentWaits = sqliteTable(
  "agent_waits",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** L'istanza di cui è l'attesa (ticket 170). */
    instanceId: text("instance_id").references(() => instances.id, {
      onDelete: "cascade",
    }),
    appId: text("app_id").notNull(),
    agentId: text("agent_id").notNull(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    /** Il turno che ha aperto l'attesa: da qui si rilegge la richiesta originale. */
    openedTurnId: text("opened_turn_id").notNull(),
    /** Cosa aspetta l'agente, in chiaro: finisce nel turno che riprende. */
    note: text("note").notNull(),
    /** `NULL` = la sveglia qualunque routine dell'agente (vedi `run` con `waitId`). */
    routineId: text("routine_id").references(() => routines.id, {
      onDelete: "set null",
    }),
    openedAt: integer("opened_at", { mode: "timestamp_ms" }).notNull(),
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    closedReason: text("closed_reason", {
      enum: ["woken", "closed_by_agent", "chat_deleted", "expired"],
    }),
  },
  (t) => [
    /** Le attese aperte di un agente: il tetto di 20 conta su questo indice. */
    index("idx_agent_waits_open").on(t.userId, t.appId, t.agentId, t.closedAt),
    /** Le attese di una chat: la UI le mostra, la cancellazione le porta via. */
    index("idx_agent_waits_chat").on(t.chatId, t.closedAt),
    index("idx_agent_waits_routine").on(t.routineId),
    index("idx_agent_waits_instance").on(t.instanceId, t.closedAt),
  ],
);

/**
 * **Notifiche** (ticket 189): un avviso per persona, con memoria (letto/non letto).
 *
 * Non è una vista derivata come l'inbox (ticket 168): è una riga, scritta da `notify()`
 * quando succede un fatto che riguarda il destinatario e lui **non** è presente su ciò di
 * cui si parla (la presenza è il ticket 190). La riga vive solo il **giorno corrente**:
 * la `GET /api/notifications` pota tutto ciò che non è di oggi.
 *
 * `type` è il tipo di sorgente (`mention` | `artifact` | `hitl` | `member`): è anche la
 * chiave delle preferenze (`notification_preferences`).
 *
 * Il **collegamento** (`link_kind` + gli id del bersaglio) è strutturato, non un URL: le
 * varianti sono le stesse di `NotificationLink` in `@fuegolab/shared/notifications`.
 * Invarianti: `link_app_id` c'è sempre; `link_chat_id` solo per `chat`; `link_artifact_id`
 * solo per `artifact`. Nessuna FK sui bersagli: la notifica resta com'è finché è di oggi
 * anche se la chat o l'artefatto spariscono (il click dirà «non c'è più»).
 *
 * `actor_id` è chi ha causato la notifica: un utente, oppure `NULL` per l'agente.
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    instanceId: text("instance_id")
      .notNull()
      .references(() => instances.id, { onDelete: "cascade" }),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type", {
      enum: ["mention", "artifact", "hitl", "member", "agent"],
    }).notNull(),
    title: text("title").notNull(),
    linkKind: text("link_kind", {
      enum: ["app", "instance", "chat", "artifact"],
    }).notNull(),
    linkAppId: text("link_app_id").notNull(),
    linkChatId: text("link_chat_id"),
    linkArtifactId: text("link_artifact_id"),
    actorId: text("actor_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    /** `NULL` = non letta. */
    readAt: integer("read_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    /** Le notifiche di oggi di una persona, dalla più recente: la query della GET. */
    index("idx_notifications_recipient_created").on(t.recipientId, t.createdAt),
    /** La potatura (`created_at < inizio di oggi`) e le notifiche di un'istanza. */
    index("idx_notifications_created").on(t.createdAt),
    index("idx_notifications_instance").on(t.instanceId),
  ],
);

/**
 * **Preferenze per tipo** (ticket 189): `enabled = false` per un tipo → `notify()` non
 * scrive proprio la riga. L'assenza di riga vale **acceso** (default: tutti e quattro i
 * tipi attivi), così una preferenza nuova non richiede un backfill.
 */
export const notificationPreferences = sqliteTable(
  "notification_preferences",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type", {
      enum: ["mention", "artifact", "hitl", "member", "agent"],
    }).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.userId, t.type] })],
);

/**
 * **Abbonamenti Web Push** (ticket 193): un dispositivo o browser per riga, tanti quanti
 * se ne vogliono per la stessa persona. Li crea il client dalle impostazioni (chiede il
 * permesso, si iscrive con la chiave pubblica VAPID e registra qui l'abbonamento).
 *
 * `endpoint` è **unico**: è l'indirizzo del dispositivo presso il suo push service, e lo
 * assegna il browser. Riabbonarsi aggiorna la riga (anche cambiando utente: il
 * dispositivo passa a chi lo sta usando). `p256dh` e `auth` sono le chiavi del
 * dispositivo: servono a cifrare il payload (RFC 8291), non escono mai dal server.
 * `user_agent` è solo per diagnosi («quale dei miei telefoni è questo»).
 */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    userAgent: text("user_agent"),
  },
  (t) => [
    uniqueIndex("uq_push_subscriptions_endpoint").on(t.endpoint),
    index("idx_push_subscriptions_user").on(t.userId),
  ],
);

/**
 * **App fissate in Home** (D11 / T09): il pin è **per utente**, non per dispositivo — la
 * stessa griglia di app fissate si ritrova su telefono e desktop. `(user_id, app_id)` è
 * unico: mettere due volte la stessa app è la stessa riga (idempotente). L'ordine della
 * griglia è `created_at` crescente, cioè quello in cui l'utente le ha fissate.
 *
 * `app_id` è l'id di un plugin registrato: la validazione sta nella rotta (`GET/PUT/DELETE
 * /api/me/pins`), non in una FK — i plugin non hanno una tabella nel core.
 */
export const appPins = sqliteTable(
  "app_pins",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_app_pins_user_app").on(t.userId, t.appId),
    index("idx_app_pins_user").on(t.userId, t.createdAt),
  ],
);

/**
 * **Luoghi / POI** (ticket 244): il catalogo globale dei posti raccolti dalla pipeline
 * keyless (Nominatim + scraping Google Maps). Dato pubblico, quindi **non** per istanza:
 * una riga per locale, condivisa da tutti i viaggi e i plugin.
 *
 * - `place_id` (`ChIJ…`, Google) e `osm_id` (Nominatim, es. `N240109189`) sono opzionali:
 *   gli indici unici sono **parziali** (`WHERE … IS NOT NULL`), così due righe senza
 *   identificativo non collidono mai (SQLite tratta i `NULL` come distinti negli indici
 *   unici, ma il predicato lo rende esplicito).
 * - `source` dice chi ha scritto il dato buono per ultimo (`nominatim` = coordinate
 *   approssimative, `google_maps` = pin esatto); `approx` è il flag del pin stimato.
 * - `hours_json` (giorni/ore normalizzati) e `photos_json` (solo **URL**, nessun byte su
 *   disco) sono testo JSON: si leggono e scrivono dallo store, mai direttamente.
 */
export const places = sqliteTable(
  "places",
  {
    id: text("id").primaryKey(),
    /** `place_id` Google (`ChIJ…`), opzionale. */
    placeId: text("place_id"),
    /** Identificativo OSM (Nominatim: `N…`/`W…`/`R…`), opzionale. */
    osmId: text("osm_id"),
    name: text("name").notNull(),
    /** Nome nella lingua secondaria (es. traduzione EN), se c'è. */
    nameSecondary: text("name_secondary"),
    /** Indirizzo in lingua locale: è il primario. */
    addressLocal: text("address_local").notNull(),
    /** Indirizzo in lingua secondaria (EN/IT), se c'è. */
    addressEn: text("address_en"),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    /** Orari normalizzati (giorni/ore) in JSON. */
    hoursJson: text("hours_json"),
    rating: real("rating"),
    reviews: integer("reviews"),
    /** Array JSON di **soli URL** delle foto. */
    photosJson: text("photos_json"),
    source: text("source", { enum: ["nominatim", "google_maps"] }).notNull(),
    /** Pin approssimativo (coordinate Nominatim, non un pin esatto). */
    approx: integer("approx", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    uniqueIndex("uq_places_place_id")
      .on(t.placeId)
      .where(sql`${t.placeId} IS NOT NULL`),
    uniqueIndex("uq_places_osm_id")
      .on(t.osmId)
      .where(sql`${t.osmId} IS NOT NULL`),
    index("idx_places_name").on(t.name),
  ],
);
