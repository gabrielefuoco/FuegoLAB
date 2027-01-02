import fs from "node:fs";
import path from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  type AgentSessionEventListener,
  type ContextUsage,
  type PromptOptions,
} from "@earendil-works/pi-coding-agent";
import type { PendingAction } from "@fuegolab/shared/hitl";
import { TurnMeasure } from "../../observability/turnMetrics";
import type {
  ProviderDescriptor,
  ProviderEvent,
  ProviderSession,
  RunTurnInput,
  SteerDisposition,
  TurnOutcome,
} from "@fuegolab/shared/provider";
import { READ_TOOL, createSandboxReadTool } from "../../attachments/readTool";
import {
  NOTIFY_USER_TOOL,
  createNotifyUserTool,
} from "../../notifications/notifyTool";
import type { ChatDb } from "../../chat/messagesRepo";
import {
  ENRICH_PLACES_TOOL,
  GEOCODE_PLACE_TOOL,
  GOOGLE_MAPS_PLACE_TOOL,
  createPlacesTools,
} from "../../places";
import {
  HITL_STATUS_TOOL,
  HITL_WAIT_TOOL,
  PROPOSE_FORM_TOOL,
  createHitlTools,
} from "../../hitl/tools";
import type { SandboxConfig } from "../../sandbox/exec";
import { ensureWorkspace, workspaceKeyForChat } from "../../workspace/paths";
import { loadAgentSkills, seedSkillFiles, skillsDirsFor } from "../../workspace/skills";
import { seedOpenUiSkill } from "../../workspace/openuiSkill";
import { WIDGET_PREAMBLE } from "@fuegolab/shared/openui";
import {
  createWorkspaceAppendFileTool,
  createWorkspaceBashTool,
  createWorkspaceDeleteFileTool,
  createWorkspaceMoveFileTool,
  createWorkspaceWriteTool,
  APPEND_FILE_TOOL,
  BASH_TOOL,
  DELETE_FILE_TOOL,
  MOVE_FILE_TOOL,
  createSaveArtifactTool,
  SAVE_ARTIFACT_TOOL,
} from "../../workspace/tools";
import { createDeliverFileTool, DELIVER_FILE_TOOL } from "../../workspace/deliverTool";
import {
  resolveAgentToolPolicy,
  type ResolvedToolPolicy,
} from "../../pi/toolPolicy";
import {
  parseWebAccessEnv,
  prepareWebAccess,
  resolvePiWebAccessExtensionPath,
  type WebAccessOptions,
  type WebAccessRuntime,
} from "../../pi/webAccess";
import {
  ChatBusyError,
  DEFAULT_MAX_CONCURRENT_TURNS,
  DEFAULT_TURN_TIMEOUT_MS,
  ProviderBusyError,
  type OpenedSession,
  type OpenedSubagentSession,
  type OpenSessionParams,
  type ProviderHost,
  type ProviderRunTurnOptions,
  type SteerResult,
  type SubagentSessionInput,
  type TurnRuntimeRef,
} from "../types";
import { toMeasureSignal, toProviderEvents } from "./translate";
import { composeAgentSystemPrompt } from "./today";
import { containerWorkspacePath } from "../../workspace/paths";
import { setDefaultProviderHost } from "../defaultHost";
import { GROUP_KILL_GRACE_MS } from "@fuegolab/shared/process";
import {
  EMPTY_TURN_PROCESSES_REPORT,
  TurnProcesses,
  type TurnProcessesReport,
} from "../../process/turnProcesses";

type ResolvedModel = NonNullable<ReturnType<ModelRuntime["getModel"]>>;
import type {
  BackendAgentDefinition,
  CustomToolDefinition,
  DeliveredAttachment,
  ToolContext,
} from "../../registry/types";
import {
  agentDirFor,
  getDataDir,
  safeResolveUnder,
  sandboxDirFor,
  sessionsDirFor,
} from "../../pi/paths";

/**
 * Il descriptor di Pi: le differenze sono **dati**, non `if` nel Core (ticket 155).
 *
 * - `compaction: "native"` — Pi compatta da sé alla soglia e recupera dall'overflow
 *   (ticket 147): il Core non ha un ramo «se non è nativa».
 * - `steer: "native"` — `session.steer()` entra nel turno vivo.
 * - `concurrentTurns: false` — una sessione Pi regge **un** turno: il secondo entra come
 *   steer, non come prompt parallelo.
 * - `sandboxedCommands: true` — i comandi girano nell'officina; il *come* lo applica
 *   questo adapter, la *policy* è del Core (`toolPolicy`).
 */
export const PI_DESCRIPTOR: ProviderDescriptor = {
  id: "pi",
  capabilities: {
    compaction: "native",
    steer: "native",
    concurrentTurns: false,
    sandboxedCommands: true,
  },
  events: [
    "thinking_start",
    "thinking_delta",
    "thinking_end",
    "text_delta",
    "tool_start",
    "tool_end",
    "compaction_start",
    "compaction_end",
    "turn_settled",
  ],
};

/** Il sottoinsieme di `CompactionResult` che il server usa per gli eventi SSE. */
export interface CompactionResultLike {
  tokensBefore: number;
  estimatedTokensAfter?: number;
  summary: string;
}

export type AgentSessionCustomMessage = {
  customType: string;
  content: string;
  display: boolean;
  details?: unknown;
};

export interface AgentSessionLike {
  prompt(text: string, options?: PromptOptions): Promise<void>;
  /**
   * Messaggio custom del SDK (Pi): `role:"custom"` nel JSONL, non un input umano.
   * Opzionale perché i fake storici possono implementare solo `prompt()`; in quel caso
   * `runTurn` ricade sul prompt (che resta hidden lato Fuegolab).
   */
  sendCustomMessage?(
    message: AgentSessionCustomMessage,
    options?: {
      triggerTurn?: boolean;
      deliverAs?: "steer" | "followUp" | "nextTurn";
    },
  ): Promise<void>;
  steer(text: string): Promise<"queued" | "handled">;
  subscribe(listener: AgentSessionEventListener): () => void;
  abort(): Promise<void>;
  dispose(): void;
  getActiveToolNames(): string[];
  getContextUsage(): ContextUsage | undefined;
  getLastAssistantText(): string | undefined;
  /** Modello effettivo della sessione (getter del SDK reale); assente nei fake. */
  readonly model?: { readonly id: string; readonly provider: string } | undefined;
  /** `/compact [istruzioni]`: riassume il contesto e scrive un `CompactionEntry`. */
  compact(customInstructions?: string): Promise<CompactionResultLike>;
  /** Auto-compaction su soglia/overflow (ticket 147): nativa di Pi, non nostra. */
  setAutoCompactionEnabled(enabled: boolean): void;
  readonly autoCompactionEnabled: boolean;
}

export interface RunTurnOptions {
  timeoutMs?: number;
  promptOptions?: PromptOptions;
  signal?: AbortSignal;
  onTimeout?: () => void;
  /** Se presente, il testo parte come messaggio custom dell'host (`role:"custom"`). */
  customType?: string;
}

export interface RunTurnResult {
  timedOut: boolean;
  aborted: boolean;
  partialText: string | undefined;
}

export interface SessionFactoryInput {
  userId: string;
  appId: string;
  agent: BackendAgentDefinition & { toolNames?: string[] };
  chatId: string;
  toolCtx: ToolContext;
  allowedToolNames: string[];
  customTools: CustomToolDefinition[];
  sessionsDir: string;
  sandboxDir: string;
  /** Presente solo per gli agenti con toolbox.workspace: skill e file vivono lì. */
  workspaceDir?: string;
  agentDir: string;
  /** Superficie OpenUI dichiarata dal plugin (capability `ui`): preset del vocabolario. */
  ui?: { preset: "minimal" | "full" };
  /**
   * Presente solo per la sessione di uno **slave** (ticket 216): `SessionManager` in memoria,
   * niente JSONL su disco. `chatId` in questo caso è `slave-<runId>`.
   */
  subagent?: { runId: string };
}

export type SessionFactory = (
  input: SessionFactoryInput,
) => Promise<AgentSessionLike>;

export interface PiSessionHostOptions {
  db?: ChatDb;
  dataDir?: string;
  agentDir?: string;
  sandboxDir?: string;
  llmProvider?: string;
  llmModel?: string;
  opencodeApiKey?: string;
  turnTimeoutMs?: number;
  /**
   * Turni contemporanei ammessi in tutto il processo (default 4). Oltre il tetto
   * `openSession` lancia `ProviderBusyError`.
   */
  maxConcurrentTurns?: number;
  sessionFactory?: SessionFactory;
  /** Configurazione del container officina; assente = nessun `bash` agli agenti. */
  sandboxConfig?: SandboxConfig | null;
  /**
   * Accesso al web (ticket 212). Default: letto da `.env` (`SEARXNG_BASE_URL`,
   * `BRAVE_API_KEYS`, `TAVILY_API_KEYS`, `WEB_ACCESS_SSRF_ALLOW_RANGES`).
   */
  webAccess?: WebAccessOptions;
}

export class SessionStorageError extends Error {
  readonly code = "SESSION_STORAGE_ERROR" as const;
  readonly filePath: string;

  constructor(filePath: string, cause?: unknown) {
    const detail =
      cause instanceof Error
        ? cause.message
        : cause !== undefined
          ? String(cause)
          : "impossibile aprire o validare il file";
    super(`Errore file sessione JSONL (${filePath}): ${detail}`, { cause });
    this.name = "SessionStorageError";
    this.filePath = filePath;
  }
}

export class ModelResolutionError extends Error {
  readonly code = "MODEL_UNRESOLVABLE" as const;
  readonly provider: string;
  readonly modelId: string;

  constructor(provider: string, modelId: string) {
    super(`Modello ${provider}/${modelId} non risolvibile`);
    this.name = "ModelResolutionError";
    this.provider = provider;
    this.modelId = modelId;
  }
}

export class ActiveToolsMismatchError extends Error {
  readonly code = "ACTIVE_TOOLS_MISMATCH" as const;

  constructor(agentId: string, expected: string[], actual: string[]) {
    super(
      `Tool attivi non corrispondenti per agente "${agentId}": attesi [${expected.join(", ")}], ottenuti [${actual.join(", ")}]`,
    );
    this.name = "ActiveToolsMismatchError";
  }
}

/**
 * Voce del registro dei turni. `session` è `null` solo durante l'apertura: la voce esiste
 * già come prenotazione, così due turni concorrenti sulla stessa chat non collidono.
 */
interface ActiveTurn {
  key: string;
  userId: string;
  chatId: string;
  session: PiProviderSession | null;
  turnRef: { current: TurnRuntimeRef };
  /**
   * Stop già richiesto (ticket 125): rende `abort()` idempotente. Un secondo Stop
   * sullo stesso turno risponde `false` invece di riabortire una sessione che sta già
   * chiudendo, e il chiamante (`POST /abort`) può dire «non c'era niente da fermare».
   */
  abortRequested: boolean;
}

const NOOP_EMIT = (_action: PendingAction) => {};

function emptyTurnRuntime(): TurnRuntimeRef {
  return {
    turnId: "",
    emitHitlProposed: NOOP_EMIT,
  };
}

function makeTurnKey(userId: string, chatId: string): string {
  return `${userId}:${chatId}`;
}

/**
 * I tool del core che il turno costruirà. Serve **prima** di costruirli: la policy si
 * risolve qui, così la diagnostica e la guardia raccontano la stessa superficie.
 */
export function planCoreToolNames(params: {
  workspaceEnabled: boolean;
  sandboxBashEnabled: boolean;
}): string[] {
  const names = [
    READ_TOOL,
    HITL_STATUS_TOOL,
    HITL_WAIT_TOOL,
    PROPOSE_FORM_TOOL,
    NOTIFY_USER_TOOL,
    // Pipeline posti senza chiave (ticket 247, 248): Nominatim in blocco + upsert,
    // indirizzo singolo, scraping Google Maps validato. Sempre disponibili: nessuna
    // chiave e nessun workspace richiesto.
    ENRICH_PLACES_TOOL,
    GEOCODE_PLACE_TOOL,
    GOOGLE_MAPS_PLACE_TOOL,
  ];
  if (params.workspaceEnabled) {
    // `save_artifact` (ticket 182) sta con il workspace: registra un documento del
    // workspace nelle viste. Senza workspace non c'è documento da registrare.
    names.push(
      "write",
      APPEND_FILE_TOOL,
      MOVE_FILE_TOOL,
      DELETE_FILE_TOOL,
      DELIVER_FILE_TOOL,
      SAVE_ARTIFACT_TOOL,
    );
    if (params.sandboxBashEnabled) names.push(BASH_TOOL);
  }
  return names;
}

/**
 * Un `ToolContext` finto per la sola diagnostica: `createTools` lo incapsula e lo usa
 * quando il tool viene invocato, quindi qui non tocca né DB né disco.
 */
function diagnosticToolContext(
  agent: BackendAgentDefinition & { toolNames?: string[] },
): ToolContext {
  return Object.freeze({
    userId: "",
    instanceId: "",
    appId: "",
    agentId: agent.id,
    chatId: "",
    turnId: "",
    assistantMessageId: undefined,
    emitHitlProposed: () => {},
  });
}

/** I tool del plugin di un agente, per la diagnostica. Mai un errore: solo un elenco. */
function pluginToolNamesFor(
  agent: BackendAgentDefinition & { toolNames?: string[] },
): string[] {
  try {
    return agent.createTools(diagnosticToolContext(agent)).map((tool) => tool.name);
  } catch {
    return [...(agent.toolNames ?? [])];
  }
}

/** `dispose()` non deve far fallire il `finally` di un turno già chiuso. */function disposeQuietly(session: { dispose(): void } | null): void {
  if (!session) return;
  try {
    session.dispose();
  } catch {
    // sessione già disposta: niente da fare
  }
}

function sameToolSet(actual: string[], expected: string[]): boolean {
  if (actual.length !== expected.length) return false;
  const actualSet = new Set(actual);
  if (actualSet.size !== expected.length) return false;
  return expected.every((name) => actualSet.has(name));
}

function ensureDir(dirPath: string): void {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch (error) {
    throw new SessionStorageError(dirPath, error);
  }
}

function findLatestValidatableJsonl(sessionsDir: string): string | null {
  let names: string[];
  try {
    names = fs.readdirSync(sessionsDir);
  } catch (error) {
    throw new SessionStorageError(sessionsDir, error);
  }

  const candidates = names
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => {
      const fullPath = safeResolveUnder(sessionsDir, name);
      try {
        const stat = fs.statSync(fullPath);
        return { fullPath, mtimeMs: stat.mtimeMs };
      } catch (error) {
        throw new SessionStorageError(fullPath, error);
      }
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  return candidates[0]?.fullPath ?? null;
}

/** Byte letti in testa e in coda al JSONL: quanto basta per header + ultime righe. */
export const JSONL_HEAD_BYTES = 64 * 1024;
export const JSONL_TAIL_BYTES = 64 * 1024;
/** Tetto di sicurezza se il file non ha un `\n` nei primi 64 KB (header patologico). */
const JSONL_MAX_HEADER_BYTES = 1024 * 1024;

function readAt(fd: number, length: number, position: number): Buffer {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = fs.readSync(fd, buffer, read, length - read, position + read);
    if (n <= 0) break;
    read += n;
  }
  return read === length ? buffer : buffer.subarray(0, read);
}

/**
 * Testa del file fino alla prima riga completa (di norma un solo read da 64 KB).
 * Senza `\n` nei primi 64 KB continua a leggere, con un tetto: un header non può
 * essere enorme, e non si ricade mai sul `readFileSync` dell'intero file.
 */
function readJsonlHead(fd: number, size: number): string {
  const chunks: Buffer[] = [];
  let readTotal = 0;
  while (readTotal < size && readTotal < JSONL_MAX_HEADER_BYTES) {
    const length = Math.min(JSONL_HEAD_BYTES, size - readTotal);
    const chunk = readAt(fd, length, readTotal);
    chunks.push(chunk);
    readTotal += chunk.length;
    if (chunk.length === 0 || chunk.includes(0x0a)) break;
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseJsonlLine(
  filePath: string,
  line: string,
  where: string,
): unknown {
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new SessionStorageError(
      filePath,
      `JSON corrotto ${where}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Valida un JSONL di sessione leggendo **solo testa e coda** (64 KB ciascuna): header
 * integro e ultime due righe parseabili. Un file da 50 MB costa due read, non 50 MB di
 * heap e un `JSON.parse` per riga a ogni apertura del turno.
 */
export function validateJsonlFile(filePath: string): void {
  let fd: number;
  try {
    fd = fs.openSync(filePath, "r");
  } catch (error) {
    throw new SessionStorageError(filePath, error);
  }

  try {
    const size = fs.fstatSync(fd).size;
    if (size === 0) {
      throw new SessionStorageError(filePath, "file JSONL vuoto");
    }

    const headText = readJsonlHead(fd, size);
    const firstLine = headText.split(/\r?\n/).find((line) => line.trim().length > 0);
    if (!firstLine) {
      throw new SessionStorageError(filePath, "file JSONL vuoto");
    }
    if (!headText.includes("\n") && Buffer.byteLength(headText, "utf8") < size) {
      throw new SessionStorageError(filePath, "header sessione troppo lungo");
    }

    const header = parseJsonlLine(filePath, firstLine, "nell'header") as {
      type?: unknown;
      id?: unknown;
    } | null;
    if (!header || header.type !== "session" || typeof header.id !== "string") {
      throw new SessionStorageError(
        filePath,
        "header sessione mancante o non valido",
      );
    }

    const tailStart = Math.max(0, size - JSONL_TAIL_BYTES);
    const tailText = readAt(fd, size - tailStart, tailStart).toString("utf8");
    const tailLines = tailText.split(/\r?\n/).filter((line) => line.trim().length > 0);
    // Se la coda parte a metà riga (nessun `\n` nel byte precedente) la prima è tronca:
    // non è JSON valido per colpa del taglio, non del file.
    if (tailStart > 0 && tailLines.length > 0) {
      const previousByte = readAt(fd, 1, tailStart - 1);
      if (previousByte.length === 1 && previousByte[0] !== 0x0a) {
        tailLines.shift();
      }
    }
    for (const line of tailLines.slice(-2)) {
      parseJsonlLine(filePath, line, "in coda al file (ultime righe)");
    }
  } finally {
    fs.closeSync(fd);
  }
}

export function openOrCreateSessionManager(
  sandboxDir: string,
  sessionsDir: string,
): SessionManager {
  ensureDir(sandboxDir);
  ensureDir(sessionsDir);

  const existingFile = findLatestValidatableJsonl(sessionsDir);
  if (existingFile) {
    validateJsonlFile(existingFile);
    try {
      return SessionManager.open(existingFile, sessionsDir, sandboxDir);
    } catch (error) {
      throw new SessionStorageError(existingFile, error);
    }
  }

  try {
    return SessionManager.create(sandboxDir, sessionsDir);
  } catch (error) {
    throw new SessionStorageError(sessionsDir, error);
  }
}

export interface AgentModelChoice {
  provider: string;
  modelId: string;
  /** `agent` = dichiarato dalla definizione, `global` = fallback `LLM_PROVIDER`/`LLM_MODEL`. */
  source: "agent" | "global";
}

/**
 * Risolve il modello dell'agente: `model` dichiarato → `LLM_MODEL` globale.
 * La forma `provider/modello` cambia anche il provider; altrimenti resta quello globale.
 */
export function resolveAgentModelChoice(
  declaredModel: string | undefined,
  defaultProvider: string,
  defaultModel: string,
): AgentModelChoice {
  const trimmed = declaredModel?.trim();
  if (!trimmed) {
    return { provider: defaultProvider, modelId: defaultModel, source: "global" };
  }
  const slashIdx = trimmed.indexOf("/");
  if (slashIdx > 0 && slashIdx < trimmed.length - 1) {
    return {
      provider: trimmed.slice(0, slashIdx),
      modelId: trimmed.slice(slashIdx + 1),
      source: "agent",
    };
  }
  return { provider: defaultProvider, modelId: trimmed, source: "agent" };
}

/**
 * Execute a single prompt turn with a bounded timeout (default 90s).
 *
 * Il timeout **si sospende** durante una compaction (ticket 147): compattare è una
 * chiamata LLM a sé, con un suo prompt lungo, e non deve consumare il budget del turno.
 * Alla ricezione di `compaction_start` il timer viene disarmato; a `compaction_end` viene
 * riarmato **pieno** (non con il residuo): se la compaction ha mangiato 3 minuti, il turno
 * che riprende deve avere di nuovo i suoi 90 s, non i 3 s che restavano.
 *
 * Note: `session.abort()` in Pi SDK v1.8.0 does NOT reject `prompt()`; it resolves
 * normally after emitting `agent_settled { aborted: true }` and keeps partial output
 * readable via `getLastAssistantText()`.
 */
export async function runTurn(
  session: AgentSessionLike,
  text: string,
  opts: RunTurnOptions = {},
): Promise<RunTurnResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
  let timedOut = false;
  let settledAborted = false;
  let compacting = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const disarm = (): void => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };

  const arm = (): void => {
    disarm();
    // Nessun budget (`Infinity`) = nessun timer: il turno non ha scadenza.
    if (!Number.isFinite(timeoutMs)) return;
    timer = setTimeout(() => {
      timer = null;
      timedOut = true;
      opts.onTimeout?.();
      void session.abort().catch(() => {});
    }, timeoutMs);
    timer.unref?.();
  };

  const unsubscribe = session.subscribe((event) => {
    if (event.type === "agent_settled") {
      settledAborted = Boolean(event.aborted);
    } else if (event.type === "compaction_start") {
      compacting = true;
      disarm();
    } else if (event.type === "compaction_end") {
      // `compaction_end` arriva anche quando la compaction è annullata o fallisce: da lì
      // in poi il turno è di nuovo sotto il suo timeout, comunque sia andata.
      if (!compacting) return;
      compacting = false;
      if (!timedOut) arm();
    }
  });

  let onSignalAbort: (() => void) | undefined;
  if (opts.signal) {
    if (opts.signal.aborted) {
      void session.abort().catch(() => {});
    } else {
      onSignalAbort = () => void session.abort().catch(() => {});
      opts.signal.addEventListener("abort", onSignalAbort, { once: true });
    }
  }

  arm();

  try {
    if (opts.customType && typeof session.sendCustomMessage === "function") {
      await session.sendCustomMessage(
        { customType: opts.customType, content: text, display: false },
        { triggerTurn: true },
      );
    } else {
      await session.prompt(text, opts.promptOptions);
    }
  } finally {
    disarm();
    if (opts.signal && onSignalAbort) {
      opts.signal.removeEventListener("abort", onSignalAbort);
    }
    unsubscribe();
  }

  return {
    timedOut,
    aborted: settledAborted || timedOut,
    partialText: session.getLastAssistantText(),
  };
}

/**
 * La faccia **provider-neutra** di una sessione Pi (ticket 155): è l'unica cosa che il Core
 * vede. Dentro c'è la sessione del SDK; fuori ci sono `ProviderEvent` già tradotti
 * (`./translate.ts`) e niente SSE.
 *
 * Il wrapper non è un passamani per pigrizia: è il punto in cui «un evento Pi» smette di
 * esistere. Il Core non può più scrivere `if (ev.type === "agent_settled")`, perché quello
 * che riceve non ha quel tipo.
 */
export class PiProviderSession implements ProviderSession {
  private disposedFlag = false;
  /**
   * La contabilità del turno (ticket `156`). La sessione la **riempie** — è l'unico posto
   * che vede gli eventi Pi — e il Core la chiude con `finish()` a turno finito.
   */
  readonly measure: TurnMeasure;
  private readonly unsubscribeMeasure: () => void;
  /**
   * I processi del turno (ticket `156`). Nascono qui e muoiono con `dispose()`: la sessione
   * è l'unità di vita del turno, quindi è il posto giusto per il registro.
   */
  private readonly processGroup: TurnProcesses;

  constructor(
    private readonly session: AgentSessionLike,
    private readonly options: {
      turnTimeoutMs?: number;
      /** Identità del turno: la conosce chi apre la sessione, non chi la usa. */
      measure?: TurnMeasure;
      /** Il registro dei processi del turno: lo crea l'host, lo chiude il `dispose`. */
      processes?: TurnProcesses;
    } = {},
  ) {
    this.processGroup = options.processes ?? new TurnProcesses();
    // Adapter montato fuori da un turno (test del contratto): la misura esiste e non
    // emette niente, perché nessuno chiama `finish()` su un turno che non c'è.
    this.measure =
      options.measure ??
      new TurnMeasure({ turnId: "", appId: "", agentId: "", provider: PI_DESCRIPTOR.id });
    this.unsubscribeMeasure = this.session.subscribe((event) => {
      const signal = toMeasureSignal(event);
      if (!signal) return;
      switch (signal.kind) {
        case "turn_start":
          this.measure.onTurnStarted();
          return;
        case "turn_settled":
          this.measure.onTurnSettled();
          return;
        case "tool_start":
          this.measure.onToolStarted(signal.toolCallId);
          return;
        case "tool_end":
          if (signal.command) this.measure.onCommand();
          this.measure.onToolEnded(signal.toolCallId, signal.durationMs);
          return;
        case "model_request":
          this.measure.onModelRequest(signal.tokens);
          return;
      }
    });
  }

  subscribe(listener: (event: ProviderEvent) => void): () => void {
    return this.session.subscribe((event) => {
      for (const providerEvent of toProviderEvents(event)) {
        listener(providerEvent);
      }
    });
  }

  async runTurn(input: RunTurnInput): Promise<TurnOutcome> {
    const result = await runTurn(this.session, input.text, {
      timeoutMs: input.timeoutMs ?? this.options.turnTimeoutMs,
      ...(input.onTimeout ? { onTimeout: input.onTimeout } : {}),
      ...(input.customType ? { customType: input.customType } : {}),
    });
    return {
      timedOut: result.timedOut,
      aborted: result.aborted,
      partialText: result.partialText,
    };
  }

  steer(text: string): Promise<SteerDisposition> {
    return this.session.steer(text);
  }

  abort(): Promise<void> {
    return this.session.abort();
  }

  async compact(instructions?: string): Promise<void> {
    await this.session.compact(instructions);
  }

  contextTokens(): number | null {
    return this.session.getContextUsage()?.tokens ?? null;
  }

  assistantText(): string | null {
    return this.session.getLastAssistantText() ?? null;
  }

  getActiveToolNames(): string[] {
    return this.session.getActiveToolNames();
  }

  get autoCompactionEnabled(): boolean {
    return this.session.autoCompactionEnabled;
  }

  get disposed(): boolean {
    return this.disposedFlag;
  }

  /**
   * I processi avviati in questo turno. Li registra chi lancia comandi (il tool `bash`
   * dell'officina, o un futuro comando locale); nessuno li chiude a mano: `dispose()` sì.
   */
  get processes(): TurnProcesses {
    return this.processGroup;
  }

  /**
   * Chiude i gruppi del turno e **aspetta** la grazia. `dispose()` non può aspettare (è
   * sincrono nel contratto del Core), quindi chi ha bisogno della prova — lo shutdown, i
   * test — chiama questa. Idempotente: è la stessa chiusura di `dispose()`.
   */
  closeProcesses(): Promise<TurnProcessesReport> {
    return this.processGroup.close();
  }

  dispose(): void {
    if (this.disposedFlag) return;
    this.disposedFlag = true;
    this.unsubscribeMeasure();
    this.session.dispose();
    // Il turno è finito: quello che ha avviato non deve restare vivo. `SIGTERM` parte al
    // tick dopo, `SIGKILL` alla scadenza della grazia (ticket 156).
    this.processGroup.closeInBackground();
  }

  /**
   * La sessione del SDK, per chi **è** l'adapter (apertura, controllo della superficie dei
   * tool). Il Core non passa di qui.
   */
  get raw(): AgentSessionLike {
    return this.session;
  }
}

export class PiSessionHost implements ProviderHost {
  /**
   * Registro dei turni attivi, chiave `${userId}:${chatId}`. **Niente pool**: una sessione
   * Pi esiste solo mentre il suo turno gira, quindi la RAM cresce con i turni attivi e non
   * con la cronologia delle chat. Il registro serve a `isBusy`/`steer`/`abort`/
   * `getActiveTurnId` e a `disposeAll` allo shutdown.
   */
  private readonly activeTurns = new Map<string, ActiveTurn>();

  /**
   * Le sessioni degli slave in background (ticket 216): non stanno in `activeTurns` (non
   * sono turni di chat), ma `disposeAll()` allo shutdown le chiude come le altre.
   */
  private readonly subagentSessions = new Set<PiProviderSession>();

  private readonly db?: ChatDb;
  private readonly dataDir: string;
  private readonly sandboxConfig: SandboxConfig | null;
  private readonly agentDir: string;
  private readonly sandboxDir: string;
  private readonly defaultProvider: string;
  private readonly defaultModel: string;
  private readonly opencodeApiKey: string;
  private readonly turnTimeoutMs: number;
  readonly maxConcurrentTurns: number;
  private readonly customSessionFactory?: SessionFactory;
  /**
   * Accesso al web (ticket 212): l'estensione `pi-web-access` è una dipendenza del server,
   * quindi la sua presenza si decide una volta qui (la policy e il turno devono raccontare
   * la stessa superficie). `null` = pacchetto non installato, nessun tool web in policy.
   */
  private readonly webAccessAvailable: boolean;
  private readonly webAccessOptions?: WebAccessOptions;
  private webAccessRuntime: WebAccessRuntime | null = null;
  private webAccessPreparing: Promise<WebAccessRuntime> | null = null;

  /**
   * Le chiusure dei gruppi di processi dei turni già chiusi (ticket `156`). Il `release()`
   * di un turno è sincrono e non aspetta la grazia: la promessa resta qui, così lo shutdown
   * può aspettarla **prima** di `process.exit` (altrimenti il `SIGKILL` non arriverebbe mai
   * e i figli resterebbero orfani proprio mentre si spegne il server).
   */
  private pendingProcessClosures: Array<Promise<TurnProcessesReport>> = [];

  private runtimePromise: Promise<ModelRuntime> | null = null;

  constructor(options: PiSessionHostOptions = {}) {
    this.db = options.db;
    this.dataDir = getDataDir(options.dataDir);
    this.sandboxConfig = options.sandboxConfig ?? null;
    this.agentDir = options.agentDir
      ? path.resolve(options.agentDir)
      : process.env.AGENT_DIR?.trim()
        ? path.resolve(process.env.AGENT_DIR.trim())
        : agentDirFor(this.dataDir);
    this.sandboxDir = options.sandboxDir
      ? path.resolve(options.sandboxDir)
      : process.env.SANDBOX_DIR?.trim()
        ? path.resolve(process.env.SANDBOX_DIR.trim())
        : sandboxDirFor(this.dataDir);

    this.defaultProvider =
      options.llmProvider?.trim() ?? process.env.LLM_PROVIDER?.trim() ?? "";
    this.defaultModel =
      options.llmModel?.trim() ?? process.env.LLM_MODEL?.trim() ?? "";
    this.opencodeApiKey =
      options.opencodeApiKey?.trim() ??
      process.env.OPENCODE_API_KEY?.trim() ??
      "";

    this.turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    const rawMax = options.maxConcurrentTurns ?? DEFAULT_MAX_CONCURRENT_TURNS;
    this.maxConcurrentTurns =
      Number.isFinite(rawMax) && rawMax >= 1
        ? Math.floor(rawMax)
        : DEFAULT_MAX_CONCURRENT_TURNS;
    this.customSessionFactory = options.sessionFactory;
    this.webAccessOptions = options.webAccess;
    this.webAccessAvailable = resolvePiWebAccessExtensionPath() !== null;
  }

  /**
   * Porta su l'accesso al web **prima** che l'estensione venga caricata: relay Brave,
   * `<agentDir>/web-search.json`, `PI_CODING_AGENT_DIR`/pool Tavily. Idempotente.
   */
  private async ensureWebAccess(): Promise<WebAccessRuntime> {
    if (this.webAccessRuntime) return this.webAccessRuntime;
    if (!this.webAccessPreparing) {
      const webAccess = this.resolveWebAccessOptions();
      this.webAccessPreparing = prepareWebAccess({
        agentDir: this.agentDir,
        webAccess,
      })
        .then((runtime) => {
          this.webAccessRuntime = runtime;
          return runtime;
        })
        .finally(() => {
          this.webAccessPreparing = null;
        });
    }
    return this.webAccessPreparing;
  }

  private resolveWebAccessOptions(): WebAccessOptions {
    if (this.webAccessOptions) return this.webAccessOptions;
    const parsed = parseWebAccessEnv(process.env);
    if (parsed.ok) return parsed.value;
    // Mai i valori: solo i nomi delle variabili sbagliate.
    console.warn(
      `[web-access] configurazione non valida (${parsed.errors.join("; ")}): accesso al web senza SearXNG/chiavi`,
    );
    return { braveApiKeys: [], tavilyApiKeys: [], ssrfAllowRanges: [] };
  }

  private async closeWebAccess(): Promise<void> {
    const runtime = this.webAccessRuntime;
    this.webAccessRuntime = null;
    if (!runtime) return;
    try {
      await runtime.close();
    } catch {
      // chiusura del relay: niente da fare
    }
  }

  /**
   * Fail-fast startup check: initializes ModelRuntime (in-memory models store,
   * no lockfile on models.json) and verifies the configured default model resolves.
   */
  async init(): Promise<ResolvedModel> {
    const rt = await this.getOrCreateRuntime();
    return this.resolveModel(rt, this.defaultProvider, this.defaultModel);
  }

  private async getOrCreateRuntime(): Promise<ModelRuntime> {
    if (!this.runtimePromise) {
      this.runtimePromise = (async () => {
        ensureDir(this.agentDir);
        ensureDir(this.sandboxDir);
        const authPath = safeResolveUnder(this.agentDir, "auth.json");
        const rt = await ModelRuntime.create({
          authPath,
          modelsPath: null,
        });
        if (
          this.opencodeApiKey &&
          this.defaultProvider &&
          !rt.hasConfiguredAuth(this.defaultProvider)
        ) {
          await rt.setRuntimeApiKey(this.defaultProvider, this.opencodeApiKey);
        }
        return rt;
      })();
    }
    try {
      return await this.runtimePromise;
    } catch (error) {
      this.runtimePromise = null;
      throw error;
    }
  }

  private resolveModel(
    rt: ModelRuntime,
    provider: string,
    modelId: string,
  ): ResolvedModel {
    if (!provider || !modelId) {
      throw new ModelResolutionError(
        provider || "<unset>",
        modelId || "<unset>",
      );
    }
    const model = rt.getModel(provider, modelId);
    if (!model) {
      throw new ModelResolutionError(provider, modelId);
    }
    return model;
  }

  private async createDefaultSession(
    input: SessionFactoryInput,
  ): Promise<AgentSessionLike> {
    const rt = await this.getOrCreateRuntime();
    const choice = resolveAgentModelChoice(
      input.agent.model ?? input.agent.modelOverride,
      this.defaultProvider,
      this.defaultModel,
    );
    const model = this.resolveModel(rt, choice.provider, choice.modelId);
    console.log(
      `[model] ${input.appId}/${input.agent.id}: ${choice.provider}/${choice.modelId} (${choice.source === "agent" ? "agente" : "globale"})`,
    );

    if (this.opencodeApiKey && !rt.hasConfiguredAuth(choice.provider)) {
      await rt.setRuntimeApiKey(choice.provider, this.opencodeApiKey);
    }

    // La skill OpenUI va **su disco prima** di `loadAgentSkills`: è il loader a scoprirla.
    // Idempotente, e solo per i plugin che dichiarano `ui`.
    if (input.ui && input.workspaceDir) {
      const seeded = seedOpenUiSkill(input.workspaceDir, { preset: input.ui.preset });
      if (seeded.error) console.warn(`[openui:${input.agent.id}] skill non scritta: ${seeded.error}`);
    }

    // Le skill del plugin (ticket 185): stesso patto, su disco prima del loader e idempotenti.
    // Un agente che le dichiara le ritrova in `<workspace>/skills/<nome>/SKILL.md`.
    if (input.workspaceDir && input.agent.skillSeeds) {
      for (const [dirName, files] of Object.entries(input.agent.skillSeeds)) {
        const seeded = seedSkillFiles(input.workspaceDir, dirName, files);
        if (seeded.error) {
          console.warn(`[skills:${input.agent.id}] skill "${dirName}" non scritta: ${seeded.error}`);
        }
      }
    }

    const agentSkills = loadAgentSkills({
      workspaceDir: input.workspaceDir,
      sandboxDir: input.sandboxDir,
      agentDir: input.agentDir,
    });
    const skillPrompt = agentSkills.prompt.trim();
    for (const warning of agentSkills.warnings) {
      console.warn(`[skills:${input.agent.id}] ${warning}`);
    }

    // Accesso al web (ticket 212): relay/config/prima che il loader carichi l'estensione,
    // che legge `<agentDir>/web-search.json` una volta sola all'import.
    const webAccess = this.webAccessAvailable
      ? await this.ensureWebAccess()
      : { extensionPath: null };

    const loader = new DefaultResourceLoader({
      cwd: input.sandboxDir,
      agentDir: input.agentDir,
      // Le skill dell'agente: nome + descrizione nel prompt, corpo letto solo quando serve.
      // Il loader le scopre; il blocco di prompt lo componiamo noi perché
      // `systemPromptOverride` sostituisce l'intero system prompt.
      additionalSkillPaths: input.workspaceDir
        ? skillsDirsFor(input.workspaceDir).filter((dir) => fs.existsSync(dir))
        : [],
      systemPromptOverride: () =>
        // La data di oggi e le regole condivise (Core, per tutti gli agenti e slave).
        composeAgentSystemPrompt(input.agent.systemPrompt, skillPrompt),
      appendSystemPromptOverride: () =>
        // Le due righe che restano nel prompt: la grammatica è nella skill, non qui.
        // Solo con un workspace: senza, la skill non esiste e il modello cercherebbe un file
        // che non c'è. Un agente senza workspace resta un agente che non disegna.
        input.ui && input.workspaceDir ? [WIDGET_PREAMBLE] : [],
      noExtensions: true,
      // `noExtensions` resta il muro: scopriamo solo questa estensione, dichiarata come
      // dipendenza del server. Niente estensioni personali in `agentDir`/settings.
      additionalExtensionPaths: webAccess.extensionPath
        ? [webAccess.extensionPath]
        : [],
    });
    await loader.reload();

    const sessionManager = input.subagent
      ? // Slave in background (ticket 216): sessione **in memoria**, non un JSONL su disco.
        SessionManager.inMemory(input.sandboxDir)
      : openOrCreateSessionManager(
          input.sandboxDir,
          input.sessionsDir,
        );

    const { session } = await createAgentSession({
      // La `<cwd>` del system prompt è quella che vede `bash`: la radice del workspace
      // nel sandbox (`/work/<chiave>`). Con `/app/data/sandbox` l'agente faceva un `cd`
      // a vuoto a ogni sessione (collaudo dal vivo, 2026-12-17).
      cwd: input.workspaceDir
        ? containerWorkspacePath(path.basename(input.workspaceDir))
        : input.sandboxDir,
      agentDir: input.agentDir,
      model,
      modelRuntime: rt,
      resourceLoader: loader,
      sessionManager,
      noTools: "all",
      tools: input.allowedToolNames,
      customTools: input.customTools,
      thinkingLevel: input.agent.thinkingLevel ?? "low",
    });

    return session;
  }

  /**
   * Apre la sessione del turno e la registra. Niente pool: la sessione nasce qui e muore
   * con `release()`. Un secondo turno sulla stessa chat riceve `ChatBusyError` finché il
   * primo non è stato rilasciato.
   */
  async openSession(params: OpenSessionParams): Promise<OpenedSession> {
    const { userId, appId, agent, chatId, turnRuntime } = params;
    const key = makeTurnKey(userId, chatId);

    // Prenotazione sincrona, prima di ogni await: il registro *è* il mutex del turno,
    // quindi due POST concorrenti sulla stessa chat non aprono due sessioni.
    if (this.activeTurns.has(key)) {
      throw new ChatBusyError(userId, chatId);
    }
    // Stesso istante, altra chat: il tetto globale sui turni si applica qui, dove la
    // prenotazione è ancora atomica (nessun await fra il controllo e il `set`).
    if (this.activeTurns.size >= this.maxConcurrentTurns) {
      throw new ProviderBusyError(
        this.activeTurns.size,
        this.maxConcurrentTurns,
      );
    }

    // Il turnRef è il ponte verso i tool: `deliver_file` e HITL leggono da qui.
    const turnRef: { current: TurnRuntimeRef } = {
      current: turnRuntime ?? emptyTurnRuntime(),
    };
    const entry: ActiveTurn = {
      key,
      userId,
      chatId,
      session: null,
      turnRef,
      abortRequested: false,
    };
    this.activeTurns.set(key, entry);

    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      if (this.activeTurns.get(key) === entry) {
        this.activeTurns.delete(key);
      }
      const session = entry.session;
      entry.session = null;
      entry.turnRef.current = emptyTurnRuntime();
      this.trackProcessClosure(session);
      disposeQuietly(session);
    };

    try {
      // Il registro dei processi del turno nasce **prima** della sessione: i tool che
      // lanciano comandi lo ricevono alla costruzione, e il `dispose` lo chiude.
      const processes = new TurnProcesses();
      const raw = await this.createSessionForTurn({
        userId,
        appId,
        agent,
        chatId,
        turnRef,
        processes,
        ...(params.instanceId ? { instanceId: params.instanceId } : {}),
        ...(params.ui ? { ui: params.ui } : {}),
      });
      // Da qui in poi il Core vede solo la faccia neutra della sessione (ticket 155).
      // La misura nasce qui perché l'identità del turno è di chi apre (ticket 156).
      const session = new PiProviderSession(raw, {
        turnTimeoutMs: this.turnTimeoutMs,
        processes,
        measure: new TurnMeasure({
          turnId: turnRuntime?.turnId ?? "",
          appId,
          agentId: agent.id,
          provider: PI_DESCRIPTOR.id,
        }),
      });
      // `disposeAll`/`dispose` possono aver chiuso il turno mentre la sessione nasceva.
      if (released || this.activeTurns.get(key) !== entry) {
        this.trackProcessClosure(session);
        disposeQuietly(session);
        throw new Error("Turno annullato durante l'apertura della sessione");
      }
      entry.session = session;
      return { session, turnRef, release, measure: session.measure };
    } catch (error) {
      // Apertura fallita: nessuna prenotazione appesa, nessuna sessione da chiudere.
      if (this.activeTurns.get(key) === entry) {
        this.activeTurns.delete(key);
      }
      entry.turnRef.current = emptyTurnRuntime();
      throw error;
    }
  }

  /**
   * Mette in fila la chiusura dei processi della sessione. `null`/fake senza registro non
   * è un errore: la sessione neutra di un provider che non spawna non ha gruppi da chiudere.
   */
  private trackProcessClosure(session: { closeProcesses?(): Promise<TurnProcessesReport> } | null): void {
    if (!session?.closeProcesses) return;
    this.pendingProcessClosures.push(
      session.closeProcesses().catch(() => EMPTY_TURN_PROCESSES_REPORT),
    );
  }

  /**
   * Shutdown: aspetta che i gruppi dei turni chiusi siano **spariti davvero** (entro il
   * budget dato). Ritorna il totale delle chiusure, così il log dello shutdown racconta
   * quanti processi sono stati chiusi e se qualcuno ha resistito.
   */
  async closeTurnProcesses(
    timeoutMs = GROUP_KILL_GRACE_MS + 500,
  ): Promise<TurnProcessesReport> {
    const pending = this.pendingProcessClosures.splice(0);
    if (pending.length === 0) return EMPTY_TURN_PROCESSES_REPORT;
    const flush = Promise.all(pending).then((reports) =>
      reports.reduce<TurnProcessesReport>(
        (total, report) => ({
          closed: total.closed + report.closed,
          killed: total.killed + report.killed,
          remaining: total.remaining + report.remaining,
          ms: Math.max(total.ms, report.ms),
        }),
        { ...EMPTY_TURN_PROCESSES_REPORT },
      ),
    );
    // Il budget è del chiamante, non della somma delle grazie: un gruppo bloccato non
    // allunga lo shutdown, viene riportato come `remaining`.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const deadline = new Promise<TurnProcessesReport>((resolve) => {
      timer = setTimeout(
        () =>
          resolve({
            ...EMPTY_TURN_PROCESSES_REPORT,
            ms: timeoutMs,
            remaining: pending.length,
          }),
        timeoutMs,
      );
      timer.unref?.();
    });
    try {
      return await Promise.race([flush, deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Costruisce la sessione Pi del turno (tool, workspace, JSONL). */
  private async createSessionForTurn(input: {
    userId: string;
    appId: string;
    agent: BackendAgentDefinition & { toolNames?: string[] };
    chatId: string;
    instanceId?: string;
    turnRef: { current: TurnRuntimeRef };
    /** I processi del turno: il tool `bash` li registra, il `dispose` li chiude. */
    processes?: TurnProcesses;
    /** Il plugin dichiara `ui`: skill OpenUI nel workspace + preambolo nel prompt. */
    ui?: { preset: "minimal" | "full" };
  }): Promise<AgentSessionLike> {
    const { userId, appId, agent, chatId, turnRef, ui } = input;
    const instanceId =
      input.instanceId ?? workspaceKeyForChat({ userId, agentId: agent.id });

    // Lock userId/appId/agentId/chatId in closure so no tool can accept or spoof userId.
    const toolCtx: ToolContext = Object.freeze({
      userId,
      instanceId,
      appId,
      agentId: agent.id,
      chatId,
      get turnId() {
        return turnRef.current.turnId;
      },
      get assistantMessageId() {
        return turnRef.current.assistantMessageId;
      },
      get chatInstanceId() {
        return turnRef.current.chatInstanceId ?? null;
      },
      get authorId() {
        return turnRef.current.authorId;
      },
      emitHitlProposed: (action: PendingAction) =>
        turnRef.current.emitHitlProposed(action),
      emitDelivered: (attachment: DeliveredAttachment) =>
        turnRef.current.emitDelivered?.(attachment),
    });

    return this.buildAgentSession({
      userId,
      appId,
      agent,
      sessionKey: chatId,
      toolCtx,
      instanceId,
      ...(input.processes ? { processes: input.processes } : {}),
      ...(ui ? { ui } : {}),
    });
  }

  /**
   * Il pezzo comune fra il turno della chat e la sessione di uno slave (ticket 216): stessa
   * policy, stessi confini, stessi tool ereditati dal master. Cambia solo il tipo di
   * sessione (JSONL per la chat, `SessionManager` in memoria per lo slave) e chi la possiede.
   */
  private async buildAgentSession(input: {
    userId: string;
    appId: string;
    agent: BackendAgentDefinition & { toolNames?: string[] };
    /** Segmento del path sessione: `chatId` per la chat, `slave-<runId>` per uno slave. */
    sessionKey: string;
    toolCtx: ToolContext;
    /** La chiave del workspace (istanza della chat, o fallback legacy per chat senza istanza). */
    instanceId?: string;
    /** I processi del turno: il tool `bash` li registra, il `dispose` li chiude. */
    processes?: TurnProcesses;
    /** Il plugin dichiara `ui`: skill OpenUI nel workspace + preambolo nel prompt. */
    ui?: { preset: "minimal" | "full" };
    subagent?: { runId: string };
  }): Promise<AgentSessionLike> {
    const { userId, appId, agent, toolCtx, ui, subagent } = input;

    // Validate path segments up-front before touching disk.
    const sessionsDir = sessionsDirFor(
      userId,
      appId,
      agent.id,
      input.sessionKey,
      this.dataDir,
    );

    // Il workspace esiste solo se l'agente lo dichiara: senza `toolbox` resta il
    // comportamento di prima (solo i tool del plugin) e niente file su disco.
    // Ticket 170: il workspace è dell'**istanza**, condiviso da agenti e membri.
    const toolbox = agent.toolbox ?? {};
    const workspaceKey =
      input.instanceId ??
      workspaceKeyForChat({ userId, agentId: agent.id });
    const workspaceDir = toolbox.workspace
      ? ensureWorkspace(workspaceKey, this.dataDir)
      : undefined;

    // Superficie e confini del turno, in un solo posto (ticket 130). Fail-closed: le aree
    // scrivibili sono `notes/`, `scripts/`, `out/` (più `skills/` se il toolbox lo vuole),
    // `inbox/` è in sola lettura, 5 MB per singola `write`.
    const pluginTools = agent.createTools(toolCtx);
    const sandboxBashEnabled =
      Boolean(workspaceDir) &&
      toolbox.sandbox === true &&
      this.bashGloballyEnabled();
    const policy = resolveAgentToolPolicy({
      agent,
      coreToolNames: planCoreToolNames({
        workspaceEnabled: Boolean(workspaceDir),
        sandboxBashEnabled,
      }),
      pluginToolNames: pluginTools.map((tool) => tool.name),
      bashGloballyEnabled: this.bashGloballyEnabled(),
      webAccessAvailable: this.webAccessAvailable,
    });

    const coreTools = [
      ...createSandboxReadTool({
        sandboxDir: this.sandboxDir,
        userId,
        workspaceDir,
        canBash: sandboxBashEnabled,
      }),
      ...createHitlTools({
        ctx: toolCtx,
        ...(this.db ? { database: this.db as never } : {}),
      }),
      createNotifyUserTool({
        ctx: toolCtx,
        ...(this.db ? { database: this.db } : {}),
      }),
      // Tool dei luoghi (247, 248): Nominatim + scraping Maps, con upsert nello store POI.
      ...createPlacesTools({
        ...(this.db ? { database: this.db } : {}),
      }),
    ];
    // Un artefatto è un documento dell'istanza (ticket 182): il tool del core sta con il
    // workspace, perché senza workspace non c'è documento da registrare.
    if (workspaceDir) {
      coreTools.push(
        ...createWorkspaceWriteTool({
          workspaceDir,
          agentId: agent.id,
          allowSkillsWrite: (toolbox.skills ?? "off") === "readwrite",
          policy,
        }),
        ...createWorkspaceAppendFileTool({
          workspaceDir,
          agentId: agent.id,
          allowSkillsWrite: (toolbox.skills ?? "off") === "readwrite",
          policy,
        }),
        ...createWorkspaceMoveFileTool({
          ctx: toolCtx,
          workspaceDir,
          agentId: agent.id,
          allowSkillsWrite: (toolbox.skills ?? "off") === "readwrite",
          policy,
        }),
        ...createWorkspaceDeleteFileTool({
          ctx: toolCtx,
          workspaceDir,
          agentId: agent.id,
          allowSkillsWrite: (toolbox.skills ?? "off") === "readwrite",
          policy,
        }),
      );
      // `sandbox: true` = può eseguire comandi. `workspace: true` = può leggere e
      // scrivere file. Sono indipendenti: un agente può avere i file senza la shell.
      coreTools.push(
        ...createDeliverFileTool({
          ctx: toolCtx,
          workspaceDir,
          assistantMessageId: () => toolCtx.assistantMessageId,
          dataDir: this.dataDir,
          policy,
        }),
      );
      coreTools.push(
        ...createSaveArtifactTool({ ctx: toolCtx, workspaceDir }),
      );
      if (sandboxBashEnabled) {
        coreTools.push(
          ...createWorkspaceBashTool({
            config: this.sandboxConfig,
            instanceId: workspaceKey,
            workspaceDir,
            ...(input.processes ? { processes: input.processes } : {}),
          }),
        );
      }
    }

    // Gli strumenti del core si aggiungono a quelli del plugin: un agente nuovo li
    // eredita senza doverli dichiarare. I tool del web (ticket 212) sono nella policy:
    // arrivano dall'estensione `pi-web-access`, non da `customTools`.
    const customTools = [...pluginTools, ...coreTools];
    const allowedToolNames = agent.toolNames
      ? [
          ...new Set([
            ...agent.toolNames,
            ...policy.webToolNames,
            ...coreTools.map((tool) => tool.name),
          ]),
        ]
      : [...customTools.map((tool) => tool.name), ...policy.webToolNames];

    const factoryInput: SessionFactoryInput = {
      userId,
      appId,
      agent,
      chatId: input.sessionKey,
      toolCtx,
      allowedToolNames,
      customTools,
      sessionsDir,
      workspaceDir,
      sandboxDir: this.sandboxDir,
      agentDir: this.agentDir,
      ...(ui ? { ui } : {}),
      ...(subagent ? { subagent } : {}),
    };

    const session = this.customSessionFactory
      ? await this.customSessionFactory(factoryInput)
      : await this.createDefaultSession(factoryInput);

    // Auto-compaction **nativa** (ticket 147): Pi compatta da sé alla soglia
    // (`contextWindow - reserveTokens`, reserve 16k) e recupera dall'overflow con un
    // retry. Prima era disattivata: il contesto cresceva finché il provider non
    // rifiutava il turno. Sta qui, non in `createDefaultSession`, perché vale anche per
    // le sessioni di un `sessionFactory` custom (fake dei test compresi).
    session.setAutoCompactionEnabled(true);

    const activeTools = session.getActiveToolNames();
    if (!sameToolSet(activeTools, allowedToolNames)) {
      disposeQuietly(session);
      throw new ActiveToolsMismatchError(
        agent.id,
        allowedToolNames,
        activeTools,
      );
    }

    return session;
  }

  /**
   * Apre la sessione isolata di uno **slave** in background (ticket 216): stesso workspace,
   * stessi tool (l'agente passato è già derivato dal master senza i tool slave), stessa
   * policy; `SessionManager` in memoria e nessuna prenotazione nel registro dei turni della
   * chat (lo slave non occupa lo slot di un turno, il tetto è del servizio slave).
   */
  async openSubagentSession(
    input: SubagentSessionInput,
  ): Promise<OpenedSubagentSession> {
    const processes = new TurnProcesses();
    const raw = await this.buildAgentSession({
      userId: input.userId,
      appId: input.appId,
      agent: input.agent,
      sessionKey: `slave-${input.runId}`,
      toolCtx: input.toolCtx,
      ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      processes,
      ...(input.ui ? { ui: input.ui } : {}),
      subagent: { runId: input.runId },
    });
    const session = new PiProviderSession(raw, {
      turnTimeoutMs: this.turnTimeoutMs,
      processes,
      measure: new TurnMeasure({
        turnId: input.runId,
        appId: input.appId,
        agentId: input.agent.id,
        provider: PI_DESCRIPTOR.id,
      }),
    });
    this.subagentSessions.add(session);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      this.subagentSessions.delete(session);
      this.trackProcessClosure(session);
      disposeQuietly(session);
    };
    return { session, release, measure: session.measure };
  }

  /**
   * Il turno, nella forma del Core: il budget lo mette l'host (o chi lo chiama), il *come*
   * (timeout che si sospende sulla compaction, abort, parziale) è dell'adapter.
   */
  runTurn(
    session: ProviderSession,
    text: string,
    opts: ProviderRunTurnOptions = {},
  ): Promise<TurnOutcome> {
    return session.runTurn({
      text,
      timeoutMs: opts.timeoutMs ?? this.turnTimeoutMs,
      ...(opts.onTimeout ? { onTimeout: opts.onTimeout } : {}),
      ...(opts.customType ? { customType: opts.customType } : {}),
    });
  }

  /**
   * `steer`/`abort` raggiungono la sessione viva del turno. Stessa semantica di prima:
   * durante l'apertura (~90 ms) la sessione non esiste ancora e si risponde
   * `no_session` / `false`.
   */
  async steer(
    userId: string,
    chatId: string,
    text: string,
  ): Promise<SteerResult> {
    const entry = this.activeTurns.get(makeTurnKey(userId, chatId));
    if (!entry?.session) {
      return "no_session";
    }
    return entry.session.steer(text);
  }

  getActiveTurnId(userId: string, chatId: string): string | null {
    const entry = this.activeTurns.get(makeTurnKey(userId, chatId));
    return entry?.turnRef.current.turnId || null;
  }

  async abort(chatId: string): Promise<boolean>;
  async abort(userId: string, chatId: string): Promise<boolean>;
  async abort(
    userIdOrChatId: string,
    maybeChatId?: string,
  ): Promise<boolean> {
    if (maybeChatId !== undefined) {
      const entry = this.activeTurns.get(
        makeTurnKey(userIdOrChatId, maybeChatId),
      );
      if (!entry?.session) return false;
      if (entry.abortRequested) return false;
      entry.abortRequested = true;
      await entry.session.abort();
      return true;
    }

    let abortedAny = false;
    for (const entry of [...this.activeTurns.values()]) {
      if (entry.chatId !== userIdOrChatId || !entry.session) continue;
      if (entry.abortRequested) continue;
      entry.abortRequested = true;
      await entry.session.abort();
      abortedAny = true;
    }
    return abortedAny;
  }

  /**
   * Chiude a forza la sessione di un turno attivo (cancellazione della chat). Il turno in
   * corso possiede comunque il proprio `release()`, che resta idempotente.
   */
  dispose(chatId: string): boolean;
  dispose(userId: string, chatId: string): boolean;
  dispose(userIdOrChatId: string, maybeChatId?: string): boolean {
    const keys =
      maybeChatId !== undefined
        ? [makeTurnKey(userIdOrChatId, maybeChatId)]
        : [...this.activeTurns.values()]
            .filter((entry) => entry.chatId === userIdOrChatId)
            .map((entry) => entry.key);

    let disposedAny = false;
    for (const key of keys) {
      const entry = this.activeTurns.get(key);
      if (!entry) continue;
      this.activeTurns.delete(key);
      const session = entry.session;
      entry.session = null;
      entry.turnRef.current = emptyTurnRuntime();
      this.trackProcessClosure(session);
      disposeQuietly(session);
      disposedAny = true;
    }
    return disposedAny;
  }

  /**
   * Shutdown: chiude tutte le sessioni attive (e i loro JSONL) e i processi dei turni.
   * Idempotente. La parte asincrona (la grazia dei gruppi) la aspetta
   * `closeTurnProcesses()`, che il Core chiama prima di chiudere il DB.
   */
  disposeAll(): void {
    const entries = [...this.activeTurns.values()];
    this.activeTurns.clear();
    for (const entry of entries) {
      const session = entry.session;
      entry.session = null;
      entry.turnRef.current = emptyTurnRuntime();
      this.trackProcessClosure(session);
      disposeQuietly(session);
    }
    for (const session of [...this.subagentSessions]) {
      this.subagentSessions.delete(session);
      this.trackProcessClosure(session);
      disposeQuietly(session);
    }
    void this.closeWebAccess();
  }

  /** Turni attivi in questo momento (osservabilità e test). */
  getActiveTurnCount(): number {
    return this.activeTurns.size;
  }

  /** `true` solo se la sandbox c'è **e** non è stata spenta globalmente. */
  private bashGloballyEnabled(): boolean {
    return this.sandboxConfig !== null && this.sandboxConfig.bashEnabled !== false;
  }

  /**
   * Policy risolta **senza aprire un turno**: la diagnostica per agente (ticket 130).
   * Elenca i tool effettivi e le aree scrivibili, così il confine è ispezionabile da CLI,
   * UI e audit invece di essere implicito nel codice dei tool.
   *
   * `ui` si legge dall'**app** (`capabilities.ui`) e non dall'agente: non aggiunge più un
   * tool del core (la proposta di pagina `propose_page` è stata sostituita da
   * `save_artifact`, che sta con il workspace), ma resta nella firma perché chi chiama
   * conosce la superficie dell'app.
   */
  inspectAgentPolicy(
    agent: BackendAgentDefinition & { toolNames?: string[] },
    _options: { ui?: boolean } = {},
  ): ResolvedToolPolicy {
    const toolbox = agent.toolbox ?? {};
    const workspaceEnabled = toolbox.workspace === true;
    const bashGloballyEnabled = this.bashGloballyEnabled();
    const sandboxBashEnabled =
      workspaceEnabled && toolbox.sandbox === true && bashGloballyEnabled;
    const coreToolNames = planCoreToolNames({
      workspaceEnabled,
      sandboxBashEnabled,
    });
    const pluginToolNames = pluginToolNamesFor(agent);
    const policy = resolveAgentToolPolicy({
      agent,
      coreToolNames,
      pluginToolNames,
      bashGloballyEnabled,
      webAccessAvailable: this.webAccessAvailable,
    });
    // Stessa allowlist del turno: se l'agente dichiara `toolNames`, il core si aggiunge.
    return {
      ...policy,
      allowedToolNames: agent.toolNames
        ? [
            ...new Set([
              ...agent.toolNames,
              ...policy.webToolNames,
              ...coreToolNames,
            ]),
          ]
        : policy.allowedToolNames,
    };
  }

  isBusy(userId: string, chatId: string): boolean {
    return this.activeTurns.has(makeTurnKey(userId, chatId));
  }
}

let defaultSessionHost: PiSessionHost | null = null;

/**
 * Registra l'host usato dagli accessi legacy (deps non iniettate). Lo chiama
 * `createCore`; passare `null` per rimuoverlo (shutdown).
 *
 * @deprecated il default vive nel Core: `setDefaultProviderHost` (`providers/defaultHost.ts`).
 */
export function setDefaultSessionHost(host: PiSessionHost | null): void {
  defaultSessionHost = host;
  setDefaultProviderHost(host);
}

export function getDefaultSessionHost(): PiSessionHost {
  if (!defaultSessionHost) {
    throw new Error(
      "[core/pi/sessionHost] Session host di default non inizializzato: " +
        "usa `createCore(config)` oppure passa `sessionHost` esplicitamente.",
    );
  }
  return defaultSessionHost;
}

/**
 * @deprecated Export storico, ora **lazy**: nessuna istanza (e nessun timer) viene
 * costruita all'import. Preferisci `core.sessionHost` restituito da `createCore`.
 */
export const piSessionHost: PiSessionHost = new Proxy({} as PiSessionHost, {
  get: (_target, prop) => {
    const host = getDefaultSessionHost();
    const value = Reflect.get(host, prop);
    return typeof value === "function" ? value.bind(host) : value;
  },
});
