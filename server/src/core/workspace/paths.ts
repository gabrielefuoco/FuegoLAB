import fs from "node:fs";
import path from "node:path";
import { getDataDir, safeResolveUnder } from "../pi/paths";

/**
 * Il workspace di un agente: la sua casa. Note, script, output, skill.
 *
 * Sta su disco e non in un database: sono file, li legge il modello e li legge l'utente.
 * Lo stesso volume è montato nel sandbox (`/work`), quindi ciò che l'agente produce con
 * un comando è immediatamente visibile all'app — e scaricabile — senza copiare nulla.
 */
/**
 * Cartelle che ogni workspace ha sempre: `inbox` è dove arrivano i file dell'utente,
 * `out` dove l'agente consegna. Esistono anche vuote, così il pannello File ha una mappa.
 */
export const WORKSPACE_SUBDIRS = ["inbox", "notes", "scripts", "out", "skills"] as const;

/**
 * La cartella degli slave in background (ticket 216): `slaves/`. Contiene il **brief**
 * (`<runId>.brief.md`) e il **report** (`<runId>.md`) di ogni run. Non è in
 * `WORKSPACE_SUBDIRS`: esiste solo quando un master spawna uno slave.
 */
export const SLAVES_SUBDIR = "slaves";

export function slavesDirFor(workspaceDir: string): string {
  return path.join(path.resolve(workspaceDir), SLAVES_SUBDIR);
}

/** `<workspace>/slaves/<runId>.brief.md` — il brief scritto dal Core, validato come segmento. */
export function slaveBriefPath(workspaceDir: string, runId: string): string {
  return safeResolveUnder(workspaceDir, SLAVES_SUBDIR, `${runId}.brief.md`);
}

/** `<workspace>/slaves/<runId>.md` — il report dello slave, il canale del risultato. */
export function slaveReportPath(workspaceDir: string, runId: string): string {
  return safeResolveUnder(workspaceDir, SLAVES_SUBDIR, `${runId}.md`);
}

export function workspacesRootDir(dataDir?: string): string {
  return safeResolveUnder(getDataDir(dataDir), "workspaces");
}

/** `<DATA_DIR>/workspaces/<userId>/<agentId>` */
export function workspaceDirFor(
  userId: string,
  agentId: string,
  dataDir?: string,
): string {
  return safeResolveUnder(workspacesRootDir(dataDir), userId, agentId);
}

/** Path **relativo al volume** (`<userId>/<agentId>`): è quello che viaggia verso il sandbox. */
export function workspaceRelativePath(userId: string, agentId: string): string {
  return `${userId}/${agentId}`;
}

/** Crea il workspace se manca. Idempotente. */
export function ensureWorkspace(
  userId: string,
  agentId: string,
  dataDir?: string,
): string {
  const root = workspaceDirFor(userId, agentId, dataDir);
  fs.mkdirSync(root, { recursive: true });
  for (const dir of WORKSPACE_SUBDIRS) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  return root;
}

/**
 * Il path richiesto è dentro il workspace di **questo** utente e agente?
 * Non è un confronto di prefisso testuale: si risolve, poi si confronta.
 */
export function isInsideWorkspace(
  workspaceDir: string,
  requested: string,
): boolean {
  if (typeof requested !== "string" || requested.trim().length === 0) {
    return false;
  }
  const root = path.resolve(workspaceDir);
  const resolved = path.isAbsolute(requested)
    ? path.resolve(requested)
    : path.resolve(root, requested);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return resolved === root || resolved.startsWith(prefix);
}

/**
 * Sottocartelle che si possono solo leggere quando il workspace è `locked`: sono le
 * istruzioni (skill) e i file prodotti dall'utente, non la zona di lavoro.
 */
export const LOCKED_READ_ONLY_SUBDIRS = ["skills"] as const;

export function isReadOnlyArea(
  workspaceDir: string,
  requested: string,
): boolean {
  const relative = path
    .relative(path.resolve(workspaceDir), path.resolve(requested))
    .split(path.sep)
    .filter(Boolean);
  const top = relative[0];
  return Boolean(top && (LOCKED_READ_ONLY_SUBDIRS as readonly string[]).includes(top));
}

/**
 * Il layout è **uno solo**, in entrambe le modalità del sandbox: il workspace di un agente
 * si trova in `/work/<userId>/<agentId>/...`.
 *
 * - modalità `agent` (container per workspace): il volume è montato lì;
 * - modalità `single` (container condiviso): la radice dei workspace è montata in `/work`.
 *
 * Così un path mostrato al modello funziona sempre, e i due tool (`read`, `write`, `bash`)
 * parlano la stessa lingua.
 */
export const CONTAINER_WORKSPACE_ROOT = "/work";

export function containerWorkspacePath(
  userId: string,
  agentId: string,
  relativePath = "",
): string {
  const base = `${CONTAINER_WORKSPACE_ROOT}/${userId}/${agentId}`;
  const clean = relativePath.replace(/^\/+/, "");
  return clean ? `${base}/${clean}` : base;
}

/**
 * Traduce un path "del container" (`/work/<userId>/<agentId>/...`) nel path dell'host.
 * `null` se non appartiene a quel workspace: nessuna risalita, nessun altro utente.
 */
export function fromContainerWorkspacePath(
  userId: string,
  agentId: string,
  requested: string,
): string | null {
  const base = containerWorkspacePath(userId, agentId);
  if (requested === base) return "";
  if (requested.startsWith(`${base}/`)) return requested.slice(base.length + 1);
  return null;
}
