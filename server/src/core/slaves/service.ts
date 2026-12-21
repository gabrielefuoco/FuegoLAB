import fs from "node:fs";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { eq } from "drizzle-orm";
import type { PluginCapabilities } from "@fuegolab/shared/plugin";
import { endProcessGroup } from "@fuegolab/shared/process";
import type { ChatDb } from "../chat/messagesRepo";
import { DEFAULT_WRITABLE_DIRS } from "../pi/toolPolicy";
import type { ProviderHost, OpenedSubagentSession } from "../providers/types";
import type {
  BackendAgentDefinition,
  BackendAppDefinition,
  CustomToolDefinition,
  ToolContext,
} from "../registry/types";
import { chatSessions } from "../db/schema";
import { closeWait, openWait } from "../waits/store";
import { deleteQueuedByClientMessageId } from "../chat/queue";
import { wakeWaitWithMessage } from "../waits/wake";
import {
  SLAVES_SUBDIR,
  ensureWorkspace,
  slaveBriefPath,
  slaveReportPath,
  slavesDirFor,
  workspaceKeyForChat,
} from "../workspace/paths";
import {
  DEFAULT_MAX_REPORT_BYTES,
  DEFAULT_MAX_SLAVES,
  DEFAULT_SLAVE_EFFORT,
  MAX_SLAVE_NAME_CHARS,
  MAX_SLAVE_SUMMARY_CHARS,
  AGY_EFFORTS,
  SLAVE_AGENT_KINDS,
  SLAVE_EFFORTS,
  SLAVE_NAME_PATTERN,
  SLAVE_WORKER_TOOL_LABELS,
  isSlaveMasterTool,
  type AgySlaveEffort,
  type PiSlaveEffort,
  type SlaveAgentKind,
  type SlaveEffort,
  type SlaveOutcome,
} from "./protocol";
import {
  DEFAULT_AGY_TIMEOUT_MS,
  DEFAULT_MAX_AGY_OUTPUT_BYTES,
  agyBootstrapPrompt,
  agyOutputExcerpt,
  buildAgyArgs,
  formatSlaveDuration,
  launchAgyProcess,
  parseAgyReport,
  renderAgyBriefFile,
  resolveAgyBinary,
  waitForAgySpawn,
  type AgyLauncher,
} from "./agy";
import { capReport } from "./report";
import { createSlaveWorkerTools } from "./tools";
import { recordModelUsage, type ModelUsageWriter } from "./usage";

/**
 * Il **servizio degli slave in background** (ticket 216): il nucleo del protocollo `slaves`
 * portato dentro il Core con le primitive del provider.
 *
 * Tre scelte che valgono più del resto:
 *
 * 1. **Il servizio è del Core, generico**: nessun plugin, nessun dominio. Il plugin dichiara
 *    solo *chi* può delegare (`policy.slaveTools`), come per ogni altro tool.
 * 2. **Lo slave è una sessione isolata in background** (`agent: "pi"`) oppure il **CLI agy**
 *    one-shot (`agent: "agy"`, ticket 217: processo `agy -p` nel workspace): il master spawna
 *    e il suo turno può chiudersi; quando lo slave chiude (`slave_done`, o per agy il report
 *    scritto + processo terminato) o fa una domanda (`slave_ask`, solo pi) il Core accoda un
 *    messaggio nella chat del master e lo **risveglia** via coda/waits — mai polling. La
 *    mailbox (`slave_check`) è in memoria; il messaggio di risveglio e il report su disco
 *    sono la parte durevole. Il tetto dei paralleli (4) è **condiviso** fra pi e agy.
 * 3. **Niente ricorsione**: l'agente dello slave pi è derivato dal master con gli stessi
 *    tool **tranne** i tool slave del master, più i quattro tool worker del protocollo;
 *    agy non ha nessun tool del Core (solo processo + brief + report).
 */

/** Quanto può restare in mailbox prima di scartare i messaggi più vecchi. */
const MAX_MAILBOX_MESSAGES = 200;

/** Attesa di default di `slave_wait` (una volta sola) e tetto massimo. */
export const DEFAULT_SLAVE_WAIT_MS = 30_000;
export const MAX_SLAVE_WAIT_MS = 300_000;

export type SlaveState =
  | "running"
  | "waiting_answer"
  | "succeeded"
  | "failed"
  | "released";

export type SlaveMailboxKind = "progress" | "note" | "ask" | "done";

export interface SlaveMailboxMessage {
  id: string;
  kind: SlaveMailboxKind;
  name: string;
  runId: string;
  text: string;
  outcome?: SlaveOutcome;
  options?: string[];
  at: number;
  /**
   * Il risveglio accodato in chat per questo messaggio. Se il messaggio viene **consegnato
   * nel turno in corso** (slave_check / slave_wait), il risveglio in coda si ritira: il
   * master l'ha già letto, e un turno in più dopo la sua risposta sarebbe un doppione.
   */
  wake?: { chatId: string; clientMessageId: string };
}

export interface MasterRef {
  userId: string;
  appId: string;
  agentId: string;
  chatId: string;
  turnId: string;
}

/**
 * Lo stato del processo di uno slave **agy** (ticket 217): il figlio, l'output catturato
 * col cap, il timer del timeout. Lo slave pi non ce l'ha (`agy` è `undefined`).
 */
export interface AgyRunState {
  child: ChildProcess;
  pid: number | null;
  exited: boolean;
  exitCode: number | null;
  exitSignal: string | null;
  /** stdout + stderr accumulati, entro `maxAgyOutputBytes`. */
  output: string;
  outputTruncated: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface SlaveRun {
  runId: string;
  name: string;
  masterKey: string;
  master: MasterRef;
  agent: SlaveAgentKind;
  effort: SlaveEffort;
  state: SlaveState;
  outcome: SlaveOutcome | null;
  summary: string | null;
  question: { question: string; options: string[] } | null;
  lastProgress: string | null;
  /** Path assoluti (nel workspace del master). */
  briefPath: string;
  reportPath: string;
  /** Path relativi al workspace: quelli che il master e lo slave leggono nel prompt. */
  briefRelPath: string;
  reportRelPath: string;
  waitId: string | null;
  createdAt: number;
  finishedAt: number | null;
  opened: OpenedSubagentSession | null;
  turnInFlight: boolean;
  pendingPrompts: string[];
  usageRecorded: boolean;
  lastWakeError: string | null;
  /** Solo per `agent: "agy"`: il processo figlio e il suo stato. */
  agy?: AgyRunState;
}

interface SlaveWaiter {
  /** `null` = qualsiasi slave del master. */
  names: Set<string> | null;
  resolve: (message: SlaveMailboxMessage) => void;
}

interface MasterState {
  ref: Omit<MasterRef, "turnId">;
  /** Gli slave non rilasciati, per nome. */
  runs: Map<string, SlaveRun>;
  /** Gli slave rilasciati (archivio per `slave_show`), per nome. */
  released: Map<string, SlaveRun>;
  mailbox: SlaveMailboxMessage[];
  waiters: SlaveWaiter[];
}

export interface SlaveServiceDeps {
  db: ChatDb;
  sessionHost: ProviderHost;
  getApp: (
    appId: string,
  ) => (BackendAppDefinition & { capabilities?: PluginCapabilities }) | undefined;
  dataDir?: string | undefined;
  now?: () => Date;
  /** Slave in parallelo per master (default 4). */
  maxSlaves?: number;
  /** Tetto del report in byte (default 50 KB). */
  maxReportBytes?: number;
  /** Dove finisce la riga `[model]` della contabilità (default `console.log`). */
  writeUsage?: ModelUsageWriter;
  /**
   * Binario di `agy` per lo slave agy (default: env `AGY_BIN`, poi `agy` nel PATH).
   * Se manca o non parte, lo spawn fallisce con un errore chiaro.
   */
  agyBin?: string | undefined;
  /** Timeout di uno slave agy (default 10 minuti): scaduto, il gruppo si chiude. */
  agyTimeoutMs?: number | undefined;
  /** Cap dell'output catturato di agy (default 64 KB). */
  maxAgyOutputBytes?: number | undefined;
  /** Come lanciare il processo agy: iniettabile nei test (default `spawnInOwnGroup`). */
  agyLauncher?: AgyLauncher | undefined;
}

export interface SpawnParams {
  name: string;
  brief: string;
  agent?: string | undefined;
  effort?: string | undefined;
}

export type SpawnResult =
  | { ok: true; runId: string; name: string; text: string }
  | { ok: false; text: string };

export interface WaitParams {
  name?: string | undefined;
  all?: boolean | undefined;
  timeoutMs?: number | undefined;
}

function isActiveState(state: SlaveState): boolean {
  return state === "running" || state === "waiting_answer";
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

function masterKeyOf(master: { userId: string; appId: string; agentId: string; chatId: string }): string {
  return `${master.userId}:${master.appId}:${master.agentId}:${master.chatId}`;
}

/** Una riga sola, senza newline: la sintesi che finisce nel messaggio di risveglio. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncateChars(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/** L'effort di uno slave pi: solo i valori del `thinkingLevel` (agy ha i suoi, oltre). */
function piEffortFor(effort: SlaveEffort): PiSlaveEffort {
  return (SLAVE_EFFORTS as readonly string[]).includes(effort)
    ? (effort as PiSlaveEffort)
    : DEFAULT_SLAVE_EFFORT;
}

function mailboxLine(message: SlaveMailboxMessage): string {
  switch (message.kind) {
    case "done":
      return `[done] ${message.name} (${message.runId}): ${message.outcome ?? "?"} — ${message.text}`;
    case "ask":
      return `[ask] ${message.name} (${message.runId}): ${message.text}${
        message.options?.length ? ` — opzioni: ${message.options.join(" | ")}` : ""
      }`;
    case "progress":
      return `[progress] ${message.name}: ${message.text}`;
    default:
      return `[note] ${message.name}: ${message.text}`;
  }
}

/** Il brief su disco: il testo del master + il protocollo worker (come in `slaves`). */
export function renderBriefFile(params: {
  name: string;
  runId: string;
  brief: string;
  reportRelPath: string;
}): string {
  return [
    `# Brief — slave "${params.name}" (run ${params.runId})`,
    "",
    params.brief.trim(),
    "",
    "---",
    "Protocollo worker (già noto al Core: qui è il promemoria):",
    `1. scrivi il report completo in \`${params.reportRelPath}\` nel workspace (il blocco finale in YAML è convenzione del brief);`,
    "2. `slave_progress(message)` per un aggiornamento silenzioso, `slave_note(text)` per un messaggio al master;",
    "3. se sei bloccato: `slave_ask(question, options)` e fermati in attesa della risposta;",
    "4. chiudi una volta sola con `slave_done(outcome, body)`: `outcome` è `succeeded` o `failed`, `body` è la sintesi in una riga.",
    "",
  ].join("\n");
}

/** Il primo prompt dello slave: protocollo + brief (che vive anche nel file omonimo). */
export function renderSlavePrompt(run: {
  name: string;
  runId: string;
  briefRelPath: string;
  reportRelPath: string;
}, brief: string): string {
  return [
    `Sei lo slave "${run.name}" (run ${run.runId}): lavori in background, lanciato dal master.`,
    `Il brief completo è nel file \`${run.briefRelPath}\`; il report va in \`${run.reportRelPath}\`.`,
    "",
    "Protocollo:",
    `- scrivi il report completo in \`${run.reportRelPath}\` (se manca, il Core lo scrive dal body di slave_done);`,
    "- `slave_progress(message)` e `slave_note(text)` per aggiornamenti; `slave_ask(question, options)` se sei bloccato;",
    "- chiudi sempre con `slave_done(outcome, body)` — `outcome`: \"succeeded\" | \"failed\", `body`: sintesi in una riga.",
    "",
    "Brief:",
    brief.trim(),
    "",
  ].join("\n");
}

export function renderAnswerPrompt(answer: string): string {
  return [
    "Risposta del master alla tua domanda:",
    answer.trim(),
    "",
    "Continua il lavoro e chiudi con `slave_done(outcome, body)` (oppure fai un'altra domanda).",
  ].join("\n");
}

function renderDoneWake(run: SlaveRun): string {
  return [
    "[sistema] Evento di sistema (risveglio slave, non un messaggio della persona).",
    `[slave] Il tuo slave "${run.name}" (run ${run.runId}) ha finito: ${run.outcome ?? run.state}.`,
    `Sintesi: ${run.summary ?? "(nessuna sintesi)"}`,
    `Report completo: \`${run.reportRelPath}\` — leggilo con slave_show("${run.name}").`,
    "Se l'esito è già in mailbox/report e l'hai già letto, non ripetere il lavoro: riprendi solo se resta qualcosa da fare.",
  ].join("\n");
}

function renderAskWake(run: SlaveRun, question: string, options: string[]): string {
  return [
    "[sistema] Evento di sistema (risveglio slave, non un messaggio della persona).",
    `[slave] Il tuo slave "${run.name}" (run ${run.runId}) ti fa una domanda:`,
    question,
    ...(options.length > 0 ? [`Opzioni: ${options.join(" | ")}`] : []),
    "",
    `Rispondi con slave_answer("${run.name}", "<testo>"): lo slave riprende da lì.`,
  ].join("\n");
}

export class SlaveService {
  private readonly db: ChatDb;
  private readonly sessionHost: ProviderHost;
  private readonly getApp: SlaveServiceDeps["getApp"];
  private readonly dataDir: string | undefined;
  private readonly now: () => Date;
  private readonly maxSlaves: number;
  private readonly maxReportBytes: number;
  private readonly writeUsage: ModelUsageWriter | undefined;
  private readonly agyBin: string | undefined;
  private readonly agyTimeoutMs: number;
  private readonly maxAgyOutputBytes: number;
  private readonly agyLauncher: AgyLauncher;
  private readonly masters = new Map<string, MasterState>();

  constructor(deps: SlaveServiceDeps) {
    this.db = deps.db;
    this.sessionHost = deps.sessionHost;
    this.getApp = deps.getApp;
    this.dataDir = deps.dataDir;
    this.now = deps.now ?? (() => new Date());
    const rawMax = deps.maxSlaves;
    this.maxSlaves = Number.isFinite(rawMax) && (rawMax as number) >= 1 ? Math.floor(rawMax as number) : DEFAULT_MAX_SLAVES;
    const rawCap = deps.maxReportBytes;
    this.maxReportBytes = Number.isFinite(rawCap) && (rawCap as number) >= 1 ? Math.floor(rawCap as number) : DEFAULT_MAX_REPORT_BYTES;
    this.writeUsage = deps.writeUsage;
    this.agyBin = deps.agyBin;
    const rawAgyTimeout = deps.agyTimeoutMs;
    this.agyTimeoutMs =
      typeof rawAgyTimeout === "number" && Number.isFinite(rawAgyTimeout) && rawAgyTimeout > 0
        ? Math.floor(rawAgyTimeout)
        : DEFAULT_AGY_TIMEOUT_MS;
    const rawAgyOutput = deps.maxAgyOutputBytes;
    this.maxAgyOutputBytes =
      typeof rawAgyOutput === "number" && Number.isFinite(rawAgyOutput) && rawAgyOutput >= 1
        ? Math.floor(rawAgyOutput)
        : DEFAULT_MAX_AGY_OUTPUT_BYTES;
    this.agyLauncher = deps.agyLauncher ?? launchAgyProcess;
  }

  // --- stato ---------------------------------------------------------------

  private stateFor(master: { userId: string; appId: string; agentId: string; chatId: string }): MasterState {
    const key = masterKeyOf(master);
    let state = this.masters.get(key);
    if (!state) {
      state = {
        ref: {
          userId: master.userId,
          appId: master.appId,
          agentId: master.agentId,
          chatId: master.chatId,
        },
        runs: new Map(),
        released: new Map(),
        mailbox: [],
        waiters: [],
      };
      this.masters.set(key, state);
    }
    return state;
  }

  private activeRuns(state: MasterState): SlaveRun[] {
    return [...state.runs.values()].filter((run) => isActiveState(run.state));
  }

  // --- tool del master (chiamati da `slaves/tools.ts`) ---------------------

  /**
   * La chiave del workspace dell'**istanza** del master (ticket 170): quella della chat, o il
   * fallback legacy per le chat senza istanza. Lo slave eredita lo stesso workspace del master.
   */
  private workspaceKeyFor(master: MasterRef): string {
    let instanceId: string | null = null;
    try {
      const row = this.db
        .select({ instanceId: chatSessions.instanceId })
        .from(chatSessions)
        .where(eq(chatSessions.id, master.chatId))
        .get();
      instanceId = row?.instanceId ?? null;
    } catch {
      instanceId = null;
    }
    return workspaceKeyForChat({
      instanceId,
      userId: master.userId,
      agentId: master.agentId,
    });
  }

  async spawn(master: MasterRef, params: SpawnParams): Promise<SpawnResult> {
    const state = this.stateFor(master);
    const name = (params.name ?? "").trim();
    if (!name) {
      return {
        ok: false,
        text: 'Nome dello slave mancante: passane uno breve e unico (es. "ricerca-ristoranti").',
      };
    }
    if (name.length > MAX_SLAVE_NAME_CHARS || !SLAVE_NAME_PATTERN.test(name)) {
      return {
        ok: false,
        text: `Nome dello slave non valido ("${name}"): usa lettere, numeri, punto, trattino o underscore (max ${MAX_SLAVE_NAME_CHARS} caratteri).`,
      };
    }
    const existing = state.runs.get(name);
    if (existing) {
      return {
        ok: false,
        text: `Uno slave di nome "${name}" esiste già (stato: ${existing.state}, run ${existing.runId}). Usa slave_show("${name}") o slave_release("${name}") per liberare il nome.`,
      };
    }

    const agentRaw = (params.agent ?? "pi").trim().toLowerCase();
    if (!(SLAVE_AGENT_KINDS as readonly string[]).includes(agentRaw)) {
      return {
        ok: false,
        text: `Agente slave sconosciuto ("${params.agent}"): usa ${SLAVE_AGENT_KINDS.join(" | ")}.`,
      };
    }
    const agent = agentRaw as SlaveAgentKind;
    // Ogni agente ha i suoi valori di effort: pi è il `thinkingLevel`, agy il `--effort`.
    const allowedEfforts: readonly string[] = agent === "agy" ? AGY_EFFORTS : SLAVE_EFFORTS;
    const effortRaw = (params.effort ?? DEFAULT_SLAVE_EFFORT).trim().toLowerCase();
    if (!allowedEfforts.includes(effortRaw)) {
      return {
        ok: false,
        text: `Effort non valido ("${params.effort}") per lo slave ${agent}: usa ${allowedEfforts.join(" | ")} (default ${DEFAULT_SLAVE_EFFORT}).`,
      };
    }
    const effort = effortRaw as SlaveEffort;
    const brief = (params.brief ?? "").trim();
    if (!brief) {
      return {
        ok: false,
        text: "Brief mancante: scrivi in `brief` cosa deve fare lo slave (obiettivo, risorse, cosa restituire).",
      };
    }

    // Lo slave pi eredita l'agente del master (stessi tool); lo slave agy è solo un
    // processo: non ha bisogno né dell'agente né di un provider che apra sessioni.
    let masterAgent: (BackendAgentDefinition & { toolNames?: string[] }) | undefined;
    if (agent === "pi") {
      const appDef = this.getApp(master.appId);
      masterAgent = appDef?.agents[master.agentId] as
        | (BackendAgentDefinition & { toolNames?: string[] })
        | undefined;
      if (!masterAgent) {
        return {
          ok: false,
          text: `Agente master "${master.appId}/${master.agentId}" non trovato: impossibile spawnare uno slave.`,
        };
      }
      if (typeof this.sessionHost.openSubagentSession !== "function") {
        return {
          ok: false,
          text: "Il provider attivo non sa aprire sessioni slave: spawn non disponibile.",
        };
      }
    }

    const active = this.activeRuns(state);
    if (active.length >= this.maxSlaves) {
      return {
        ok: false,
        text: [
          `Limite raggiunto: ${active.length} slave già al lavoro (massimo ${this.maxSlaves} in parallelo).`,
          "Aspetta che finiscano (slave_wait) oppure liberane uno con slave_release(nome):",
          ...active.map((run) => `- ${run.name} (${run.state}, run ${run.runId})`),
        ].join("\n"),
      };
    }

    const runId = crypto.randomUUID();
    const workspaceDir = ensureWorkspace(this.workspaceKeyFor(master), this.dataDir);
    const briefRelPath = `${SLAVES_SUBDIR}/${runId}.brief.md`;
    const reportRelPath = `${SLAVES_SUBDIR}/${runId}.md`;
    let briefPath: string;
    let reportPath: string;
    try {
      fs.mkdirSync(slavesDirFor(workspaceDir), { recursive: true });
      briefPath = slaveBriefPath(workspaceDir, runId);
      reportPath = slaveReportPath(workspaceDir, runId);
      const briefContent =
        agent === "agy"
          ? renderAgyBriefFile({ name, runId, brief, reportRelPath })
          : renderBriefFile({ name, runId, brief, reportRelPath });
      fs.writeFileSync(briefPath, briefContent, "utf8");
    } catch (err) {
      return {
        ok: false,
        text: `Impossibile scrivere il brief dello slave nel workspace: ${errorMessage(err)}`,
      };
    }

    if (agent === "agy") {
      return await this.startAgyRun({
        state,
        master,
        name,
        runId,
        effort: effort as AgySlaveEffort,
        workspaceDir,
        briefPath,
        reportPath,
        briefRelPath,
        reportRelPath,
      });
    }

    // L'attesa del master nello store `waits` (ticket 154): una riga per slave al lavoro,
    // chiusa da `done`/`ask` (risveglio) o da `release`. Se il tetto delle attese è pieno o
    // la chat non c'è (tool invocato fuori da una chat), lo slave parte lo stesso: il
    // risveglio poggia sulla coda della chat, non sulla riga.
    let waitId: string | null = null;
    try {
      const openedWait = openWait(this.db, {
        id: crypto.randomUUID(),
        userId: master.userId,
        appId: master.appId,
        agentId: master.agentId,
        chatId: master.chatId,
        openedTurnId: master.turnId ?? "",
        note: `slave ${name} al lavoro in background`,
        routineId: null,
        now: this.now(),
      });
      if (openedWait.ok) waitId = openedWait.wait.id;
    } catch {
      waitId = null;
    }

    const run: SlaveRun = {
      runId,
      name,
      masterKey: masterKeyOf(master),
      master: { ...master },
      agent: "pi",
      effort,
      state: "running",
      outcome: null,
      summary: null,
      question: null,
      lastProgress: null,
      briefPath,
      reportPath,
      briefRelPath,
      reportRelPath,
      waitId,
      createdAt: this.now().getTime(),
      finishedAt: null,
      opened: null,
      turnInFlight: false,
      pendingPrompts: [renderSlavePrompt({
        name,
        runId,
        briefRelPath,
        reportRelPath,
      }, brief)],
      usageRecorded: false,
      lastWakeError: null,
    };
    state.runs.set(name, run);
    // Il nome rilasciato si può riusare: l'archivio del vecchio run resta sul disco (report).
    state.released.delete(name);

    void this.startRun(run, masterAgent!);

    return {
      ok: true,
      runId,
      name,
      text: [
        `Slave "${name}" avviato in background (run ${run.runId}, agent pi, effort ${effort}).`,
        `Brief: \`${run.briefRelPath}\` — report: \`${run.reportRelPath}\`.`,
        "Il tuo turno può chiudere: quando lo slave finisce (o ti fa una domanda) riceverai un messaggio qui in chat.",
        `Puoi controllare con slave_show("${name}"), slave_check(), slave_wait("${name}", timeout_ms).`,
      ].join("\n"),
    };
  }

  /**
   * Avvia uno slave **agy** (ticket 217): risolve il binario, lancia `agy --effort <e> -p …`
   * nel workspace (cwd = workspace), aspetta che il processo sia davvero partito — se `agy`
   * manca o non parte lo spawn **fallisce** con un errore chiaro — e registra il run. Il
   * resto del protocollo è lo stesso dello slave pi: report su disco, risveglio del master.
   */
  private async startAgyRun(params: {
    state: MasterState;
    master: MasterRef;
    name: string;
    runId: string;
    effort: AgySlaveEffort;
    workspaceDir: string;
    briefPath: string;
    reportPath: string;
    briefRelPath: string;
    reportRelPath: string;
  }): Promise<SpawnResult> {
    const { state, master, name, runId, effort } = params;
    const binary = resolveAgyBinary(this.agyBin);
    if (!binary) {
      this.removeBriefQuietly(params.briefPath);
      const searched = this.agyBin ?? process.env.AGY_BIN ?? "agy";
      return {
        ok: false,
        text: [
          `CLI \`agy\` non trovato (cercato "${searched}"): lo slave agy non è partito.`,
          "Installa il CLI Antigravity e fai login con l'abbonamento (oppure indica il percorso del binario con AGY_BIN).",
          'Nel frattempo puoi usare agent "pi".',
        ].join(" "),
      };
    }

    const args = buildAgyArgs({
      effort,
      prompt: agyBootstrapPrompt({
        briefRelPath: params.briefRelPath,
        reportRelPath: params.reportRelPath,
      }),
    });
    let child: ChildProcess;
    try {
      child = this.agyLauncher(binary, args, { cwd: params.workspaceDir });
    } catch (err) {
      this.removeBriefQuietly(params.briefPath);
      return {
        ok: false,
        text: `Impossibile avviare \`agy\` (${binary}): ${errorMessage(err)}. Lo slave non è partito.`,
      };
    }

    // L'output si accumula da subito (col cap): i primi byte possono arrivare prima dello
    // `spawn` event, e un processo che parte e muore subito non deve perderli.
    const agy: AgyRunState = {
      child,
      pid: child.pid ?? null,
      exited: false,
      exitCode: null,
      exitSignal: null,
      output: "",
      outputTruncated: false,
      timer: null,
    };
    const appendOutput = (chunk: Buffer | string): void => {
      if (agy.outputTruncated) return;
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const budget = this.maxAgyOutputBytes - Buffer.byteLength(agy.output, "utf8");
      if (budget <= 0) {
        agy.outputTruncated = true;
        return;
      }
      const incoming = Buffer.from(text, "utf8");
      if (incoming.byteLength > budget) {
        agy.output += incoming.subarray(0, budget).toString("utf8").replace(/\uFFFD+$/u, "");
        agy.outputTruncated = true;
        return;
      }
      agy.output += text;
    };
    child.stdout?.on("data", appendOutput);
    child.stderr?.on("data", appendOutput);

    const started = await waitForAgySpawn(child);
    if (!started.ok) {
      this.removeBriefQuietly(params.briefPath);
      return {
        ok: false,
        text: `Impossibile avviare \`agy\` (${binary}): ${started.error}. Lo slave non è partito.`,
      };
    }
    agy.pid = child.pid ?? agy.pid;

    let waitId: string | null = null;
    try {
      const openedWait = openWait(this.db, {
        id: crypto.randomUUID(),
        userId: master.userId,
        appId: master.appId,
        agentId: master.agentId,
        chatId: master.chatId,
        openedTurnId: master.turnId ?? "",
        note: `slave ${name} al lavoro in background`,
        routineId: null,
        now: this.now(),
      });
      if (openedWait.ok) waitId = openedWait.wait.id;
    } catch {
      waitId = null;
    }

    const run: SlaveRun = {
      runId,
      name,
      masterKey: masterKeyOf(master),
      master: { ...master },
      agent: "agy",
      effort,
      state: "running",
      outcome: null,
      summary: null,
      question: null,
      lastProgress: null,
      briefPath: params.briefPath,
      reportPath: params.reportPath,
      briefRelPath: params.briefRelPath,
      reportRelPath: params.reportRelPath,
      waitId,
      createdAt: this.now().getTime(),
      finishedAt: null,
      opened: null,
      turnInFlight: false,
      pendingPrompts: [],
      usageRecorded: false,
      lastWakeError: null,
      agy,
    };
    state.runs.set(name, run);
    state.released.delete(name);
    this.armAgyRun(run);

    return {
      ok: true,
      runId,
      name,
      text: [
        `Slave "${name}" avviato in background (run ${run.runId}, agent agy, effort ${effort}).`,
        `Brief: \`${run.briefRelPath}\` — report: \`${run.reportRelPath}\`.`,
        "Il tuo turno può chiudere: quando lo slave agy finisce (con il report scritto) riceverai un messaggio qui in chat.",
        `Puoi controllare con slave_show("${name}"), slave_check(), slave_wait("${name}", timeout_ms).`,
      ].join("\n"),
    };
  }

  /**
   * Aggancia il processo agy al run: uscita → report letto → `finishRun` (che risveglia il
   * master come per lo slave pi); timeout → il gruppo si chiude e il run chiude `failed`.
   * Un'agy che esce senza report è `failed` (come lo slave pi che chiude senza slave_done).
   */
  private armAgyRun(run: SlaveRun): void {
    const agy = run.agy;
    if (!agy) return;
    const child = agy.child;

    const timeoutMs = this.agyTimeoutMs;
    agy.timer = setTimeout(() => {
      agy.timer = null;
      if (!isActiveState(run.state)) return;
      const excerpt = agyOutputExcerpt(agy.output, "timeout");
      this.finishRun(
        run,
        "failed",
        `Timeout: lo slave agy non ha chiuso entro ${formatSlaveDuration(timeoutMs)} (processo interrotto).`,
        { fallbackReport: excerpt },
      );
    }, timeoutMs);
    agy.timer.unref?.();

    child.once("error", (err: Error) => {
      if (!isActiveState(run.state)) return;
      this.finishRun(run, "failed", `Errore del processo agy: ${errorMessage(err)}`, {
        fallbackReport: agyOutputExcerpt(agy.output, "errore"),
      });
    });

    child.once("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      agy.exited = true;
      agy.exitCode = code;
      agy.exitSignal = signal;
      if (agy.timer) {
        clearTimeout(agy.timer);
        agy.timer = null;
      }
      // Rilasciato, gia` chiuso dal timeout o dal master: l'uscita non aggiunge nulla.
      if (!isActiveState(run.state)) return;
      const report = this.readReport(run);
      if (report.trim().length > 0) {
        const verdict = parseAgyReport(report);
        this.finishRun(run, verdict.outcome, verdict.summary, {});
        return;
      }
      const exitInfo =
        code !== null
          ? `exit ${code}`
          : signal
            ? `segnale ${signal}`
            : "esito sconosciuto";
      this.finishRun(
        run,
        "failed",
        `Lo slave agy ha chiuso senza scrivere il report (${exitInfo}).`,
        { fallbackReport: agyOutputExcerpt(agy.output, exitInfo) },
      );
    });
  }

  /** Chiude il processo agy (se ancora vivo) e spegne il timer del timeout. */
  private stopAgy(run: SlaveRun, options: { kill?: boolean } = {}): void {
    const agy = run.agy;
    if (!agy) return;
    if (agy.timer) {
      clearTimeout(agy.timer);
      agy.timer = null;
    }
    if (options.kill !== false && !agy.exited && agy.pid) {
      void endProcessGroup(agy.pid).catch(() => {});
    }
  }

  private removeBriefQuietly(briefPath: string): void {
    try {
      fs.rmSync(briefPath, { force: true });
    } catch {
      // Il brief orfano non è un problema: lo spawn è già fallito.
    }
  }

  check(master: MasterRef): string {
    const state = this.stateFor(master);
    const messages = state.mailbox.splice(0, state.mailbox.length);
    for (const message of messages) this.retireWake(message);
    if (messages.length === 0) {
      const active = this.activeRuns(state);
      return active.length > 0
        ? `Mailbox vuota. Slave al lavoro: ${active.map((run) => `${run.name} (${run.state})`).join(", ")}.`
        : "Mailbox vuota: nessun messaggio dagli slave.";
    }
    return [
      `${messages.length} messaggi dagli slave:`,
      ...messages.map(mailboxLine),
    ].join("\n");
  }

  async wait(master: MasterRef, params: WaitParams): Promise<string> {
    const state = this.stateFor(master);
    const all = params.all === true || !params.name;
    const name = params.name?.trim();
    if (!all) {
      if (!state.runs.has(name!) && !state.released.has(name!)) {
        return `Slave "${name}" non trovato.${this.activeSuffix(state)}`;
      }
    }
    const matches = (message: SlaveMailboxMessage): boolean =>
      all || message.name === name;

    // C'è già un messaggio non letto per il target: non si blocca per un evento passato.
    const pending = state.mailbox.find(matches);
    if (pending) {
      this.retireWake(pending);
      return `${mailboxLine(pending)}\n(messaggio in mailbox: slave_check per drenarla)`;
    }

    if (!all) {
      const run = state.runs.get(name!) ?? state.released.get(name!)!;
      if (!isActiveState(run.state)) {
        return `Slave "${run.name}": ${run.state}${run.outcome ? ` (${run.outcome})` : ""} — nessun messaggio nuovo in mailbox.`;
      }
    } else {
      const runs = [...state.runs.values()];
      if (runs.length > 0 && this.activeRuns(state).length === 0) {
        return `Nessuno slave al lavoro: ${runs.map((run) => `${run.name}=${run.state}`).join(", ")}. (slave_check per la mailbox)`;
      }
    }

    const rawTimeout = params.timeoutMs;
    const timeoutMs =
      typeof rawTimeout === "number" && Number.isFinite(rawTimeout) && rawTimeout > 0
        ? Math.min(Math.floor(rawTimeout), MAX_SLAVE_WAIT_MS)
        : DEFAULT_SLAVE_WAIT_MS;

    return await new Promise<string>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const waiter: SlaveWaiter = {
        names: all ? null : new Set([name!]),
        resolve: (message) => {
          this.retireWake(message);
          finish(`${mailboxLine(message)}\n(messaggio in mailbox: slave_check per drenarla)`);
        },
      };
      const finish = (text: string): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        const index = state.waiters.indexOf(waiter);
        if (index >= 0) state.waiters.splice(index, 1);
        resolve(text);
      };
      timer = setTimeout(() => {
        const active = this.activeRuns(state);
        const waited =
          timeoutMs >= 1000
            ? `${(timeoutMs / 1000).toFixed(timeoutMs % 1000 === 0 ? 0 : 1)}s`
            : `${timeoutMs}ms`;
        finish(
          [
            `Nessun evento dagli slave entro ${waited}.`,
            active.length > 0
              ? `Ancora al lavoro: ${active.map((run) => `${run.name} (${run.state})`).join(", ")}.`
              : "Nessuno slave al lavoro.",
          ].join(" "),
        );
      }, timeoutMs);
      timer.unref?.();
      state.waiters.push(waiter);
    });
  }

  show(master: MasterRef, name: string): string {
    const state = this.stateFor(master);
    const run = state.runs.get(name) ?? state.released.get(name);
    if (!run) return `Slave "${name}" non trovato.${this.activeSuffix(state)}`;
    const report = this.readReport(run);
    return [
      `Slave "${run.name}" — run ${run.runId} (agent ${run.agent}, effort ${run.effort})`,
      `stato: ${run.state}${run.outcome ? ` — outcome: ${run.outcome}` : ""}`,
      ...(run.summary ? [`sintesi: ${run.summary}`] : []),
      ...(run.question
        ? [
            `domanda in sospeso: ${run.question.question}${
              run.question.options.length > 0
                ? ` (opzioni: ${run.question.options.join(" | ")})`
                : ""
            }`,
          ]
        : []),
      ...(run.lastProgress ? [`ultimo progresso: ${run.lastProgress}`] : []),
      ...(run.lastWakeError
        ? [`attenzione: risveglio non accodato (${run.lastWakeError}); il messaggio è in mailbox`]
        : []),
      `brief: \`${run.briefRelPath}\` — report: \`${run.reportRelPath}\``,
      "",
      "Report:",
      report || "(report non ancora scritto)",
    ].join("\n");
  }

  answer(master: MasterRef, name: string, text: string): string {
    const state = this.stateFor(master);
    const run = state.runs.get(name) ?? state.released.get(name);
    if (!run) return `Slave "${name}" non trovato.${this.activeSuffix(state)}`;
    if (run.state !== "waiting_answer") {
      return `Lo slave "${name}" non ha una domanda in sospeso (stato: ${run.state}).`;
    }
    const answer = (text ?? "").trim();
    if (!answer) {
      return "Risposta vuota: scrivi in `text` la risposta per lo slave.";
    }
    run.state = "running";
    run.question = null;
    this.queuePrompt(run, renderAnswerPrompt(answer));
    return `Risposta inviata allo slave "${name}": riprende il lavoro in background.`;
  }

  async release(master: MasterRef, name: string): Promise<string> {
    const state = this.stateFor(master);
    const run = state.runs.get(name);
    if (!run) {
      if (state.released.has(name)) return `Slave "${name}" già rilasciato.`;
      return `Slave "${name}" non trovato.${this.activeSuffix(state)}`;
    }
    state.runs.delete(name);
    state.released.set(name, run);
    const wasActive = isActiveState(run.state);
    if (wasActive) {
      run.state = "released";
      run.finishedAt = this.now().getTime();
      this.closeRunWait(run, "closed_by_agent");
    }
    // Slave agy: il processo si chiude (gruppo intero) e il timer si spegne.
    this.stopAgy(run);
    await this.closeSession(run, wasActive);
    return wasActive
      ? `Slave "${name}" rilasciato: sessione interrotta, slot libero. Il report resta in \`${run.reportRelPath}\`.`
      : `Slave "${name}" rilasciato (era ${run.state}). Il report resta in \`${run.reportRelPath}\`.`;
  }

  /** Shutdown: chiude le sessioni e le attese senza svegliare nessuno. */
  disposeAll(): void {
    for (const state of this.masters.values()) {
      for (const run of state.runs.values()) {
        if (isActiveState(run.state)) {
          run.state = "released";
          run.finishedAt = this.now().getTime();
          this.closeRunWait(run, "closed_by_agent");
        }
        this.stopAgy(run);
        void this.closeSession(run, true);
      }
      state.waiters.splice(0);
    }
  }

  // --- worker (chiamati dai tool dello slave) ------------------------------

  progress(run: SlaveRun, message: string): void {
    const text = oneLine(message);
    if (!text) return;
    run.lastProgress = truncateChars(text, MAX_SLAVE_SUMMARY_CHARS);
    this.pushMailbox(run.masterKey, {
      id: crypto.randomUUID(),
      kind: "progress",
      name: run.name,
      runId: run.runId,
      text: run.lastProgress,
      at: this.now().getTime(),
    });
  }

  note(run: SlaveRun, text: string): void {
    const message = text.trim();
    if (!message) return;
    this.pushMailbox(run.masterKey, {
      id: crypto.randomUUID(),
      kind: "note",
      name: run.name,
      runId: run.runId,
      text: truncateChars(message, MAX_SLAVE_SUMMARY_CHARS),
      at: this.now().getTime(),
    });
  }

  ask(run: SlaveRun, question: string, options: string[]): string {
    if (run.state !== "running") {
      return `Non puoi fare domande adesso (stato: ${run.state}).`;
    }
    const clean = question.trim();
    if (!clean) return "Domanda mancante: scrivi in `question` cosa vuoi sapere dal master.";
    const cleanOptions = (options ?? []).map((option) => option.trim()).filter(Boolean);
    run.state = "waiting_answer";
    run.question = { question: clean, options: cleanOptions };
    const message: SlaveMailboxMessage = {
      id: crypto.randomUUID(),
      kind: "ask",
      name: run.name,
      runId: run.runId,
      text: clean,
      options: cleanOptions,
      at: this.now().getTime(),
    };
    this.pushMailbox(run.masterKey, message);
    this.wakeMaster(run, "ask", renderAskWake(run, clean, cleanOptions), message);
    return [
      "Domanda inviata al master (è stato risvegliato).",
      "Fermati e chiudi il turno: quando risponde ti riprenderò con la sua risposta.",
    ].join(" ");
  }

  done(run: SlaveRun, outcome: string, body: string): string {
    if (run.state === "succeeded" || run.state === "failed" || run.state === "released") {
      return `Esito già chiuso (stato: ${run.state}): slave_done si chiama una volta sola.`;
    }
    if (outcome !== "succeeded" && outcome !== "failed") {
      return 'Outcome non valido: usa "succeeded" oppure "failed".';
    }
    const summary = (body ?? "").trim();
    this.finishRun(run, outcome, summary, {});
    return `Report chiuso (${outcome}): il master è stato risvegliato. Puoi fermarti.`;
  }

  // --- costruzione dell'agente slave --------------------------------------

  /**
   * L'agente dello slave: **lo stesso** del master (stessi tool del plugin, stesso
   * workspace/sandbox/skill) tranne i tool slave del master — niente ricorsione — più i
   * quattro tool worker del protocollo. `thinkingLevel` = `effort` (default `low`).
   */
  buildSlaveAgent(
    masterAgent: BackendAgentDefinition & { toolNames?: string[] },
    run: SlaveRun,
  ): BackendAgentDefinition & { toolNames?: string[] } {
    const masterPolicy = masterAgent.policy ?? {};
    const skillsReadWrite = (masterAgent.toolbox?.skills ?? "off") === "readwrite";
    const baseWritable =
      masterPolicy.writableDirs && masterPolicy.writableDirs.length > 0
        ? [...masterPolicy.writableDirs]
        : [...DEFAULT_WRITABLE_DIRS, ...(skillsReadWrite ? ["skills"] : [])];
    // Lo slave scrive il report in `slaves/`: è l'unica area in più rispetto al master.
    const writableDirs = [...new Set([...baseWritable, SLAVES_SUBDIR])];
    const workerTools = createSlaveWorkerTools(run, this);
    const workerToolNames = workerTools.map((tool) => tool.name);

    const slave: BackendAgentDefinition & { toolNames?: string[] } = {
      ...masterAgent,
      thinkingLevel: piEffortFor(run.effort),
      policy: {
        ...masterPolicy,
        // Lo slave non eredita il permesso di delegare: i tool slave non ci sono proprio.
        slaveTools: false,
        writableDirs,
      },
      toolLabels: {
        ...(masterAgent.toolLabels ?? {}),
        ...SLAVE_WORKER_TOOL_LABELS,
      },
      createTools: (ctx: ToolContext): CustomToolDefinition[] => [
        ...masterAgent.createTools(ctx).filter((tool) => !isSlaveMasterTool(tool.name)),
        ...workerTools,
      ],
    };
    if (masterAgent.toolNames) {
      slave.toolNames = [
        ...new Set([
          ...masterAgent.toolNames.filter((name) => !isSlaveMasterTool(name)),
          ...workerToolNames,
        ]),
      ];
    }
    return slave;
  }

  // --- interno -------------------------------------------------------------

  private async startRun(
    run: SlaveRun,
    masterAgent: BackendAgentDefinition & { toolNames?: string[] },
  ): Promise<void> {
    const derived = this.buildSlaveAgent(masterAgent, run);
    const master = run.master;
    const toolCtx: ToolContext = Object.freeze({
      userId: master.userId,
      appId: master.appId,
      agentId: master.agentId,
      chatId: master.chatId,
      turnId: run.runId,
      assistantMessageId: undefined,
      emitHitlProposed: () => {},
    });
    let opened: OpenedSubagentSession;
    try {
      opened = await this.sessionHost.openSubagentSession!({
        userId: master.userId,
        appId: master.appId,
        agent: derived,
        runId: run.runId,
        toolCtx,
        instanceId: this.workspaceKeyFor(master),
      });
    } catch (err) {
      this.finishRun(run, "failed", `Apertura della sessione slave fallita: ${errorMessage(err)}`, {
        fallbackReport: "",
      });
      return;
    }
    run.opened = opened;
    if (run.state !== "running") {
      // Rilasciato o chiuso mentre la sessione si apriva.
      await this.closeSession(run, true);
      return;
    }
    await this.pumpPrompts(run);
  }

  private queuePrompt(run: SlaveRun, prompt: string): void {
    run.pendingPrompts.push(prompt);
    if (run.opened && !run.turnInFlight) void this.pumpPrompts(run);
  }

  private async pumpPrompts(run: SlaveRun): Promise<void> {
    if (run.turnInFlight || !run.opened || run.state !== "running") return;
    const next = run.pendingPrompts.shift();
    if (!next) return;
    await this.runSlaveTurn(run, next);
  }

  private async runSlaveTurn(run: SlaveRun, text: string): Promise<void> {
    const opened = run.opened;
    if (!opened) return;
    run.turnInFlight = true;
    try {
      const outcome = await opened.session.runTurn({ text });
      if (run.state === "running") {
        // Il turno è finito senza `slave_done` e senza `slave_ask`: lo slave ha chiuso
        // senza riportare. Il master non deve restare appeso: si chiude `failed`.
        const fallback = (outcome.partialText ?? opened.session.assistantText() ?? "").trim();
        this.finishRun(run, "failed", "Lo slave ha chiuso il turno senza chiamare slave_done.", {
          fallbackReport: fallback,
        });
      }
    } catch (err) {
      if (run.state === "running" || run.state === "waiting_answer") {
        this.finishRun(run, "failed", `Errore dello slave: ${errorMessage(err)}`, {
          fallbackReport: (opened.session.assistantText() ?? "").trim(),
        });
      }
    } finally {
      run.turnInFlight = false;
      if (run.state === "running") {
        void this.pumpPrompts(run);
      } else if (!isActiveState(run.state)) {
        await this.closeSession(run, false);
      }
    }
  }

  private finishRun(
    run: SlaveRun,
    outcome: SlaveOutcome,
    body: string,
    options: { fallbackReport?: string },
  ): void {
    if (run.state === "succeeded" || run.state === "failed" || run.state === "released") {
      return;
    }
    run.state = outcome;
    run.outcome = outcome;
    run.finishedAt = this.now().getTime();
    run.question = null;
    // Slave agy: timer spento; se il processo e` ancora vivo (timeout) si chiude il gruppo.
    this.stopAgy(run);
    const summary = oneLine(body);
    run.summary = truncateChars(
      summary || `(nessuna sintesi: esito ${outcome})`,
      MAX_SLAVE_SUMMARY_CHARS,
    );

    // Il report è **il canale del risultato**: se lo slave non ha scritto il file, il Core
    // lo scrive dal body (o dal testo finale dell'assistente, come fallback). Sempre col cap.
    try {
      const existing = fs.existsSync(run.reportPath)
        ? fs.readFileSync(run.reportPath, "utf8")
        : "";
      let content =
        existing.trim().length > 0
          ? existing
          : (options.fallbackReport ?? "").trim() || body.trim();
      if (!content.trim()) {
        content = `(nessun report scritto dallo slave; esito: ${outcome})`;
      }
      const capped = capReport(content, this.maxReportBytes).content;
      fs.mkdirSync(path.dirname(run.reportPath), { recursive: true });
      fs.writeFileSync(run.reportPath, capped, "utf8");
    } catch {
      // Disco pieno o permessi: il messaggio di risveglio parte lo stesso.
    }

    const message: SlaveMailboxMessage = {
      id: crypto.randomUUID(),
      kind: "done",
      name: run.name,
      runId: run.runId,
      text: run.summary,
      outcome,
      at: run.finishedAt,
    };
    this.pushMailbox(run.masterKey, message);
    this.wakeMaster(run, "done", renderDoneWake(run), message);
    // Slave one-shot: dopo il `done` la sessione non serve più (abort + dispose).
    void this.closeSession(run, true);
  }

  private closeRunWait(run: SlaveRun, reason: "woken" | "closed_by_agent"): void {
    if (!run.waitId) return;
    try {
      closeWait(this.db, { id: run.waitId, reason, now: this.now() });
    } catch {
      // DB chiuso: la riga resta, non è un errore del protocollo.
    }
    run.waitId = null;
  }

  private wakeMaster(
    run: SlaveRun,
    kind: "done" | "ask",
    text: string,
    message: SlaveMailboxMessage,
  ): void {
    const clientMessageId = `slave:${run.runId}:${kind}:${message.id}`;
    const result = wakeWaitWithMessage(
      {
        db: this.db,
        sessionHost: this.sessionHost,
        getApp: this.getApp,
        dataDir: this.dataDir,
        now: this.now,
      },
      {
        waitId: run.waitId,
        userId: run.master.userId,
        appId: run.master.appId,
        agentId: run.master.agentId,
        chatId: run.master.chatId,
        text,
        clientMessageId,
      },
    );
    if (result.ok) {
      message.wake = { chatId: run.master.chatId, clientMessageId };
    }
    run.waitId = null;
    run.lastWakeError = result.ok ? null : result.reason;
  }

  /**
   * Un messaggio consegnato **dentro** il turno del master (slave_check / slave_wait) non
   * deve poi far partire il turno di risveglio che era stato accodato: si ritira dalla coda
   * se è ancora in attesa (se è già partito, il turno esiste e resta).
   */
  private retireWake(message: SlaveMailboxMessage): void {
    const wake = message.wake;
    if (!wake) return;
    message.wake = undefined;
    try {
      deleteQueuedByClientMessageId(this.db, {
        chatId: wake.chatId,
        clientMessageId: wake.clientMessageId,
      });
    } catch {
      // Coda o DB in chiusura: il risveglio resta, non è un errore del protocollo.
    }
  }

  private pushMailbox(masterKey: string, message: SlaveMailboxMessage): void {
    const state = this.masters.get(masterKey);
    if (!state) return;
    state.mailbox.push(message);
    if (state.mailbox.length > MAX_MAILBOX_MESSAGES) {
      state.mailbox.splice(0, state.mailbox.length - MAX_MAILBOX_MESSAGES);
    }
    for (const waiter of [...state.waiters]) {
      if (waiter.names === null || waiter.names.has(message.name)) {
        waiter.resolve(message);
      }
    }
  }

  private recordUsage(run: SlaveRun, measure: OpenedSubagentSession["measure"]): void {
    if (run.usageRecorded) return;
    run.usageRecorded = true;
    try {
      const line = measure.finish(
        {
          status: run.outcome === "failed" ? "failed" : "completed",
          errorCode: null,
          elapsedMs: Math.max(0, this.now().getTime() - run.createdAt),
        },
        () => {},
      );
      recordModelUsage(
        {
          kind: "subagent",
          runId: run.runId,
          name: run.name,
          appId: run.master.appId,
          agentId: run.master.agentId,
          provider: "pi",
          outcome: run.outcome ?? run.state,
          requests: line.requests,
          tokens: line.tokens,
          turnMs: line.turnMs,
          ms: line.elapsedMs,
        },
        this.writeUsage,
      );
    } catch {
      // La contabilità non deve mai far fallire uno slave.
    }
  }

  private closeSession(run: SlaveRun, abort: boolean): Promise<void> {
    const opened = run.opened;
    run.opened = null;
    if (!opened) return Promise.resolve();
    if (!abort) {
      opened.release();
      this.recordUsage(run, opened.measure);
      return Promise.resolve();
    }
    return (async () => {
      try {
        await opened.session.abort();
      } catch {
        // sessione già chiusa o mai partita
      } finally {
        opened.release();
        this.recordUsage(run, opened.measure);
      }
    })();
  }

  private readReport(run: SlaveRun): string {
    try {
      if (!fs.existsSync(run.reportPath)) return "";
      const raw = fs.readFileSync(run.reportPath, "utf8");
      return capReport(raw, this.maxReportBytes).content;
    } catch {
      return "";
    }
  }

  private activeSuffix(state: MasterState): string {
    const active = this.activeRuns(state);
    if (active.length === 0) {
      const known = [...state.runs.keys()];
      return known.length > 0 ? ` Slave conosciuti: ${known.join(", ")}.` : "";
    }
    return ` Slave attivi: ${active.map((run) => run.name).join(", ")}.`;
  }
}

