import type { PendingAction } from "@fuegolab/shared/hitl";
import type { ProviderSession, TurnOutcome } from "@fuegolab/shared/provider";
import type {
  BackendAgentDefinition,
  DeliveredAttachment,
  ToolContext,
} from "../registry/types";
import type { TurnMeasure } from "../observability/turnMetrics";
import type { ResolvedToolPolicy } from "../pi/toolPolicy";
import type { TurnProcessesReport } from "../process/turnProcesses";

/**
 * Il lato **Core** del confine con i provider (ticket `155`).
 *
 * `shared/src/provider.ts` ha il vocabolario (eventi, descriptor, sessione); qui c'è
 * l'apertura della sessione, che riceve tipi del server (l'agente, il turno) e quindi non
 * può stare in `shared`. Nessun import di Pi: chi implementa questo contratto è un
 * adapter, sotto `providers/<id>/`.
 */

/**
 * Budget di un turno: **nessun limite**. Un turno può lavorare quanto serve — anche ore, se il
 * task è complesso: un tetto a 90 s tagliava a metà un lavoro legittimo (visto a schermo: «Il
 * modello ha impiegato troppo tempo a rispondere»). Chi interrompe è l'utente con «Stop»; un
 * processo morto lo chiude il recovery all'avvio (`PROCESS_RESTART`).
 *
 * Il valore resta una costante e resta configurabile (`turnTimeoutMs`), così i test possono
 * dare un budget corto e chi vuole un tetto può ancora metterlo: `Infinity` = nessun timer.
 */
export const DEFAULT_TURN_TIMEOUT_MS = Number.POSITIVE_INFINITY;

/**
 * Tetto ai turni simultanei. Senza pool la RAM è proporzionale ai turni attivi: il tetto
 * è la sola difesa fra "due chat" e l'OOM killer. Quattro turni coprono un uso personale
 * normale; il quinto fallisce con `PROVIDER_BUSY` (decisione del ticket 142).
 *
 * È una politica del **Core**: il descriptor del provider dice se una sessione regge turni
 * concorrenti (`capabilities.concurrentTurns`), non quanti turni regge il processo.
 */
export const DEFAULT_MAX_CONCURRENT_TURNS = 4;

export interface TurnRuntimeRef {
  turnId: string;
  emitHitlProposed: (action: PendingAction) => void;
  /** Messaggio dell'assistente del turno: i file consegnati si legano lì. */
  assistantMessageId?: string;
  emitDelivered?: (attachment: DeliveredAttachment) => void;
  /**
   * Chi ha scritto il messaggio che ha aperto il turno (ticket 174): è l'autore della
   * proposta HITL che nasce nel turno. In un'istanza condivisa può non essere il
   * titolare della chat (`userId` della sessione).
   */
  authorId?: string;
  /** L'istanza **vera** della chat (ticket 174), `null` per le chat storiche senza.
   *  Diversa da `OpenSessionParams.instanceId`, che è la chiave del workspace. */
  chatInstanceId?: string | null;
}

export interface OpenSessionParams {
  userId: string;
  appId: string;
  agent: BackendAgentDefinition & { toolNames?: string[] };
  chatId: string;
  /**
   * L'istanza (o chiave workspace legacy per chat senza `instanceId`) di cui è il
   * workspace condiviso da agenti e membri (ticket 170). Assente = fallback stabile
   * derivato da utente e agente, per i chiamanti storici dei test.
   */
  instanceId?: string;
  turnRuntime?: TurnRuntimeRef;
  /** Il plugin dichiara `ui`: preset del vocabolario che l agente riceve. */
  ui?: { preset: "minimal" | "full" };
}

/**
 * Sessione di **un** turno: `release()` la dispone e libera la chat. Idempotente.
 */
export interface OpenedSession {
  session: ProviderSession;
  turnRef: { current: TurnRuntimeRef };
  release: () => void;
  /**
   * La misura del turno (ticket `156`): chi apre la sessione la crea (l'identità è sua),
   * chi chiude il turno la chiude con `finish()` — una riga `[turn]`, una volta sola.
   */
  measure: TurnMeasure;
}

/** Il budget del turno e la sua scadenza: il resto dell'input è del provider. */
export interface ProviderRunTurnOptions {
  timeoutMs?: number;
  onTimeout?: () => void;
  /**
   * Consegna il testo come messaggio **custom** del provider (in Pi `role:"custom"`,
   * `customType` = questo valore) invece del prompt utente: un risveglio/evento di
   * sistema non è una richiesta della persona e non deve comparire come tale nel JSONL.
   */
  customType?: string;
}

/**
 * L'apertura della sessione isolata di uno **slave in background** (ticket 216). Il Core
 * prepara l'agente derivato dal master (stessi tool tranne i tool slave, `thinkingLevel`
 * uguale all'`effort`) e il contesto dei tool; il provider apre una sessione propria,
 * con `SessionManager` in memoria, che non occupa lo slot di un turno di chat.
 */
export interface SubagentSessionInput {
  userId: string;
  appId: string;
  agent: BackendAgentDefinition & { toolNames?: string[] };
  /** Id del run dello slave: identifica la sessione e la riga `[model]`. */
  runId: string;
  /** `userId`/`appId`/`agentId`/`chatId` del master; `turnId` è il `runId`. */
  toolCtx: ToolContext;
  /** La chiave del workspace dell'istanza (ticket 170): lo slave eredita quello del master. */
  instanceId?: string;
  ui?: { preset: "minimal" | "full" };
}

/** La sessione di uno slave: `release()` la dispone (idempotente). */
export interface OpenedSubagentSession {
  session: ProviderSession;
  release: () => void;
  /** La misura del run: chi chiude lo slave la chiude con `finish()`. */
  measure: TurnMeasure;
}

/** `"no_session"`: la sessione sta ancora aprendo (semantica del ticket 125). */
export type SteerResult = "queued" | "handled" | "no_session";

/**
 * Ciò che il Core chiede a un provider. Una sola interfaccia, **chiusa**: un metodo nuovo
 * è un ticket, non un `optional` (la lezione di `AgentClient`).
 */
export interface ProviderHost {
  openSession(params: OpenSessionParams): Promise<OpenedSession>;
  runTurn(
    session: ProviderSession,
    text: string,
    opts?: ProviderRunTurnOptions,
  ): Promise<TurnOutcome>;
  steer(userId: string, chatId: string, text: string): Promise<SteerResult>;
  abort(chatId: string): Promise<boolean>;
  abort(userId: string, chatId: string): Promise<boolean>;
  dispose(chatId: string): boolean;
  dispose(userId: string, chatId: string): boolean;
  isBusy(userId: string, chatId: string): boolean;
  getActiveTurnId(userId: string, chatId: string): string | null;
  getActiveTurnCount(): number;
  /** Shutdown: chiude tutte le sessioni attive (e i loro JSONL). Idempotente. */
  disposeAll(): void;
  /**
   * Apre la sessione isolata di uno slave in background (ticket 216). Opzionale: un
   * provider che non sa eseguire slave lo omette, e lo spawn risponde con un errore chiaro.
   */
  openSubagentSession?(
    input: SubagentSessionInput,
  ): Promise<OpenedSubagentSession>;
  /**
   * Shutdown (ticket `156`): aspetta che i gruppi di processi dei turni chiusi siano
   * **davvero** spariti, entro il budget dato. Il `disposeAll()` chiude le sessioni in modo
   * sincrono e consegna il `SIGTERM`; senza questa attesa il `SIGKILL` dopo la grazia non
   * arriverebbe mai (il processo host esce prima) e i figli resterebbero orfani.
   */
  closeTurnProcesses(timeoutMs?: number): Promise<TurnProcessesReport>;
  /**
   * La policy dei tool di un agente **senza** aprire un turno (diagnostica del ticket 130).
   * La regola è del Core (`toolPolicy.ts`), il calcolo della superficie effettiva è di chi
   * conosce i tool del provider: per questo è un metodo dell'host.
   */
  inspectAgentPolicy(
    agent: BackendAgentDefinition & { toolNames?: string[] },
    options?: { ui?: boolean },
  ): ResolvedToolPolicy;
  readonly maxConcurrentTurns: number;
}

/** Una chat sola per volta: il turno è già in corso (ticket 123). */
export class ChatBusyError extends Error {
  readonly code = "CHAT_BUSY" as const;
  readonly userId: string;
  readonly chatId: string;

  constructor(userId: string, chatId: string) {
    super(`CHAT_BUSY: chat "${chatId}" per utente "${userId}" è già occupata`);
    this.name = "ChatBusyError";
    this.userId = userId;
    this.chatId = chatId;
  }
}

/**
 * Saturazione: troppi turni simultanei. Non è un 503 HTTP: il turno nasce `failed` con
 * `error_code = PROVIDER_BUSY` e il messaggio compare in chat (ticket 142).
 */
export class ProviderBusyError extends Error {
  readonly code = "PROVIDER_BUSY" as const;
  readonly activeTurns: number;
  readonly maxConcurrentTurns: number;

  constructor(activeTurns: number, maxConcurrentTurns: number) {
    super(
      `Server occupato: ${activeTurns} turni in corso (massimo ${maxConcurrentTurns}). Riprova tra qualche secondo.`,
    );
    this.name = "ProviderBusyError";
    this.activeTurns = activeTurns;
    this.maxConcurrentTurns = maxConcurrentTurns;
  }
}
