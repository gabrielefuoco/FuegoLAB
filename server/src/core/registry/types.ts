import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { Hono } from "hono";
import type { HitlHandler } from "../hitl/handlerTypes";
import type { AgentEventResult } from "../events/agentEvent";
import type { AgentToolPolicySpec } from "../pi/toolPolicy";

// Any generics allow both defineTool(...) and plain typed ToolDefinition objects.
export type CustomToolDefinition = ToolDefinition<any, any, any>;

/** Forma minima di un file consegnato, per l'annuncio live nello stream. */
export interface DeliveredAttachment {
  id: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
}

export interface ToolContext {
  userId: string;
  /**
   * L'istanza i cui dati e workspace appartengono al turno (ticket 171): i tool dei
   * plugin filtrano ogni query su questo id. Assente solo in contesti diagnostici o
   * legacy senza istanza (`legacy-<userId>-<agentId>`).
   */
  readonly instanceId?: string;
  /**
   * L'istanza **vera** della chat (ticket 174), `null` per le chat storiche senza:
   * `instanceId` qui sopra è la chiave del workspace e per le chat legacy è `legacy-…`.
   * La usano le proposte HITL per nascere già dell'istanza.
   */
  readonly chatInstanceId?: string | null;
  /** Chi ha scritto il messaggio che ha aperto il turno (ticket 174). */
  readonly authorId?: string;
  appId: string;
  agentId: string;
  chatId: string;
  readonly turnId: string;
  /**
   * Id del messaggio dell'assistente in corso: serve a legarci i file consegnati.
   * Opzionale perché un tool può essere invocato anche fuori da un turno (test, script).
   */
  readonly assistantMessageId?: string | undefined;
  emitHitlProposed: (action: PendingAction) => void;
  /** Annuncia subito un file consegnato: la UI lo mostra senza ricaricare. */
  emitDelivered?: (attachment: {
    id: string;
    filename: string;
    mime: string;
    size: number;
    url: string;
  }) => void;
}

export type { HitlHandler } from "../hitl/handlerTypes";

/**
 * Cosa può fare un agente sul suo workspace. Tutto spento di default: un agente che non
 * dichiara nulla si comporta come prima (solo i tool del plugin).
 */
export interface AgentToolbox {
  /** Legge e scrive i suoi file (note, script, output). */
  workspace?: boolean;
  /** Esegue comandi nel container officina. */
  sandbox?: boolean;
  /**
   * `locked`: `skills/` diventa in sola lettura, così il modello non può riscrivere le
   * proprie istruzioni leggendo contenuti ostili.
   */
  skills?: "readwrite" | "readonly" | "off";
}

export interface BackendAgentDefinition {
  id: string;
  name: string;
  systemPrompt: string;
  /**
   * Modello dichiarato dall'agente (`deepseek-v4.1-flash` oppure `provider/modello`).
   * Assente = `LLM_MODEL` globale. In v1 è il default del plugin: nessun override utente.
   */
  model?: string;
  /** @deprecated Alias storico di `model`; preferisci `model`. */
  modelOverride?: string;
  thinkingLevel?: "off" | "low" | "medium" | "high";
  toolLabels?: Record<string, string>;
  createTools: (ctx: ToolContext) => CustomToolDefinition[];
  toolbox?: AgentToolbox;
  /**
   * Skill **spedite dal plugin** e seminate in `<workspace>/skills/<dirName>/...` prima del
   * turno (ticket 185): `dirName -> { path relativo: contenuto }`. Il modello ne vede solo
   * nome e descrizione nel prompt; corpo e `references/` si leggono col tool `read`.
   */
  skillSeeds?: Record<string, Record<string, string>>;
  /**
   * Confini di scrittura dichiarati (ticket 130). Assente = default fail-closed:
   * `notes/`, `scripts/`, `out/` scrivibili, `inbox/` in sola lettura, 5 MB per `write`.
   */
  policy?: AgentToolPolicySpec;
}

/**
 * Un **segreto dichiarato** da un plugin (ticket 208): la chiave con cui il plugin lo chiede
 * al Core (`getSecret(instanceId, key)`) e l'etichetta leggibile che il pannello mostra al
 * titolare (es. `session` → «Sessione YouTube Music»). Il valore non vive qui: quello lo
 * scrive il titolare e lo custodisce il Core, cifrato (`core/secrets`).
 */
export interface PluginSecretDeclaration {
  /** Chiave del segreto: slug minuscolo (`a-z`, `0-9`, `_`, `-`), max 32 caratteri. */
  key: string;
  /** Etichetta leggibile per il titolare (non vuota). */
  label: string;
}

/**
 * La **routine di default** di un'app (ticket 186): il plugin la dichiara, il Core la crea
 * alla nascita di ogni istanza (id deterministico, idempotente, nessun duplicato). Da lì in
 * poi è una routine come le altre: orario e istruzione si cambiano dalla UI delle routine.
 */
export interface PluginDefaultRoutine {
  /** L'agente a cui la routine parla (deve essere uno degli agenti del plugin). */
  agentId: string;
  name: string;
  instruction: string;
  /** Sempre `schedule`: la routine di default è un appuntamento a orario. */
  triggerKind: "schedule";
  /** Espressione cron a 5 campi (`0 6 * * *` = ogni giorno alle 06:00). */
  cron: string;
  /** Fuso orario IANA (`Europe/Rome`): un cron senza fuso sbaglia di un'ora due volte l'anno. */
  timezone: string;
  /**
   * Il **passo deterministico prima del messaggio** (ticket 186), es. il job di fetch del
   * Briefing: lo scheduler lo esegue prima di accodare il turno dell'agente, per ogni run
   * di una routine di quell'agente. Non è un tool: il modello non decide se scaricare. Se
   * lancia, il turno parte lo stesso.
   */
  beforeRun?: (params: {
    instanceId: string;
    userId: string;
    now: Date;
  }) => Promise<void> | void;
}

/**
 * Il **battito** di un'app (mappa 12, ticket 229): il Core chiama `run` ogni `intervalMs`
 * dal suo timer unico (un solo scheduler nel processo, niente thread nel plugin). Serve a
 * ciò che dipende dal tempo e non da una richiesta — es. la sessione di allenamento
 * dimenticata che dopo 4 ore si chiude da sola.
 */
export interface BackendAppTick {
  /** Ogni quanto, in millisecondi (minimo 1 000). */
  intervalMs: number;
  /**
   * Un giro: gli errori li assorbe e logga il Core, il tick successivo riprova. Riceve
   * `raiseAgentEvent` (ticket 229/235): sveglia un agente dell'app con un fatto del
   * sistema, senza una bolla nel thread.
   */
  run: (params: {
    now: Date;
    raiseAgentEvent: (input: AgentEventRequest) => AgentEventResult;
  }) => Promise<void> | void;
}

/** L'evento che un plugin può alzare dal suo battito (appId è implicito). */
export interface AgentEventRequest {
  agentId: string;
  instanceId: string;
  text: string;
  eventKey: string;
}

export interface BackendAppDefinition {
  id: string;
  agents: Record<string, BackendAgentDefinition>;
  hitlHandlers: Record<string, HitlHandler>;
  mountRoutes: (api: Hono<any>) => void;
  /** Segreti dichiarati dal plugin (ticket 208). Assente = nessuno. */
  secrets?: readonly PluginSecretDeclaration[];
  /** La routine che il Core crea alla nascita di ogni istanza dell'app (ticket 186). */
  defaultRoutine?: PluginDefaultRoutine;
  /** Il battito periodico dell'app (ticket 229). Assente = nessun battito. */
  tick?: BackendAppTick;
}
