import fs from "node:fs";
import path from "node:path";
import type { BackendAgentDefinition } from "../registry/types";

/**
 * La superficie dei tool di un agente, in un solo oggetto **dichiarativo** (ticket 130).
 *
 * Prima di questo modulo il confinamento era sparso: `isInsideWorkspace` in tre tool, un
 * `allowSkillsWrite` booleano, nessun limite di dimensione, e i symlink non risolti (un
 * `ln -s /app/data/pi-home/auth.json notes/leak.txt` dentro il workspace passava il
 * controllo di prefisso). Qui la policy è *fail-closed*: quel che non è dichiarato
 * scrivibile non lo è, e ogni path viene confrontato **dopo** `realpath`.
 */

/**
 * Tetto per singola `write`: 5 MB. Un agente che riempie il disco in una chiamata sola
 * non deve essere possibile. Oltre la soglia la scrittura è **rifiutata**, mai troncata
 * (un file mutilato in silenzio è peggio di un errore).
 */
export const DEFAULT_MAX_WRITE_BYTES = 5 * 1024 * 1024;

/** Aree scrivibili di default: la zona di lavoro, non le istruzioni né l'inbox. */
export const DEFAULT_WRITABLE_DIRS = ["notes", "scripts", "out"] as const;

/**
 * Aree sempre in sola lettura salvo dichiarazione esplicita: `inbox/` sono i file
 * dell'utente, l'agente li legge e semmai consegna una copia altrove.
 */
export const DEFAULT_DENIED_WRITE_DIRS = ["inbox"] as const;

export type SkillsMode = "readwrite" | "readonly" | "off";

/** Quello che un agente (o un plugin) può dichiarare: tutto opzionale, tutto additivo. */
export interface AgentToolPolicySpec {
  /** Aree scrivibili relative al workspace. Default: `notes/`, `scripts/`, `out/`. */
  writableDirs?: readonly string[];
  /** Aree vietate in scrittura. `inbox/` c'è sempre; `skills/` se il toolbox non è readwrite. */
  deniedWriteDirs?: readonly string[];
  /** Byte massimi per singola `write`. Default `DEFAULT_MAX_WRITE_BYTES`. */
  maxWriteBytes?: number;
  /** Tool di dominio che mutano stato: devono passare da HITL, mai scrivere di nascosto. */
  hitlToolNames?: readonly string[];
  /**
   * Tool degli slave in background (ticket 216): delegare è un permesso **per-agente**,
   * mai un default. Chi non lo dichiara non li vede proprio.
   */
  slaveTools?: boolean;
  /**
   * Accesso al web (ticket 212): `false` esclude i tool dell'estensione `pi-web-access`
   * per questo agente. Default: attivi per ogni agente con workspace.
   */
  webAccess?: boolean;
}

/**
 * I tool che l'estensione `pi-web-access` registra nelle sessioni Pi (nomi di default,
 * nessun `toolNames` override). Stanno nella policy come i tool del core: un agente con
 * workspace li eredita senza dichiararli, e può escluderli con `policy.webAccess: false`.
 */
export const WEB_ACCESS_TOOL_NAMES = [
  "web_search",
  "source_check",
  "fetch_content",
  "get_search_content",
] as const;

/** La policy risolta per un agente: è questa che i tool applicano e la diagnostica espone. */
export interface ResolvedToolPolicy {
  agentId: string;
  workspaceEnabled: boolean;
  sandboxBashEnabled: boolean;
  skillsMode: SkillsMode;
  coreToolNames: readonly string[];
  /** Tool dell'estensione `pi-web-access` (accesso al web). */
  webToolNames: readonly string[];
  pluginToolNames: readonly string[];
  allowedToolNames: readonly string[];
  writableDirs: readonly string[];
  deniedWriteDirs: readonly string[];
  maxWriteBytes: number;
  hitlToolNames: readonly string[];
  /** `true` se l'agente dichiara i tool degli slave (`policy.slaveTools`). */
  slaveTools: boolean;
}

/** Violazione della policy: un rifiuto esplicito, non un errore generico di I/O. */
export class ToolPolicyViolationError extends Error {
  readonly code = "TOOL_POLICY_VIOLATION" as const;

  constructor(message: string) {
    super(message);
    this.name = "ToolPolicyViolationError";
  }
}

/** `realpath` se il path esiste, altrimenti il path risolto così com'è. */
function realpathOrSelf(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/**
 * Il path reale del primo antenato che esiste su disco, con la coda di segmenti ancora
 * inesistenti riattaccata: `realpathSync` di un path mancante lancia, e una `write` su un
 * file nuovo è normalissima.
 */
export function realPathOfNearestExisting(target: string): string {
  let probe = path.resolve(target);
  const tail: string[] = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  const realBase = fs.existsSync(probe) ? realpathOrSelf(probe) : probe;
  return path.resolve(realBase, ...tail);
}

/**
 * Il vero guardiano: risolve **tutti** i symlink del target (o dell'antenato esistente più
 * vicino) e pretende che il risultato stia dentro `realpath(rootDir)`.
 *
 * `isInsideWorkspace` resta utile come primo filtro testuale, ma da solo è fail-open: un
 * link dentro il workspace verso `/etc/passwd` passa il confronto di prefisso. Qui no.
 */
export function assertRealPathUnder(rootDir: string, targetPath: string): string {
  if (typeof targetPath !== "string" || targetPath.trim().length === 0) {
    throw new ToolPolicyViolationError(
      "Accesso negato: percorso mancante o vuoto.",
    );
  }
  const realRoot = realpathOrSelf(rootDir);
  const resolvedTarget = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(realRoot, targetPath);
  const realTarget = realPathOfNearestExisting(resolvedTarget);
  const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;

  if (realTarget !== realRoot && !realTarget.startsWith(prefix)) {
    throw new ToolPolicyViolationError(
      `Accesso negato: il percorso reale "${targetPath}" esce dal confine consentito (un symlink porta fuori dal workspace?).`,
    );
  }
  return realTarget;
}

/** Come `assertRealPathUnder`, ma risponde invece di lanciare. */
export function isRealPathUnder(rootDir: string, targetPath: string): boolean {
  try {
    assertRealPathUnder(rootDir, targetPath);
    return true;
  } catch {
    return false;
  }
}

/** La prima cartella del path **reale**, relativa al workspace (`""` = radice). */
export function topWorkspaceArea(workspaceDir: string, realTarget: string): string {
  const relative = path.relative(realpathOrSelf(workspaceDir), realTarget);
  const parts = relative.split(path.sep).filter(Boolean);
  return parts[0] ?? "";
}

function normalizeAreas(areas: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const area of areas ?? []) {
    const clean = String(area).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
    if (!clean || clean === "." || clean.includes("..")) continue;
    if (!out.includes(clean)) out.push(clean);
  }
  return out;
}

function normalizeMaxWriteBytes(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_WRITE_BYTES;
  if (!Number.isFinite(value) || value < 1) return DEFAULT_MAX_WRITE_BYTES;
  return Math.floor(value);
}

/**
 * Default fail-closed quando nessuno dichiara niente: le tre aree di lavoro, `inbox/`
 * vietata, `skills/` scrivibile solo se il toolbox lo consente (ticket 140: `file-editor`
 * resta `readwrite`).
 */
export function defaultToolPolicy(params: {
  agentId: string;
  allowSkillsWrite?: boolean;
}): ResolvedToolPolicy {
  const allowSkillsWrite = params.allowSkillsWrite === true;
  const writableDirs = allowSkillsWrite
    ? [...DEFAULT_WRITABLE_DIRS, "skills"]
    : [...DEFAULT_WRITABLE_DIRS];
  const deniedWriteDirs = allowSkillsWrite
    ? [...DEFAULT_DENIED_WRITE_DIRS]
    : [...DEFAULT_DENIED_WRITE_DIRS, "skills"];

  return {
    agentId: params.agentId,
    workspaceEnabled: true,
    sandboxBashEnabled: false,
    skillsMode: allowSkillsWrite ? "readwrite" : "readonly",
    coreToolNames: [],
    webToolNames: [],
    pluginToolNames: [],
    allowedToolNames: [],
    writableDirs,
    deniedWriteDirs,
    maxWriteBytes: DEFAULT_MAX_WRITE_BYTES,
    hitlToolNames: [],
    slaveTools: false,
  };
}

/** I tool del core che la policy conosce; un nome sconosciuto resta fuori (fail-closed). */
export const CORE_WORKSPACE_TOOLS = [
  "read",
  "write",
  "move_file",
  "delete_file",
  "deliver_file",
  "save_artifact",
  "bash",
] as const;

/**
 * I tool degli slave del master (ticket 216): delegare in background è un permesso del
 * Core, dichiarato per-agente da `policy.slaveTools` (vedi `slaves/tools.ts`).
 */
export const CORE_SLAVE_TOOLS = [
  "slave_spawn",
  "slave_check",
  "slave_wait",
  "slave_show",
  "slave_answer",
  "slave_release",
] as const;

/**
 * Resolve la policy di un agente. Non filtra i tool che il session host costruisce (quella
 * è una decisione del toolbox, ticket precedenti): rende espliciti e verificabili i
 * confini che i tool applicano a ogni chiamata, e li espone alla diagnostica.
 */
export function resolveAgentToolPolicy(params: {
  agent: BackendAgentDefinition & { policy?: AgentToolPolicySpec };
  coreToolNames?: readonly string[];
  pluginToolNames?: readonly string[];
  bashGloballyEnabled?: boolean;
  /**
   * `false` se l'estensione `pi-web-access` non è disponibile in questo processo (non
   * installata): i tool del web restano fuori dalla policy invece di rompere le sessioni.
   */
  webAccessAvailable?: boolean;
}): ResolvedToolPolicy {
  const toolbox = params.agent.toolbox ?? {};
  const workspaceEnabled = toolbox.workspace === true;
  const skillsMode: SkillsMode = toolbox.skills ?? "off";
  const sandboxBashEnabled =
    workspaceEnabled &&
    toolbox.sandbox === true &&
    params.bashGloballyEnabled !== false;

  const spec = params.agent.policy ?? {};
  const denied = normalizeAreas(spec.deniedWriteDirs);
  for (const area of DEFAULT_DENIED_WRITE_DIRS) {
    if (!denied.includes(area)) denied.push(area);
  }
  if (skillsMode !== "readwrite" && !denied.includes("skills")) {
    denied.push("skills");
  }

  const declared = normalizeAreas(spec.writableDirs);
  const writable = (declared.length > 0
    ? declared
    : skillsMode === "readwrite"
      ? [...DEFAULT_WRITABLE_DIRS, "skills"]
      : [...DEFAULT_WRITABLE_DIRS]
  ).filter((area) => !denied.includes(area));

  const slaveTools = spec.slaveTools === true;
  const coreToolNames = [
    ...new Set([
      ...(params.coreToolNames ?? []),
      ...(slaveTools ? [...CORE_SLAVE_TOOLS] : []),
    ]),
  ];
  const pluginToolNames = params.pluginToolNames ?? [];
  // Accesso al web (ticket 212): per ogni agente con workspace, salvo opt-out esplicito
  // dell'agente o estensione non installata. Senza workspace non ci sono sessioni con
  // file/skill, e i tool del web non aggiungono nulla a un agente di sola chat.
  const webToolNames =
    workspaceEnabled &&
    spec.webAccess !== false &&
    params.webAccessAvailable !== false
      ? [...WEB_ACCESS_TOOL_NAMES]
      : [];

  return {
    agentId: params.agent.id,
    workspaceEnabled,
    sandboxBashEnabled,
    skillsMode,
    coreToolNames,
    webToolNames,
    pluginToolNames: [...pluginToolNames],
    allowedToolNames: [
      ...new Set([...pluginToolNames, ...webToolNames, ...coreToolNames]),
    ],
    writableDirs: writable,
    deniedWriteDirs: denied,
    maxWriteBytes: normalizeMaxWriteBytes(spec.maxWriteBytes),
    hitlToolNames: [...(spec.hitlToolNames ?? [])],
    slaveTools,
  };
}

/** Frase pronta per il modello (descrizione del tool, prompt): le aree, senza sorprese. */
export function describeWritableAreas(policy: ResolvedToolPolicy): string {
  const areas = policy.writableDirs.length
    ? policy.writableDirs.map((area) => `\`${area}/\``).join(", ")
    : "nessuna";
  const denied = policy.deniedWriteDirs.length
    ? ` In sola lettura: ${policy.deniedWriteDirs.map((area) => `\`${area}/\``).join(", ")}.`
    : "";
  const megabytes = policy.maxWriteBytes / (1024 * 1024);
  const limit = Number.isInteger(megabytes)
    ? `${megabytes} MB`
    : `${Math.round(policy.maxWriteBytes / 1024)} KB`;
  return `Scrivi solo in ${areas}; massimo ${limit} per singola scrittura (oltre, la scrittura viene rifiutata, non troncata).${denied}`;
}

/**
 * Il guardiano completo di una scrittura: dimensione, confinamento reale (symlink) e aree.
 * Restituisce il path **reale** su cui scrivere, così la `write` non riattraversa i link.
 */
export function guardWorkspaceWrite(params: {
  policy: ResolvedToolPolicy;
  workspaceDir: string;
  targetPath: string;
  contentBytes?: number;
  /** Etichetta per l'errore ("scrittura", "consegna"). */
  label?: string;
}): string {
  const label = params.label ?? "Scrittura";
  const bytes = params.contentBytes;
  if (typeof bytes === "number" && bytes > params.policy.maxWriteBytes) {
    throw new ToolPolicyViolationError(
      `${label} rifiutata: ${bytes} byte superano il limite di ${params.policy.maxWriteBytes} byte per singola scrittura.`,
    );
  }

  const realTarget = assertRealPathUnder(params.workspaceDir, params.targetPath);
  const area = topWorkspaceArea(params.workspaceDir, realTarget);

  if (area && params.policy.deniedWriteDirs.includes(area)) {
    throw new ToolPolicyViolationError(
      `${label} rifiutata: "${area}/" è in sola lettura per l'agente "${params.policy.agentId}" (sono file dell'utente o istruzioni blindate).`,
    );
  }
  if (params.policy.writableDirs.length > 0 && !params.policy.writableDirs.includes(area)) {
    const allowed = params.policy.writableDirs.map((dir) => `${dir}/`).join(", ");
    throw new ToolPolicyViolationError(
      `${label} rifiutata: consentita solo in [${allowed}] (ricevuto "${area ? `${area}/` : "/"}").`,
    );
  }
  return realTarget;
}
