/**
 * Le **routine** (ticket 153): un'istruzione legata a un agente che deve succedere senza
 * che nessuno apra l'app — il dietista la domenica, il `librarian` che cerca novità, il
 * coach che verifica l'aderenza.
 *
 * Il vocabolario è condiviso (PWA e API): un nome di stato è un contratto.
 */
export const ROUTINE_TRIGGER_KINDS = ["schedule", "webhook"] as const;
export type RoutineTriggerKind = (typeof ROUTINE_TRIGGER_KINDS)[number];

/** Al tetto globale di turni: la routine aspetta in coda (`wait`) o salta il run (`skip`). */
export const ROUTINE_LIMIT_POLICIES = ["wait", "skip"] as const;
export type RoutineLimitPolicy = (typeof ROUTINE_LIMIT_POLICIES)[number];

export const ROUTINE_RUN_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
  "skipped",
] as const;
export type RoutineRunStatus = (typeof ROUTINE_RUN_STATUSES)[number];

export const ROUTINE_RUN_SOURCES = ["schedule", "webhook", "manual"] as const;
export type RoutineRunSource = (typeof ROUTINE_RUN_SOURCES)[number];

export interface RoutineDto {
  id: string;
  appId: string;
  agentId: string;
  /** L'istanza dove gira la routine (i suoi file stanno lì — QA giro 3, D2/D13). */
  instanceId?: string | null;
  name: string;
  instruction: string;
  triggerKind: RoutineTriggerKind;
  /** `m h dom mon dow` — solo per `schedule`. */
  cron: string | null;
  timezone: string;
  /** Prossima occorrenza calcolata (`null` se il cron non capita entro 45 giorni). */
  nextRunAt: string | null;
  lastRunAt: string | null;
  limitPolicy: RoutineLimitPolicy;
  paused: boolean;
  /** `true` = c'è un segreto webhook attivo. Il segreto **non** è più leggibile. */
  hasWebhookSecret: boolean;
  createdAt: string;
  updatedAt: string;
  /** Ultimo run, per la lista: stato e quando. Assente se non è mai partito. */
  lastRun?: RoutineRunDto | null;
}

export interface RoutineRunDto {
  id: string;
  routineId: string;
  status: RoutineRunStatus;
  source: RoutineRunSource;
  payload: string | null;
  scheduledFor: string | null;
  queueItemId: string | null;
  turnId: string | null;
  attempt: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  /** Durata in millisecondi: solo per i run finiti. */
  durationMs: number | null;
}

/** Corpo massimo di un webhook in ingresso: oltre, `413` senza leggere il resto. */
export const MAX_WEBHOOK_BODY_BYTES = 32 * 1024;

/**
 * Oltre questa dimensione il payload **non** finisce nel run: il run parte senza e
 * finisce `failed` con `PAYLOAD_TOO_LARGE`. È la scelta opposta al "file su disco" di
 * OpenBot, che costa una cartella da ripulire e un path da fidarsi.
 */
export const MAX_ROUTINE_PAYLOAD_CHARS = 4 * 1024;
