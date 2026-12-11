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

/** Le sole due operazioni che servono al conteggio: iniettabili nei test. */
export interface WorkspaceUsageFs {
  readdir(dir: string): Promise<
    Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>
  >;
  stat(target: string): Promise<{ size: number }>;
}

export interface WorkspaceUsageOptions {
  /** Nodi massimi visitati prima di fermarsi (default 20 000). */
  maxEntries?: number;
  /** Ogni quanti nodi cedere esplicitamente il turno (default 200). */
  yieldEvery?: number;
  /** Default `fs.promises`: l'astrazione esiste per i test, non per l'app. */
  fs?: WorkspaceUsageFs;
}

/** Cede il turno all'event loop: nessun `readdir` sincrono, mai. */
const yieldToEventLoop = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

const defaultWorkspaceFs: WorkspaceUsageFs = {
  readdir: (dir) => fs.promises.readdir(dir, { withFileTypes: true }),
  stat: (target) => fs.promises.stat(target),
};

/**
 * Dimensione del workspace, in modo **asincrono**. Cammina i file con un tetto di nodi:
 * serve un avviso, non un `du` esaustivo, e una scansione da 20 000 file non deve
 * congelare le SSE né le transazioni mentre gira.
 */
export async function workspaceUsage(
  workspaceDir: string,
  options: number | WorkspaceUsageOptions = {},
): Promise<WorkspaceUsage> {
  const opts: WorkspaceUsageOptions =
    typeof options === "number" ? { maxEntries: options } : options;
  const maxEntries = opts.maxEntries ?? 20_000;
  const yieldEvery = Math.max(1, opts.yieldEvery ?? 200);
  const io: WorkspaceUsageFs = opts.fs ?? defaultWorkspaceFs;

  let bytes = 0;
  let files = 0;
  let visited = 0;
  let partial = false;

  const pending: string[] = [workspaceDir];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
    try {
      entries = await io.readdir(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (visited >= maxEntries) {
        partial = true;
        break;
      }
      visited += 1;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        pending.push(full);
      } else if (entry.isFile()) {
        try {
          bytes += (await io.stat(full)).size;
          files += 1;
        } catch {
          // file sparito durante il conteggio
        }
      }
      if (visited % yieldEvery === 0) await yieldToEventLoop();
    }
    if (partial) break;
  }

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
