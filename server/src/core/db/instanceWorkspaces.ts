import fs from "node:fs";
import path from "node:path";
import type { Database } from "bun:sqlite";
import { safeResolveUnder } from "../pi/paths";

/**
 * Sposta i workspace dalla vecchia forma `<DATA>/workspaces/<userId>/<agentId>` a
 * quella nuova `<DATA>/workspaces/<instanceId>` (ticket 170).
 *
 * La migration SQL crea le istanze e backfilla le colonne; i file su disco non li tocca
 * il migrator Drizzle, quindi questo passo gira subito dopo `migrate()` (dentro la same
 * `applyGuardedMigrations`, sia CLI sia Core). È **idempotente**: se la sorgente non
 * esiste non fa nulla; un crash a metà lascia il resto da spostare alla passata dopo.
 *
 * Quando più agenti della stessa istanza avevano workspace separati, i contenuti si
 * fondono nella cartella dell'istanza. Se due file con lo stesso nome esistono in
 * entrambi, **nessuno viene sovrascritto**: il secondo si salva con un suffisso
 * `.from-<agentId>` (e un contatore se serve ancora). Nessun file viene perso.
 */

export interface InstanceWorkspaceMoveReport {
  /** Workspace di agente spostati (cartelle sorgente trovate e drenate). */
  moved: number;
  /** File con nome già occupato nella destinazione, salvati col suffisso. */
  conflicts: number;
  /** Istanze toccate. */
  instances: number;
}

interface InstanceAgentSource {
  instanceId: string;
  ownerUserId: string;
  agentId: string;
}

function tableExists(sqlite: Database, name: string): boolean {
  const row = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) as { name?: string } | null;
  return Boolean(row?.name);
}

function sameFile(a: string, b: string): boolean {
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    if (!sa.isFile() || !sb.isFile() || sa.size !== sb.size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

function conflictTarget(dest: string, agentId: string): string {
  const ext = path.extname(dest);
  const base = dest.slice(0, dest.length - ext.length);
  const first = `${base}.from-${agentId}${ext}`;
  if (!fs.existsSync(first)) return first;
  let counter = 2;
  for (;;) {
    const candidate = `${base}.from-${agentId}-${counter}${ext}`;
    if (!fs.existsSync(candidate)) return candidate;
    counter += 1;
  }
}

export function mergeDirInto(
  source: string,
  dest: string,
  agentId: string,
  stats: { conflicts: number },
): void {
  if (path.resolve(source) === path.resolve(dest)) return;
  if (!fs.existsSync(source)) return;
  const sourceStat = fs.lstatSync(source);
  if (!sourceStat.isDirectory()) return;

  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      mergeDirInto(from, to, agentId, stats);
      continue;
    }
    if (!fs.existsSync(to)) {
      fs.renameSync(from, to);
      continue;
    }
    if (sameFile(from, to)) {
      fs.rmSync(from, { force: true });
      continue;
    }
    fs.renameSync(from, conflictTarget(to, agentId));
    stats.conflicts += 1;
  }
  // La cartella sorgente è stata svuotata (al più restano diritti/symlink non gestiti).
  try {
    fs.rmdirSync(source);
  } catch {
    // non vuota per un file strano: la sorgente resta, la prossima passata riprova
  }
}

export function migrateWorkspacesToInstances(
  sqlite: Database,
  dataDir: string,
  log: (message: string) => void = () => {},
): InstanceWorkspaceMoveReport {
  const report: InstanceWorkspaceMoveReport = {
    moved: 0,
    conflicts: 0,
    instances: 0,
  };
  if (
    !tableExists(sqlite, "instances") ||
    !tableExists(sqlite, "instance_members") ||
    !tableExists(sqlite, "instance_agents")
  ) {
    return report;
  }

  const workspacesRoot = path.resolve(dataDir, "workspaces");
  if (!fs.existsSync(workspacesRoot)) return report;

  const rows = sqlite
    .query(
      `SELECT i.id AS instanceId, m.user_id AS ownerUserId, a.agent_id AS agentId
       FROM instances i
       JOIN instance_members m ON m.instance_id = i.id AND m.role = 'owner'
       JOIN instance_agents a ON a.instance_id = i.id
       ORDER BY i.created_at ASC, i.id ASC, a.sort ASC, a.agent_id ASC`,
    )
    .all() as InstanceAgentSource[];

  const byInstance = new Map<
    string,
    { ownerUserId: string; agents: string[] }
  >();
  for (const row of rows) {
    const current = byInstance.get(row.instanceId);
    if (current) {
      if (!current.agents.includes(row.agentId)) current.agents.push(row.agentId);
    } else {
      byInstance.set(row.instanceId, {
        ownerUserId: row.ownerUserId,
        agents: [row.agentId],
      });
    }
  }

  const owners = new Set<string>();
  for (const [instanceId, info] of byInstance) {
    let dest: string;
    try {
      dest = safeResolveUnder(workspacesRoot, instanceId);
    } catch {
      continue;
    }
    let touched = false;
    for (const agentId of info.agents) {
      let source: string;
      try {
        source = safeResolveUnder(workspacesRoot, info.ownerUserId, agentId);
      } catch {
        continue;
      }
      if (!fs.existsSync(source)) continue;
      const before = report.conflicts;
      mergeDirInto(source, dest, agentId, report);
      report.moved += 1;
      touched = true;
      if (report.conflicts > before) {
        log(
          `[workspaces] ${instanceId}: ${report.conflicts - before} file con nome già presente salvati col suffisso`,
        );
      }
    }
    if (touched) report.instances += 1;
    owners.add(info.ownerUserId);
  }

  // Le vecchie cartelle utente restano solo se contengono altro (es. agenti di app senza istanza).
  for (const owner of owners) {
    let ownerDir: string;
    try {
      ownerDir = safeResolveUnder(workspacesRoot, owner);
    } catch {
      continue;
    }
    try {
      if (fs.existsSync(ownerDir) && fs.readdirSync(ownerDir).length === 0) {
        fs.rmdirSync(ownerDir);
      }
    } catch {
      // lascia stare: non è un errore di migrazione
    }
  }

  if (report.moved > 0) {
    log(
      `[workspaces] spostati ${report.moved} workspace in ${report.instances} istanze (${report.conflicts} conflitti rinominati).`,
    );
  }
  return report;
}
