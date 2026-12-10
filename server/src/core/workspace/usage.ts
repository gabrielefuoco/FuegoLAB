import fs from "node:fs";
import path from "node:path";

/**
 * Quota per workspace. Senza, un `pip install torch` da 2,5 GB si mangia il disco e
 * nessuno se ne accorge finché non si rompe qualcos'altro.
 */
export const DEFAULT_QUOTA_MB = Number(process.env.SANDBOX_QUOTA_MB ?? "2048");

/** Sottocartelle che il "reset" svuota: installazioni, non contenuti dell'utente. */
export const RESETTABLE_SUBDIRS = ["lib", "bin", "node_modules", ".local", ".cache"] as const;

export interface WorkspaceUsage {
  bytes: number;
  mb: number;
  files: number;
  /** true se il conteggio si è fermato per non perdere tempo. */
  partial: boolean;
}

/**
 * Dimensione del workspace. Cammina i file con un tetto di nodi: serve un avviso, non
 * un `du` esaustivo, e non deve rallentare un comando.
 */
export function workspaceUsage(
  workspaceDir: string,
  maxEntries = 20_000,
): WorkspaceUsage {
  let bytes = 0;
  let files = 0;
  let visited = 0;
  let partial = false;

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited++ >= maxEntries) {
        partial = true;
        return;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files += 1;
        } catch {
          // file sparito durante il conteggio
        }
      }
    }
  };

  walk(workspaceDir);
  return { bytes, mb: Math.round((bytes / 1024 / 1024) * 10) / 10, files, partial };
}

export class WorkspaceQuotaExceeded extends Error {
  readonly code = "WORKSPACE_QUOTA" as const;
  constructor(usedMb: number, quotaMb: number) {
    super(
      `Workspace pieno: ${usedMb} MB su ${quotaMb} MB. Libera spazio (es. \`rm -rf lib .cache\`) oppure chiedi all'utente di alzare la quota.`,
    );
    this.name = "WorkspaceQuotaExceeded";
  }
}

/** Svuota le installazioni, non i contenuti dell'utente (note, script, out). */
export function resetWorkspaceInstalls(workspaceDir: string): string[] {
  const removed: string[] = [];
  for (const dir of RESETTABLE_SUBDIRS) {
    const target = path.join(workspaceDir, dir);
    if (!fs.existsSync(target)) continue;
    fs.rmSync(target, { recursive: true, force: true });
    removed.push(dir);
  }
  return removed;
}
