import { CORE_SLAVE_TOOLS } from "../pi/toolPolicy";

/**
 * Il protocollo degli **slave in background** (ticket 216): nomi, limiti e convenzioni.
 *
 * Gli slave sono un **servizio del Core**, generico e riusabile: qui non c'è nulla di un
 * plugin, né di Viaggi né di geo. Il plugin dichiara solo *chi* può delegare
 * (`policy.slaveTools`), come per ogni altro tool.
 *
 * Il protocollo è quello di `slaves` (Herdr) portato dentro FuegoLAB:
 *
 * 1. il Core scrive il **brief** in un file nel workspace (`slaves/<runId>.brief.md`) e
 *    avvia lo slave in background: una sessione Pi isolata (`agent: "pi"`) oppure il CLI
 *    Antigravity one-shot (`agent: "agy"`, `agy --effort <e> -p …`);
 * 2. lo slave lavora, scrive il **report** (`slaves/<runId>.md`, il canale del risultato) e
 *    chiude: con `slave_done(outcome, body)` (pi) oppure terminando col report scritto (agy);
 * 3. `done` (o `ask`) accoda un messaggio nella chat del master e lo **risveglia** via
 *    coda/waits — mai polling;
 * 4. il formato del report (es. YAML nel blocco finale) è **convenzione del brief**: il Core
 *    non interpreta il contenuto.
 */

/** I tool del master: i nomi vengono dalla policy (`CORE_SLAVE_TOOLS`), una sola verità. */
export const [
  SLAVE_SPAWN_TOOL,
  SLAVE_CHECK_TOOL,
  SLAVE_WAIT_TOOL,
  SLAVE_SHOW_TOOL,
  SLAVE_ANSWER_TOOL,
  SLAVE_RELEASE_TOOL,
] = CORE_SLAVE_TOOLS;

export const SLAVE_MASTER_TOOL_NAMES = CORE_SLAVE_TOOLS;

/** I tool del worker (slave): il protocollo di `slaves`. */
export const SLAVE_DONE_TOOL = "slave_done";
export const SLAVE_PROGRESS_TOOL = "slave_progress";
export const SLAVE_NOTE_TOOL = "slave_note";
export const SLAVE_ASK_TOOL = "slave_ask";

export const SLAVE_WORKER_TOOL_NAMES = [
  SLAVE_DONE_TOOL,
  SLAVE_PROGRESS_TOOL,
  SLAVE_NOTE_TOOL,
  SLAVE_ASK_TOOL,
] as const;

export function isSlaveMasterTool(name: string): boolean {
  return (SLAVE_MASTER_TOOL_NAMES as readonly string[]).includes(name);
}

export function isSlaveWorkerTool(name: string): boolean {
  return (SLAVE_WORKER_TOOL_NAMES as readonly string[]).includes(name);
}

/** Quanti slave possono lavorare insieme per lo stesso master (default). */
export const DEFAULT_MAX_SLAVES = 4;

/** Tetto del report: oltre, il file viene troncato con una nota esplicita. */
export const DEFAULT_MAX_REPORT_BYTES = 50 * 1024;

/**
 * L'`effort` dello slave: per queste task basta `low`, il master lo alza solo se serve.
 * Per lo slave **pi** è il `thinkingLevel` della sessione; per lo slave **agy** è il
 * `--effort` del CLI Antigravity (che ha anche `none`, `xhigh`, `max`).
 */
export const DEFAULT_SLAVE_EFFORT = "low" as const;

export type PiSlaveEffort = "off" | "low" | "medium" | "high";
export const SLAVE_EFFORTS: readonly PiSlaveEffort[] = ["off", "low", "medium", "high"];

export type AgySlaveEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";
export const AGY_EFFORTS: readonly AgySlaveEffort[] = [
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export type SlaveEffort = PiSlaveEffort | AgySlaveEffort;

/** Gli agenti che si possono spawnare: la sessione pi isolata, o il CLI agy one-shot. */
export type SlaveAgentKind = "pi" | "agy";
export const SLAVE_AGENT_KINDS: readonly SlaveAgentKind[] = ["pi", "agy"];

export type SlaveOutcome = "succeeded" | "failed";

/** Nome dello slave: un segmento sicuro, breve, unico per il master. */
export const MAX_SLAVE_NAME_CHARS = 40;
export const SLAVE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** La sintesi (`body`) che finisce nel messaggio di risveglio: una riga, non il report. */
export const MAX_SLAVE_SUMMARY_CHARS = 400;

export const SLAVE_MASTER_TOOL_LABELS: Record<string, string> = {
  [SLAVE_SPAWN_TOOL]: "Lancio uno slave in background...",
  [SLAVE_CHECK_TOOL]: "Controllo la mailbox degli slave...",
  [SLAVE_WAIT_TOOL]: "Aspetto notizie dagli slave...",
  [SLAVE_SHOW_TOOL]: "Leggo il report dello slave...",
  [SLAVE_ANSWER_TOOL]: "Rispondo allo slave...",
  [SLAVE_RELEASE_TOOL]: "Rilascio lo slave...",
};

export const SLAVE_WORKER_TOOL_LABELS: Record<string, string> = {
  [SLAVE_DONE_TOOL]: "Chiudo lo slave con l'esito...",
  [SLAVE_PROGRESS_TOOL]: "Segno un progresso...",
  [SLAVE_NOTE_TOOL]: "Mando una nota al master...",
  [SLAVE_ASK_TOOL]: "Chiedo al master...",
};
