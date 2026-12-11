import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { fakeWorkspaceFs } from "../../testing/fakeWorkspaceFs";
import { workspaceUsage } from "../usage";

const MARK = "workspace/usage";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * Filesystem sintetico: `nodes` file distribuiti in cartelle, con `readdir`/`stat`
 * asincroni. Serve a provare il percorso da 20 000 nodi senza materializzarli su NTFS
 * (20 000 file veri costano ~8 s di test).
 */

describe(`${MARK} — conteggio asincrono`, () => {
  test("conta file e byte su disco e non lascia nulla di sincrono", async () => {
    const dir = tempDir("pos-usage-");
    fs.mkdirSync(path.join(dir, "lib"));
    for (let i = 0; i < 40; i += 1) {
      fs.writeFileSync(path.join(dir, `note-${i}.md`), "x".repeat(10));
    }
    for (let i = 0; i < 10; i += 1) {
      fs.writeFileSync(path.join(dir, "lib", `pkg-${i}.js`), "y".repeat(100));
    }

    const usage = await workspaceUsage(dir);
    expect(usage.files).toBe(50);
    expect(usage.bytes).toBe(40 * 10 + 10 * 100);
    expect(usage.mb).toBe(0);
    expect(usage.partial).toBe(false);
  });

  test("rispetta il tetto di nodi e segnala partial", async () => {
    const dir = tempDir("pos-usage-cap-");
    for (let i = 0; i < 30; i += 1) {
      fs.writeFileSync(path.join(dir, `f${i}.txt`), "z");
    }
    const usage = await workspaceUsage(dir, { maxEntries: 10 });
    expect(usage.files).toBe(10);
    expect(usage.partial).toBe(true);
  });

  test("20 000 nodi: il conteggio cede il turno e non congela l'event loop", async () => {
    const gaps: number[] = [];
    let last = performance.now();
    const ticker = setInterval(() => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }, 5);

    const usage = await workspaceUsage("/synthetic", {
      // 20 000 file più le 80 cartelle che li contengono.
      maxEntries: 21_000,
      fs: fakeWorkspaceFs(20_000),
    });

    clearInterval(ticker);
    expect(usage.files).toBe(20_000);
    expect(usage.partial).toBe(false);
    expect(usage.bytes).toBe(20_000 * 1024);
    // Nessuna boccata lunga: con la scansione sincrona l'unico "gap" sarebbe l'intera
    // durata della camminata (~2000 ms su questa macchina).
    const maxGap = Math.max(...gaps, 0);
    expect(maxGap).toBeLessThan(100);
    expect(gaps.length).toBeGreaterThan(3);
  });
});
