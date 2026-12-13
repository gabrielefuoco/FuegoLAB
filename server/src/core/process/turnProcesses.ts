/**
 * I processi di **un turno**, che si spengono con il turno (ticket `156`, metà «processi»).
 *
 * Il registro esiste perché «il turno è finito» e «i suoi processi sono finiti» non sono lo
 * stesso evento: un `pip install`, un `ffmpeg`, un server avviato per sbaglio continuano a
 * girare dopo l'ultimo token, e nessuno li chiude. Questo oggetto è l'unico posto in cui
 * «cosa ha avviato questo turno» è scritto, e la sua API è deliberatamente di due verbi:
 *
 * - `start` / `trackCloser` — registra un processo (o una chiusura cooperativa, come
 *   l'abort di un comando che gira nell'officina);
 * - `close` — chiude tutto, con `SIGTERM`, **una** grazia di 2 s condivisa e `SIGKILL` a
 *   chi resta.
 *
 * La grazia è condivisa di proposito: se fosse per processo, un figlio lento moltiplicato
 * per dieci comandi bloccherebbe la chiusura del turno. `close()` è limitata nel tempo per
 * costruzione (grazia + settle), idempotente, e non lancia mai: chiudere non è un'operazione
 * che può fallire il turno che sta chiudendo.
 *
 * `closeInBackground()` esiste perché il `release()` di un turno è **sincrono** (contratto
 * del Core) e non deve aspettare due secondi: consegna `SIGTERM` subito e lascia che la
 * grazia scada da sola. Chi ha bisogno della prova (shutdown, test) usa `close()`.
 */

import type { ChildProcess } from "node:child_process";
import {
  DEFAULT_GROUP_PROBE,
  GROUP_KILL_GRACE_MS,
  isGroupAlive,
  signalGroupOrProcess,
  spawnInOwnGroup,
  waitForExit,
  type GroupProbe,
  type SpawnInOwnGroupOptions,
} from "@fuegolab/shared/process";

/** Ciò che un turno ha avviato: un processo con un gruppo, o una chiusura cooperativa. */
type Entry =
  | { kind: "process"; pid: number; label: string }
  | { kind: "closer"; label: string; stop: () => void };

export interface TurnProcessesOptions {
  /**
   * Grazia condivisa prima del `SIGKILL`. Default 2 s. Un turno che si chiude non aspetta
   * mai più di `graceMs + settleMs`, qualunque cosa stia girando.
   */
  graceMs?: number;
  /** Attesa dopo il `SIGKILL` (default 250 ms): serve solo a leggere l'esito. */
  settleMs?: number;
  probe?: GroupProbe;
}

export interface TurnProcessesReport {
  /** Chiusi senza bisogno di `SIGKILL`: processi usciti nella grazia + chiusure cooperative. */
  closed: number;
  /** Quanti hanno richiesto il `SIGKILL`. */
  killed: number;
  /** Ancora vivi dopo il `SIGKILL` (I/O bloccato nel kernel). Diagnostica, non errore. */
  remaining: number;
  /** Durata della chiusura (orologio monotono del probe). */
  ms: number;
}

export const EMPTY_TURN_PROCESSES_REPORT: TurnProcessesReport = {
  closed: 0,
  killed: 0,
  remaining: 0,
  ms: 0,
};

/** Il figlio avviato dal turno: quel che serve a chi lo ha lanciato, e niente di più. */
export interface TurnChild {
  pid: number;
  command: string;
  /** Uscita del processo leader. Non dice niente sui nipoti: quelli li chiude `close()`. */
  exited: Promise<number | null>;
}

export class TurnProcesses {
  private readonly entries: Entry[] = [];
  private readonly children = new Map<number, ChildProcess>();
  private readonly graceMs: number;
  private readonly settleMs: number;
  private readonly probe: GroupProbe;
  private closing: Promise<TurnProcessesReport> | null = null;
  private background: Promise<TurnProcessesReport> | null = null;

  constructor(options: TurnProcessesOptions = {}) {
    this.graceMs = options.graceMs ?? GROUP_KILL_GRACE_MS;
    this.settleMs = options.settleMs ?? 250;
    this.probe = options.probe ?? DEFAULT_GROUP_PROBE;
  }

  /**
   * Avvia un processo **leader del proprio gruppo** e lo registra nel turno. Alla chiusura
   * del turno il gruppo riceve `SIGTERM`: anche i nipoti che il comando ha generato.
   */
  start(
    command: string,
    args: string[] = [],
    options: SpawnInOwnGroupOptions = {},
  ): TurnChild {
    const child = spawnInOwnGroup(command, args, options);
    const pid = child.pid;
    const label = [command, ...args].join(" ");
    if (pid === undefined) {
      throw new Error(`Impossibile avviare "${label}": nessun pid`);
    }
    this.children.set(pid, child);
    this.entries.push({ kind: "process", pid, label });
    const exited = waitForExit(child).finally(() => {
      this.children.delete(pid);
      this.forget(pid);
    });
    return { pid, command: label, exited };
  }

  /**
   * Registra un processo avviato **altrove** (un `docker exec`, un comando che l'adapter
   * ha lanciato prima di avere il registro). Alla chiusura del turno riceve `SIGTERM`
   * come gli altri: il registro non chiede chi l'ha creato.
   */
  trackProcess(input: { pid: number; label?: string }): () => void {
    const entry: Extract<Entry, { kind: "process" }> = {
      kind: "process",
      pid: input.pid,
      label: input.label ?? `pid ${input.pid}`,
    };
    this.entries.push(entry);
    return () => {
      const index = this.entries.indexOf(entry);
      if (index >= 0) this.entries.splice(index, 1);
    };
  }

  /**
   * Registra una chiusura **cooperativa** che non ha un pid nostro: il comando che gira
   * nell'officina è un processo del container, quindi la cosa da fare qui è chiudere la
   * connessione HTTP (l'executor, dall'altra parte, chiude il gruppo del comando).
   * Restituisce la funzione per de-registrarla a fine comando.
   */
  trackCloser(stop: () => void, label = "sandbox-command"): () => void {
    const entry: Entry = { kind: "closer", label, stop };
    this.entries.push(entry);
    return () => {
      const index = this.entries.indexOf(entry);
      if (index >= 0) this.entries.splice(index, 1);
    };
  }

  /** Quante cose sono registrate adesso (osservabilità e test). */
  get size(): number {
    return this.entries.length;
  }

  /** I pid registrati: serve ai test e alla diagnostica, non al flusso del turno. */
  pids(): number[] {
    return this.entries
      .filter((entry): entry is Extract<Entry, { kind: "process" }> => entry.kind === "process")
      .map((entry) => entry.pid);
  }

  /** Chiude tutto e **aspetta** (entro la grazia). Idempotente: la seconda chiamata è la stessa. */
  close(): Promise<TurnProcessesReport> {
    if (!this.closing) this.closing = this.performClose();
    return this.closing;
  }

  /**
   * Chiude tutto **senza aspettare**: `SIGTERM` subito, `SIGKILL` quando la grazia scade.
   * È la forma che usa il `release()` sincrono del turno; il turno non aspetta un figlio
   * lento, e il processo host che chiude non lascia orfani dietro di sé.
   *
   * Il lavoro parte al tick dopo: consegnare `SIGTERM` su Windows è un `taskkill` (una
   * `spawnSync`, ~150 ms) e il `release()` di un turno non deve pagarla sul thread che
   * serve la richiesta. Su POSIX sarebbe un `kill(-pgid)` immediato, ma la forma resta
   * una sola per non avere due semantiche.
   */
  closeInBackground(): void {
    if (this.background || this.closing) return;
    this.background = new Promise<TurnProcessesReport>((resolve) => {
      setTimeout(() => {
        void this.close().then(resolve);
      }, 0);
    });
  }

  /** La chiusura in corso, se c'è: chi vuole aspettarla (shutdown) la usa. */
  whenClosed(): Promise<TurnProcessesReport> | null {
    return this.closing ?? this.background;
  }

  private forget(pid: number): void {
    const index = this.entries.findIndex(
      (entry) => entry.kind === "process" && entry.pid === pid,
    );
    if (index >= 0) this.entries.splice(index, 1);
  }

  private async performClose(): Promise<TurnProcessesReport> {
    const startedAt = this.probe.now();
    const snapshot = [...this.entries];

    const processes = snapshot.filter(
      (entry): entry is Extract<Entry, { kind: "process" }> => entry.kind === "process",
    );
    const closers = snapshot.filter(
      (entry): entry is Extract<Entry, { kind: "closer" }> => entry.kind === "closer",
    );

    // Prima la parte cooperativa (abort HTTP, cancel dello stream): è immediata, e nel caso
    // dell'officina è quella che fa chiudere il gruppo **nel** container, dove vive davvero.
    let closed = 0;
    for (const closer of closers) {
      try {
        closer.stop();
        closed += 1;
      } catch {
        // un abort che fallisce non deve fermare gli altri
      }
      const index = this.entries.indexOf(closer);
      if (index >= 0) this.entries.splice(index, 1);
    }

    if (processes.length === 0) {
      return { closed, killed: 0, remaining: 0, ms: Math.round(this.probe.now() - startedAt) };
    }

    for (const entry of processes) {
      signalGroupOrProcess(entry.pid, "SIGTERM", this.probe);
    }

    const survivors = await this.waitGone(processes, this.graceMs);
    closed += processes.length - survivors.length;

    if (survivors.length > 0) {
      for (const entry of survivors) {
        signalGroupOrProcess(entry.pid, "SIGKILL", this.probe);
      }
      await this.waitGone(survivors, this.settleMs);
    }

    return {
      closed,
      killed: survivors.length,
      remaining: survivors.filter((entry) => isGroupAlive(entry.pid, this.probe)).length,
      ms: Math.round(this.probe.now() - startedAt),
    };
  }

  /**
   * Aspetta, **con un budget solo per tutti**, che i gruppi spariscano. Ritorna quelli
   * ancora vivi allo scadere: sono i candidati al `SIGKILL`.
   */
  private async waitGone(
    entries: Array<Extract<Entry, { kind: "process" }>>,
    budgetMs: number,
  ): Promise<Array<Extract<Entry, { kind: "process" }>>> {
    const deadline = this.probe.now() + Math.max(0, budgetMs);
    let pending = entries;
    for (;;) {
      pending = pending.filter((entry) => isGroupAlive(entry.pid, this.probe));
      if (pending.length === 0) return pending;
      const left = deadline - this.probe.now();
      if (left <= 0) return pending;
      await this.probe.sleep(Math.min(20, left));
    }
  }
}
