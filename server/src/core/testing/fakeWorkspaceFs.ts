import type { WorkspaceUsageFs } from "../workspace/usage";

interface FakeDirent {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}

const dirEntry = (name: string): FakeDirent => ({
  name,
  isDirectory: () => true,
  isFile: () => false,
});

const fileEntry = (name: string): FakeDirent => ({
  name,
  isDirectory: () => false,
  isFile: () => true,
});

export interface FakeWorkspaceFsOptions {
  /** File per cartella (default 250). */
  perDir?: number;
  /** Byte per file (default 1024). */
  size?: number;
  /** Ritardo per ogni `readdir`, per simulare un disco lento (default 0). */
  latencyMs?: number;
}

/**
 * Workspace **sintetico** con `files` file distribuiti in cartelle: un banco di prova per
 * il conteggio da 20 000 nodi senza crearli davvero su disco (su NTFS costano ~8 s).
 */
export function fakeWorkspaceFs(
  files: number,
  options: FakeWorkspaceFsOptions = {},
): WorkspaceUsageFs {
  const perDir = Math.max(1, options.perDir ?? 250);
  const size = options.size ?? 1024;
  const latencyMs = options.latencyMs ?? 0;
  const dirCount = Math.ceil(files / perDir);
  const wait = latencyMs > 0 ? () => Bun.sleep(latencyMs) : () => Promise.resolve();

  const rootEntries = Array.from({ length: dirCount }, (_, i) => dirEntry(`d${i}`));

  return {
    readdir: async (dir) => {
      await wait();
      const match = /d(\d+)$/.exec(dir);
      if (!match) return rootEntries;
      const index = Number(match[1]);
      const remaining = files - index * perDir;
      const count = Math.max(0, Math.min(perDir, remaining));
      return Array.from({ length: count }, (_, i) => fileEntry(`f${i}.bin`));
    },
    stat: async () => ({ size }),
  };
}
