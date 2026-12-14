/**
 * Processi e gruppi di processi (ticket `156`, metà «i processi di un turno»).
 *
 * Il modello, preso da `docs/architecture/providers.md#idle-provider-sessions` e riscritto
 * per la nostra topologia:
 *
 * 1. **Chi esegue comandi per conto di un turno nasce leader del proprio gruppo**: su
 *    POSIX `detached: true` è `setsid()` (l'equivalente del `setsid` del CLI), così il
 *    gruppo si può chiudere in blocco e i nipoti (`pip install` → `cc`, `bash -lc` →
 *    `server`) non restano orfani.
 * 2. **La chiusura è TERM, poi KILL**: `SIGTERM` a tutto il gruppo, uno di grazia (2 s), e
 *    `SIGKILL` a chi è rimasto. Un processo lento non blocca chi chiude, perché la grazia
 *    è un budget **totale**, non un'attesa per processo.
 * 3. **Windows non è equivalente**: non esiste un `setsid`, non esiste `kill(-pgid)`, e
 *    `taskkill /T` chiude un albero, non un gruppo. Il codice degrada a quello — e questo
 *    file lo dice invece di fingere che le due cose siano la stessa.
 *
 * Vive in `shared/` per una ragione precisa: lo usano **tre** esecutori (il server, il
 * supervisor e l'executor dentro l'officina) e le loro immagini Docker copiano pochi file
 * ciascuna. Un'implementazione sola, tre consumatori.
 *
 * Nient'altro qui: nessuna nozione di turno, nessun logger, nessun import del server. Le
 * API sono i due verbi che servono — «spawna in un gruppo tuo» e «chiudi quel gruppo».
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";

/** La grazia prima del `SIGKILL`. Due secondi: la stessa del CLI di riferimento. */
export const GROUP_KILL_GRACE_MS = 2_000;

/**
 * Dove il gruppo esiste davvero. Su Windows `detached` è un'altra cosa (un processo senza
 * console) e `process.kill(-pgid, …)` non esiste: lì si chiude l'**albero** con
 * `taskkill /T`, che non è la stessa garanzia (un nipote riparentato sopravvive).
 */
export const PROCESS_GROUP_SUPPORTED = process.platform !== "win32";

/** I segnali che questo modulo consegna. Nient'altro: non è un `kill(1)`. */
export type GroupSignal = "SIGTERM" | "SIGKILL";

/** Come è avvenuta la consegna: al gruppo, al solo processo, o a nessuno. */
export type SignalOutcome = "group" | "process" | "gone";

/**
 * Le primitive del sistema operativo, iniettabili: i test provano la **sequenza**
 * (TERM → grazia → KILL) con un orologio finto, senza dipendere da `/proc` o da Windows.
 */
export interface GroupProbe {
  platform: NodeJS.Platform;
  /** Contenuto di `/proc/<pid>/stat`, o `null` se non c'è (macOS, Windows). */
  readStatFile(path: string): string | null;
  /** Fallback senza `/proc`: `ps -o pgid= -p <pid>`. */
  runPs(pid: number): string | null;
  /** `process.kill`: il segnale 0 è il probe di esistenza. */
  kill(target: number, signal: number | NodeJS.Signals): void;
  /** Chiude un albero su Windows. `false` = taskkill ha fallito o non c'era niente. */
  taskkill(pid: number, force: boolean): boolean;
  sleep(ms: number): Promise<void>;
  /** Orologio monotono: la durata della chiusura si misura qui, non sul wall clock. */
  now(): number;
}

export const DEFAULT_GROUP_PROBE: GroupProbe = {
  platform: process.platform,
  readStatFile(path) {
    try {
      return fs.readFileSync(path, "utf8");
    } catch {
      return null;
    }
  },
  runPs(pid) {
    const result = spawnSync("ps", ["-o", "pgid=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return result.status === 0 ? (result.stdout ?? "") : null;
  },
  kill(target, signal) {
    process.kill(target, signal);
  },
  taskkill(pid, force) {
    const args = ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])];
    const result = spawnSync("taskkill", args, { stdio: "ignore" });
    return result.status === 0;
  },
  sleep(ms) {
    return new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });
  },
  now() {
    return performance.now();
  },
};

function positiveInt(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number(raw.trim());
  return Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Il `pgrp` di una riga di `/proc/<pid>/stat`.
 *
 * Il formato è `pid (comm) state ppid pgrp …` e `comm` può contenere spazi e parentesi:
 * si taglia all'**ultima** `)`, non alla prima. Da lì: `state`, `ppid`, `pgrp`.
 */
export function parseProcStatPgid(stat: string): number | null {
  const close = stat.lastIndexOf(")");
  if (close < 0) return null;
  const fields = stat.slice(close + 1).trim().split(/\s+/);
  return positiveInt(fields[2]);
}

/** Il gruppo del processo, o `null` se la piattaforma non lo racconta (Windows). */
export function readProcessGroupId(
  pid: number,
  probe: GroupProbe = DEFAULT_GROUP_PROBE,
): number | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (probe.platform === "win32") return null;
  const stat = probe.readStatFile(`/proc/${pid}/stat`);
  if (stat !== null) return parseProcStatPgid(stat);
  const ps = probe.runPs(pid);
  return ps === null ? null : positiveInt(ps);
}

/** `true` se il processo è **leader** del proprio gruppo: la sola condizione in cui
 * `kill(-pid, …)` è legittimo. Se non lo è, si segnala il pid: sparare a un numero di
 * gruppo che appartiene a qualcun altro è l'unico modo di uccidere troppo. */
export function isProcessGroupLeader(
  pid: number,
  probe: GroupProbe = DEFAULT_GROUP_PROBE,
): boolean {
  return readProcessGroupId(pid, probe) === pid;
}

function killOutcome(error: unknown): boolean {
  // EPERM = il processo esiste ma non è nostro: c'è, e non dobbiamo dire che è sparito.
  return (error as NodeJS.ErrnoException | null)?.code === "EPERM";
}

/** Esiste ancora quel pid? */
export function isProcessAlive(
  pid: number,
  probe: GroupProbe = DEFAULT_GROUP_PROBE,
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    probe.kill(pid, 0);
    return true;
  } catch (error) {
    return killOutcome(error);
  }
}

/**
 * Esiste ancora **qualcuno** nel gruppo? È la domanda giusta dopo un `SIGTERM`: il leader
 * può essere uscito mentre i figli sono ancora lì, ed è esattamente il caso da chiudere.
 */
export function isGroupAlive(
  pid: number,
  probe: GroupProbe = DEFAULT_GROUP_PROBE,
): boolean {
  if (probe.platform === "win32") return isProcessAlive(pid, probe);
  const target = isProcessGroupLeader(pid, probe) ? -pid : pid;
  try {
    probe.kill(target, 0);
    return true;
  } catch (error) {
    return killOutcome(error);
  }
}

/** Consegna un segnale al gruppo se il pid ne è leader, altrimenti al solo processo. */
export function signalGroupOrProcess(
  pid: number,
  signal: GroupSignal,
  probe: GroupProbe = DEFAULT_GROUP_PROBE,
): SignalOutcome {
  if (probe.platform === "win32") {
    return probe.taskkill(pid, signal === "SIGKILL") ? "group" : "gone";
  }
  const asGroup = isProcessGroupLeader(pid, probe);
  try {
    probe.kill(asGroup ? -pid : pid, signal);
    return asGroup ? "group" : "process";
  } catch (error) {
    return killOutcome(error) ? (asGroup ? "group" : "process") : "gone";
  }
}

export interface EndProcessGroupOptions {
  /** Grazia prima del `SIGKILL`. Default 2 s: la stessa dei provider di riferimento. */
  graceMs?: number;
  /** Quanto si aspetta, dopo il `SIGKILL`, che il sistema lo faccia sparire. */
  settleMs?: number;
  probe?: GroupProbe;
}

export interface EndProcessGroupResult {
  pid: number;
  /** `SIGTERM` consegnato (al gruppo o al processo). */
  signalled: boolean;
  /** È servito `SIGKILL`. */
  killed: boolean;
  /** Durata della chiusura, misura del probe (monotona). */
  ms: number;
  /** Ancora vivo dopo il `SIGKILL` (kernel bloccato in I/O): diagnostica, non un errore. */
  remaining: boolean;
}

async function waitGone(
  alive: () => boolean,
  budgetMs: number,
  probe: GroupProbe,
): Promise<boolean> {
  const deadline = probe.now() + Math.max(0, budgetMs);
  for (;;) {
    if (!alive()) return true;
    const left = deadline - probe.now();
    if (left <= 0) return false;
    await probe.sleep(Math.min(20, left));
  }
}

/**
 * Chiude il gruppo: `SIGTERM`, grazia, `SIGKILL` a chi resta. **Limitata nel tempo** per
 * costruzione: la grazia è un budget condiviso, quindi un figlio che ignora `SIGTERM` non
 * blocca chi chiude — lo uccide e va avanti.
 */
export async function endProcessGroup(
  pid: number,
  options: EndProcessGroupOptions = {},
): Promise<EndProcessGroupResult> {
  const probe = options.probe ?? DEFAULT_GROUP_PROBE;
  const graceMs = options.graceMs ?? GROUP_KILL_GRACE_MS;
  const settleMs = options.settleMs ?? 250;
  const startedAt = probe.now();
  const alive = (): boolean => isGroupAlive(pid, probe);

  if (!alive()) {
    return { pid, signalled: false, killed: false, ms: 0, remaining: false };
  }

  const signalled = signalGroupOrProcess(pid, "SIGTERM", probe) !== "gone";
  if (await waitGone(alive, graceMs, probe)) {
    return {
      pid,
      signalled,
      killed: false,
      ms: Math.round(probe.now() - startedAt),
      remaining: false,
    };
  }

  signalGroupOrProcess(pid, "SIGKILL", probe);
  const gone = await waitGone(alive, settleMs, probe);
  return {
    pid,
    signalled,
    killed: true,
    ms: Math.round(probe.now() - startedAt),
    remaining: !gone,
  };
}

export interface SpawnInOwnGroupOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdio?: "ignore" | "pipe" | "inherit";
}

/**
 * Spawna un processo che è **leader del proprio gruppo** (`setsid` su POSIX).
 *
 * È il punto in cui «un comando di un turno» diventa una cosa che si può chiudere in
 * blocco. Chi spawna non deve fare nient'altro: la chiusura è `endProcessGroup(pid)`.
 */
export function spawnInOwnGroup(
  command: string,
  args: string[] = [],
  options: SpawnInOwnGroupOptions = {},
): ChildProcess {
  return spawn(command, args, {
    detached: PROCESS_GROUP_SUPPORTED,
    stdio: options.stdio ?? "ignore",
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(options.env ? { env: options.env as NodeJS.ProcessEnv } : {}),
  });
}

/** L'uscita come promise: `code` è `null` quando il processo è morto per segnale. */
export function waitForExit(child: ChildProcess): Promise<number | null> {
  /*
   * Già uscito — con un codice **o per segnale**. `exitCode` resta `null` quando il figlio muore
   * di segnale, ed è il caso normale dopo `endProcessGroup` (SIGTERM/SIGKILL): guardando solo
   * `exitCode` si aspettava un evento `exit` che era già passato, e la promessa non si risolveva
   * mai. Su Windows non si vedeva (taskkill lascia un codice); nel container POSIX sì: i test del
   * gruppo andavano in timeout a 20 s, e un chiamante che chiude e poi aspetta restava appeso.
   */
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(child.exitCode);
  }
  return new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
    child.once("error", () => resolve(null));
  });
}
