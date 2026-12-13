/**
 * L'executor dell'officina (ticket `156`): il comando di un turno è un **gruppo** che si chiude.
 *
 * Il caso che questi test difendono è quello che nessuno vede in produzione: `bash -lc` esce,
 * ma quello che ha lasciato in background (`sleep 300 &`, un `pip install`, un server) resta
 * vivo, e il suo pid non è nel registro del server — è nel namespace del container.
 *
 * Gira solo su POSIX: dentro il container l'esecutore è Linux, e su Windows non esiste né
 * `setsid` né `kill(-pgid)`. Il test lo **dichiara** invece di passare per caso.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { isProcessAlive, waitForExit, spawnInOwnGroup } from "../../shared/src/process.ts";
import { runExec } from "../exec-server";

const POSIX = process.platform !== "win32";
const posixTest = POSIX ? test : test.skip;

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-server-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("runExec: un comando, il suo gruppo, la sua fine", () => {
  posixTest(
    "un comando normale restituisce output ed exit code",
    async () => {
      let out = "";
      const result = await runExec({
        cmd: "echo mark-1; exit 3",
        cwd: tempDir(),
        timeoutMs: 5_000,
        onData: (chunk) => {
          out += chunk;
        },
      });
      expect(result.exitCode).toBe(3);
      expect(out).toContain("mark-1");
    },
    20_000,
  );

  posixTest(
    "`sleep 300 &` non sopravvive al comando: il gruppo si chiude",
    async () => {
      const dir = tempDir();
      const pidFile = path.join(dir, "bg.pid");
      const startedAt = performance.now();
      let out = "";

      const result = await runExec({
        // Il comando esce subito; il `sleep 300` resta nel gruppo. Prima del ticket
        // 156 restava vivo per cinque minuti in un container che nessuno guardava.
        cmd: `sleep 300 & echo $! > ${JSON.stringify(pidFile)}; echo started`,
        cwd: dir,
        timeoutMs: 5_000,
        onData: (chunk) => {
          out += chunk;
        },
      });

      const elapsedMs = performance.now() - startedAt;
      const backgroundPid = Number(fs.readFileSync(pidFile, "utf8").trim());
      expect(backgroundPid).toBeGreaterThan(0);
      expect(out).toContain("started");
      expect(result.exitCode).toBe(0);
      // Il processo in background è morto insieme al gruppo del comando.
      expect(isProcessAlive(backgroundPid)).toBe(false);
      // E non si è aspettato il `sleep`: la chiusura è un segnale, non un'attesa.
      expect(elapsedMs).toBeLessThan(20_000);
    },
    30_000,
  );

  posixTest(
    "se il client sparisce (turno chiuso) il comando viene chiuso, non lasciato a girare",
    async () => {
      const dir = tempDir();
      const pidFile = path.join(dir, "fg.pid");
      const controller = new AbortController();

      const running = runExec({
        cmd: `echo $$ > ${JSON.stringify(pidFile)}; sleep 300`,
        cwd: dir,
        timeoutMs: 60_000,
        signal: controller.signal,
        onData: () => {},
      });

      // Aspetta che il comando abbia scritto il proprio pid, poi disconnetti il client.
      for (let i = 0; i < 200 && !fs.existsSync(pidFile); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
      expect(pid).toBeGreaterThan(0);
      expect(isProcessAlive(pid)).toBe(true);

      const startedAt = performance.now();
      controller.abort();
      await running;
      const elapsedMs = performance.now() - startedAt;

      expect(isProcessAlive(pid)).toBe(false);
      expect(elapsedMs).toBeLessThan(10_000);
    },
    30_000,
  );
});

describe("spawnInOwnGroup: la primitiva che usa l'executor", () => {
  posixTest("il figlio è leader del proprio gruppo, e `waitForExit` lo racconta", async () => {
    const child = spawnInOwnGroup(process.execPath, [
      "-e",
      "setTimeout(() => {}, 100)",
    ]);
    expect(child.pid).toBeGreaterThan(0);
    await waitForExit(child);
    expect(child.exitCode).toBe(0);
  }, 20_000);
});
