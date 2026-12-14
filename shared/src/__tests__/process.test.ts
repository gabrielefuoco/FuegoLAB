import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_GROUP_PROBE,
  endProcessGroup,
  GROUP_KILL_GRACE_MS,
  PROCESS_GROUP_SUPPORTED,
  isGroupAlive,
  isProcessAlive,
  isProcessGroupLeader,
  parseProcStatPgid,
  readProcessGroupId,
  signalGroupOrProcess,
  spawnInOwnGroup,
  waitForExit,
  type GroupProbe,
} from "../process";

const POSIX = process.platform !== "win32";

/** `test` quando la piattaforma sa cos'è un process group, `test.skip` altrimenti. */
const groupTest = POSIX ? test : test.skip;

function errno(code: string): NodeJS.ErrnoException {
  const error = new Error(code) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

interface FakeWorld {
  pid: number;
  /** `pgrp` visto da /proc: uguale al pid = leader. */
  pgrp: number;
  alive: boolean;
  ignoresTerm: boolean;
  /** Dopo il `SIGTERM`, a quale istante dell'orologio finto il processo muore (null = mai). */
  diesAtMs: number | null;
  /** Quanto ci mette a morire dopo il `SIGTERM`. */
  deathDelayMs: number;
  clock: number;
  log: string[];
}

/**
 * Un sistema operativo finto: niente `/proc`, niente `kill(2)`, solo la **sequenza** dei
 * segnali e un orologio che avanza a mano. Serve a provare che TERM arriva prima della
 * grazia e KILL dopo, su qualunque macchina.
 */
function fakeSystem(config: Partial<FakeWorld> = {}): { probe: GroupProbe; world: FakeWorld } {
  const world: FakeWorld = {
    pid: 4242,
    pgrp: 4242,
    alive: true,
    ignoresTerm: false,
    diesAtMs: null,
    deathDelayMs: 0,
    clock: 0,
    log: [],
    ...config,
  };
  const probe: GroupProbe = {
    platform: "linux",
    readStatFile: () =>
      world.alive ? `${world.pid} (bash) S 1 ${world.pgrp} ${world.pgrp} 0 -1` : null,
    runPs: () => null,
    kill: (target, signal) => {
      if (signal === 0) {
        if (!world.alive) throw errno("ESRCH");
        return;
      }
      world.log.push(`${String(signal)}@${target}`);
      if (signal === "SIGKILL") world.alive = false;
      // Un processo educato non muore *dentro* il `kill`: muore un attimo dopo, ed è
      // quella manciata di millisecondi che la grazia deve coprire.
      else if (!world.ignoresTerm) world.diesAtMs = world.clock + world.deathDelayMs;
    },
    taskkill: () => false,
    sleep: async (ms) => {
      world.clock += ms;
      if (world.diesAtMs !== null && world.clock >= world.diesAtMs) world.alive = false;
    },
    now: () => world.clock,
  };
  return { probe, world };
}

describe("parseProcStatPgid: il pgrp sta dopo l'ultima parentesi", () => {
  test("una riga normale di /proc/<pid>/stat", () => {
    expect(parseProcStatPgid("4242 (bash) S 1 4242 4242 0 -1 4194560")).toBe(4242);
  });

  test("comm con spazi e parentesi non sposta i campi", () => {
    // Un processo può chiamarsi `(a b) c)`: si taglia all'ultima `)`.
    expect(parseProcStatPgid("777 (a b) c) R 1 700 700 0 -1")).toBe(700);
  });

  test("una riga tronca non inventa un gruppo", () => {
    expect(parseProcStatPgid("777 (bash) S")).toBeNull();
    expect(parseProcStatPgid("niente parentesi")).toBeNull();
  });
});

describe("readProcessGroupId: con un probe iniettabile", () => {
  test("su Windows il gruppo non esiste: null, non un numero inventato", () => {
    const win = { ...DEFAULT_GROUP_PROBE, platform: "win32" as const };
    expect(readProcessGroupId(1234, win)).toBeNull();
    expect(isProcessGroupLeader(1234, win)).toBe(false);
  });

  test("senza /proc si ricade su ps", () => {
    const probe: GroupProbe = {
      ...DEFAULT_GROUP_PROBE,
      platform: "darwin",
      readStatFile: () => null,
      runPs: (pid) => `${pid}\n`,
    };
    expect(readProcessGroupId(1234, probe)).toBe(1234);
    expect(isProcessGroupLeader(1234, probe)).toBe(true);
  });

  test("leader e non-leader si distinguono", () => {
    const { probe: leader } = fakeSystem();
    const { probe: notLeader } = fakeSystem({ pid: 4243, pgrp: 4242 });
    expect(isProcessGroupLeader(4242, leader)).toBe(true);
    expect(isProcessGroupLeader(4243, notLeader)).toBe(false);
  });
});

describe("endProcessGroup: SIGTERM, grazia, SIGKILL", () => {
  test("chi muore dentro la grazia non riceve SIGKILL, e il segnale va al **gruppo**", async () => {
    const { probe, world } = fakeSystem({ deathDelayMs: 40 });

    const result = await endProcessGroup(4242, { probe, graceMs: 2_000 });

    // -pid: il gruppo, non il processo. Senza questo un nipote non lo vede nessuno.
    expect(world.log).toEqual(["SIGTERM@-4242"]);
    expect(result.signalled).toBe(true);
    expect(result.killed).toBe(false);
    expect(result.remaining).toBe(false);
    expect(result.ms).toBeGreaterThanOrEqual(40);
    expect(result.ms).toBeLessThanOrEqual(GROUP_KILL_GRACE_MS);
  });

  test("chi ignora SIGTERM prende SIGKILL **dopo** la grazia, non prima", async () => {
    const { probe, world } = fakeSystem({ ignoresTerm: true });

    const result = await endProcessGroup(4242, { probe, graceMs: 500, settleMs: 50 });

    expect(world.log).toEqual(["SIGTERM@-4242", "SIGKILL@-4242"]);
    expect(result.killed).toBe(true);
    expect(result.remaining).toBe(false);
    // La grazia è stata spesa **tutta**: 500 ms prima del KILL.
    expect(result.ms).toBeGreaterThanOrEqual(500);
    expect(result.ms).toBeLessThanOrEqual(500 + 50);
  });

  test("un processo non-leader riceve il segnale da solo: mai a un gruppo altrui", () => {
    const { probe, world } = fakeSystem({ pid: 4243, pgrp: 4242 });

    const outcome = signalGroupOrProcess(4243, "SIGTERM", probe);

    expect(outcome).toBe("process");
    expect(world.log).toEqual(["SIGTERM@4243"]);
  });

  test("un gruppo già sparito non è un errore e non costa tempo", async () => {
    const { probe, world } = fakeSystem({ alive: false });

    const result = await endProcessGroup(4242, { probe });

    expect(result).toEqual({ pid: 4242, signalled: false, killed: false, ms: 0, remaining: false });
    expect(world.log).toEqual([]);
  });

  test("su Windows la chiusura degrada a taskkill /T (non è un gruppo, ed è dichiarato)", () => {
    const calls: string[] = [];
    const probe: GroupProbe = {
      ...DEFAULT_GROUP_PROBE,
      platform: "win32",
      taskkill: (pid, force) => {
        calls.push(`taskkill ${pid}${force ? " /F" : ""}`);
        return true;
      },
    };
    expect(signalGroupOrProcess(1234, "SIGTERM", probe)).toBe("group");
    expect(signalGroupOrProcess(1234, "SIGKILL", probe)).toBe("group");
    expect(calls).toEqual(["taskkill 1234", "taskkill 1234 /F"]);
    // La costante che tutto il resto del server legge: su Windows non c'è il gruppo.
    expect(PROCESS_GROUP_SUPPORTED).toBe(process.platform !== "win32");
  });
});

describe("waitForExit: chi è già uscito non fa aspettare", () => {
  /** Un ChildProcess finto: basta quello che `waitForExit` guarda. */
  const finto = (campi: { exitCode: number | null; signalCode?: string | null }) =>
    ({
      exitCode: campi.exitCode,
      signalCode: campi.signalCode ?? null,
      once: () => {
        throw new Error("non deve ascoltare: il processo è già uscito");
      },
    }) as unknown as Parameters<typeof waitForExit>[0];

  test("uscito con un codice: risolve subito", async () => {
    expect(await waitForExit(finto({ exitCode: 0 }))).toBe(0);
  });

  /**
   * Il caso che faceva timeout nel container: dopo `endProcessGroup` il figlio è morto **di
   * segnale**, `exitCode` resta `null` e l'evento `exit` è già passato. Guardando solo
   * `exitCode`, `waitForExit` aspettava per sempre.
   */
  test("ucciso da un segnale: risolve subito con null, non aspetta l'evento", async () => {
    expect(await waitForExit(finto({ exitCode: null, signalCode: "SIGTERM" }))).toBeNull();
  });
});

describe("gruppo vero (POSIX): il leader è il gruppo", () => {
  /**
   * La prova che il ticket chiede: `/proc/<pid>/pgid == <pid>`.
   *
   * Su Windows **salta dichiarandolo**: non esiste `setsid`, non esiste `kill(-pgid)`, e un
   * verde per caso sarebbe peggio di un rosso.
   */
  groupTest(
    "un figlio avviato nel proprio gruppo legge il proprio pid come pgid",
    async () => {
      expect(PROCESS_GROUP_SUPPORTED).toBe(true);
      const child = spawnInOwnGroup(process.execPath, ["-e", "setTimeout(() => {}, 300000)"]);
      try {
        expect(child.pid).toBeGreaterThan(0);
        expect(readProcessGroupId(child.pid!)).toBe(child.pid!);
        expect(isProcessGroupLeader(child.pid!)).toBe(true);
      } finally {
        await endProcessGroup(child.pid!);
        await waitForExit(child);
      }
      expect(isProcessAlive(child.pid!)).toBe(false);
    },
    20_000,
  );

  groupTest(
    "`sleep 300` non sopravvive alla chiusura del gruppo, e la chiusura non aspetta 300 s",
    async () => {
      // Un bash che lancia `sleep 300` in background: il nipote è il caso vero (un
      // `pip install` che compila, un server avviato per sbaglio).
      const child = spawnInOwnGroup("bash", ["-lc", "sleep 300 & wait"]);
      expect(child.pid).toBeGreaterThan(0);
      expect(isProcessGroupLeader(child.pid!)).toBe(true);

      const startedAt = performance.now();
      const result = await endProcessGroup(child.pid!);
      const elapsed = performance.now() - startedAt;

      expect(result.signalled).toBe(true);
      expect(isProcessAlive(child.pid!)).toBe(false);
      // Il gruppo è sparito: niente `sleep 300` orfano.
      expect(isGroupAlive(child.pid!)).toBe(false);
      // Molto meno dei 300 s dello sleep: la chiusura è un segnale, non un'attesa.
      expect(elapsed).toBeLessThan(GROUP_KILL_GRACE_MS + 1_000);
      await waitForExit(child);
    },
    20_000,
  );
});

describe("fixture /proc: il parser contro una riga scritta dal kernel", () => {
  test("un file stat su disco viene letto come su Linux", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pgid-fixture-"));
    try {
      const file = path.join(dir, "stat");
      fs.writeFileSync(
        file,
        "4242 (bun test) S 4100 4242 4242 34816 4242 4194560 1234 0 0 0\n",
      );
      const stat = fs.readFileSync(file, "utf8");
      expect(parseProcStatPgid(stat)).toBe(4242);

      const probe: GroupProbe = {
        ...DEFAULT_GROUP_PROBE,
        platform: "linux",
        readStatFile: () => stat,
      };
      expect(readProcessGroupId(4242, probe)).toBe(4242);
      expect(isProcessGroupLeader(4242, probe)).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
