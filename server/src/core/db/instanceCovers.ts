import fs from "node:fs";
import path from "node:path";
import type { Database } from "bun:sqlite";
import { safeResolveUnder } from "../pi/paths";
import { mergeDirInto } from "./instanceWorkspaces";

/**
 * Sposta le copertine di Libri da `<DATA>/covers/<userId>/` a
 * `<DATA>/covers/<instanceId>/` (ticket 171), dove `<instanceId>` è l'istanza di default
 * del titolare per l'app `books` (`inst-books-<userId>`).
 *
 * La migration SQL riscrive `books.cover_path` anteponendo `inst-books-` al vecchio
 * path; i file su disco li sposta questo passo, subito dopo `migrate()` (come
 * `migrateWorkspacesToInstances`). Idempotente: se la sorgente non esiste non fa nulla.
 */
export interface InstanceCoverMoveReport {
  moved: number;
  conflicts: number;
  instances: number;
}

function tableExists(sqlite: Database, name: string): boolean {
  const row = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) as { name?: string } | null;
  return Boolean(row?.name);
}

export function migrateCoversToInstances(
  sqlite: Database,
  dataDir: string,
  log: (message: string) => void = () => {},
): InstanceCoverMoveReport {
  const report: InstanceCoverMoveReport = { moved: 0, conflicts: 0, instances: 0 };
  if (
    !tableExists(sqlite, "instances") ||
    !tableExists(sqlite, "instance_members")
  ) {
    return report;
  }
  const coversRoot = path.resolve(dataDir, "covers");
  if (!fs.existsSync(coversRoot)) return report;

  const rows = sqlite
    .query(
      `SELECT i.id AS instanceId, m.user_id AS ownerUserId
       FROM instances i
       JOIN instance_members m ON m.instance_id = i.id AND m.role = 'owner'
       WHERE i.app_id = 'books'
       ORDER BY i.created_at ASC, i.id ASC`,
    )
    .all() as Array<{ instanceId: string; ownerUserId: string }>;

  for (const row of rows) {
    let source: string;
    let dest: string;
    try {
      source = safeResolveUnder(coversRoot, row.ownerUserId);
      dest = safeResolveUnder(coversRoot, row.instanceId);
    } catch {
      continue;
    }
    if (!fs.existsSync(source)) continue;
    try {
      if (!fs.statSync(source).isDirectory()) continue;
    } catch {
      continue;
    }
    const before = report.conflicts;
    fs.mkdirSync(dest, { recursive: true });
    mergeDirInto(source, dest, "covers", report);
    report.moved += 1;
    report.instances += 1;
    if (report.conflicts > before) {
      log(
        `[covers] ${row.instanceId}: ${report.conflicts - before} copertine con nome già presente salvate col suffisso`,
      );
    }
  }

  if (report.moved > 0) {
    log(
      `[covers] spostate le copertine di ${report.instances} istanze (${report.conflicts} conflitti rinominati).`,
    );
  }
  return report;
}
