/**
 * Ticket 215 — il comando dentro il container è un gruppo suo, e si chiude alla fine.
 *
 * Il supervisor lo lancia con `setsid -w` e lascia il pid: qui si esegue **lo stesso
 * wrapper** e **lo stesso script di chiusura** in locale (senza Docker), così il test
 * dimostra che il pid in background non sopravvive. Su Windows `setsid` e `kill(-pgid)`
 * non esistono: il test lo dichiara saltato, come i test POSIX di `shared/src/process.ts`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  KILL_GROUP_SCRIPT,
  PidMarkerFilter,
  agentExecArgs,
  agentPidFile,
} from "../agentExec";
import { isProcessAlive, readProcessGroupId } from "../../shared/src/process.ts";

const POSIX = process.platform !== "win32";
const CAN_RUN = POSIX && Bun.which("setsid") !== null && Bun.which("bash") !== null;
const groupTest = CAN_RUN ? test : test.skip;

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-exec-test-"));
  tempDirs.push(dir);
  return dir;
}

/** Lancia il wrapper come farebbe il supervisor; legge il pid dallo stderr filtrato. */
function startWrapped(cmd: string, pidFile: string) {
  const args = agentExecArgs(pidFile, cmd);
  const proc = Bun.spawn([args[0], ...args.slice(1)], {
    stdout: "ignore",
    stderr: "pipe",
  });
  let parsedPid: number | null = null;
  const filter = new PidMarkerFilter((pid) => {
    parsedPid = pid;
  });
  const reader = (proc.stderr as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const markerSeen = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      filter.push(decoder.decode(value, { stream: true }));
      if (parsedPid !== null) {
        await reader.cancel();
        return;
      }
    }
  })();
  return {
    proc,
    markerSeen,
    pid: () => parsedPid,
  };
}

async function killGroup(target: string): Promise<void> {
  const proc = Bun.spawn(["bash", "-c", KILL_GROUP_SCRIPT, "bash", target], {
    stdout: "ignore",
    stderr: "ignore",
  });
  await proc.exited;
}

describe("PidMarkerFilter: la riga del pid non finisce nell'output dell'agente", () => {
  test("la toglie anche se spezzata in due chunk", () => {
    const pids: number[] = [];
    const filter = new PidMarkerFilter((pid) => pids.push(pid));
    expect(filter.push("__fuegolab_pg")).toBe("");
    expect(filter.push("id__ 4242\nciao\n")).toBe("ciao\n");
    expect(pids).toEqual([4242]);
  });

  test("se il primo stderr non è il marcatore lo lascia passare", () => {
    const pids: number[] = [];
    const filter = new PidMarkerFilter((pid) => pids.push(pid));
    expect(filter.push("setsid: command not found\n")).toBe(
      "setsid: command not found\n",
    );
    expect(pids).toEqual([]);
  });
});

describe("comando nel container: setsid, pid lasciato, gruppo chiuso", () => {
  groupTest(
    "`sleep 300 &` non sopravvive alla chiusura del gruppo interno",
    async () => {
      const dir = tempDir();
      const pidFile = agentPidFile("test-bg");
      const bgPidFile = path.join(dir, "bg.pid");
      const startedAt = performance.now();

      const { proc, markerSeen, pid } = startWrapped(
        `sleep 300 & echo $! > ${JSON.stringify(bgPidFile)}; echo started`,
        pidFile,
      );
      await markerSeen;
      expect(pid()).toBeGreaterThan(0);
      await proc.exited;

      const bgPid = Number(fs.readFileSync(bgPidFile, "utf8").trim());
      expect(bgPid).toBeGreaterThan(0);
      // Il figlio lasciato in background è ancora vivo: ecco il problema del ticket.
      expect(isProcessAlive(bgPid)).toBe(true);

      await killGroup(pidFile);

      expect(isProcessAlive(bgPid)).toBe(false);
      expect(performance.now() - startedAt).toBeLessThan(10_000);
    },
    30_000,
  );

  groupTest(
    "il pid annunciato è il leader del gruppo nel container, e si chiude con il pid",
    async () => {
      const pidFile = agentPidFile("test-fg");
      const { proc, markerSeen, pid } = startWrapped("sleep 300", pidFile);
      await markerSeen;
      const containerPid = pid();
      expect(containerPid).toBeGreaterThan(0);
      expect(readProcessGroupId(containerPid!)).toBe(containerPid!);

      // Come fa il verbo `/kill` del supervisor, che riceve il pid numerico.
      await killGroup(String(containerPid));

      await proc.exited;
      expect(isProcessAlive(containerPid!)).toBe(false);
    },
    30_000,
  );
});
