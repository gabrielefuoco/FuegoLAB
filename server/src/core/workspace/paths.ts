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
export const WORKSPACE_SUBDIRS = ["notes", "scripts", "out", "skills"] as const;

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
