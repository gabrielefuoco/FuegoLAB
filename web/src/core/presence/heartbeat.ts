import type { PresenceBeat } from "./beat";

/**
 * Il **battito di presenza** (ticket 190), senza React e senza browser: tutto quello che
 * tocca lo inietti (`doc`, `win`, `timers`), così un test lo guida con un orologio finto
 * invece di aspettare 20 secondi.
 *
 * Le regole, una per una:
 *
 * 1. **solo in primo piano** — `document.visibilityState === "visible"` **e** finestra con
 *    focus. Tab in background o finestra senza focus: nessun battito, nessun timer;
 * 2. **bassa frequenza** — un battito subito quando si torna in primo piano, poi uno ogni
 *    `PRESENCE_INTERVAL_MS` (20 s). Il server tiene il battito 45 s
 *    (`PRESENCE_TTL_MS`), quindi un battito perso non spegne la presenza e due battiti
 *    saltati la spengono entro il TTL;
 * 3. **si smette davvero** — `visibilitychange` (hidden), `blur`: il timer si cancella, non
 *    resta un intervallo che continua a girare a vuoto.
 *
 * Il cuore non conosce la rete: `send` è iniettata (nell'app è `sendPresenceBeat`).
 */

/**
 * Ogni quanto ribattere mentre la finestra è in primo piano. 20 s contro un TTL di 45 s:
 * un battito perso lo si perdona, e il traffico è ~un JSON minuscolo ogni 20 secondi.
 */
export const PRESENCE_INTERVAL_MS = 20_000;

/** Solo i metodi che servono di `document`/`window`: un globale vero o un finto nei test. */
export interface PresenceEventSource {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface PresenceDocument extends PresenceEventSource {
  readonly visibilityState: string;
  /** Assente in un finto documento: si assume «con focus». */
  hasFocus?: () => boolean;
}

export interface PresenceTimers {
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

export interface PresenceHeartbeatDeps {
  /** Cosa si sta guardando adesso; `null` = niente da dichiarare (nessun battito). */
  readTarget: () => PresenceBeat | null;
  /** Invia il battito. Un errore sincrono non ferma il cuore (è best effort). */
  send: (beat: PresenceBeat) => void;
  /** Ritmo del battito in primo piano. Default: `PRESENCE_INTERVAL_MS`. */
  intervalMs?: number;
  /** Documento e finestra: default i globali del browser, iniettabili nei test. */
  doc?: PresenceDocument;
  win?: PresenceEventSource;
  /** Timer: default i globali, iniettabili nei test. */
  timers?: PresenceTimers;
}

const defaultTimers: PresenceTimers = {
  setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
  clearInterval: (handle) =>
    globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};

export class PresenceHeartbeat {
  private readonly readTarget: () => PresenceBeat | null;
  private readonly send: (beat: PresenceBeat) => void;
  private readonly intervalMs: number;
  private readonly doc: PresenceDocument | null;
  private readonly win: PresenceEventSource | null;
  private readonly timers: PresenceTimers;

  private timer: unknown = null;
  private focused = true;
  private running = false;

  constructor(deps: PresenceHeartbeatDeps) {
    this.readTarget = deps.readTarget;
    this.send = deps.send;
    this.intervalMs = deps.intervalMs ?? PRESENCE_INTERVAL_MS;
    // I globali si leggono qui, non a livello di modulo: i test che importano il modulo
    // senza DOM (o con un DOM finto) non devono dipendere dall'ordine degli import.
    this.doc =
      deps.doc ?? (typeof document === "undefined" ? null : (document as PresenceDocument));
    this.win =
      deps.win ?? (typeof window === "undefined" ? null : (window as PresenceEventSource));
    this.timers = deps.timers ?? defaultTimers;
  }

  /** Attacca gli ascoltatori e, se la finestra è già in primo piano, batte subito. */
  start(): void {
    if (this.running) return;
    if (!this.doc || !this.win) return;
    this.running = true;
    this.focused = this.doc.hasFocus?.() ?? true;
    this.doc.addEventListener("visibilitychange", this.onVisibilityChange);
    this.win.addEventListener("focus", this.onFocus);
    this.win.addEventListener("blur", this.onBlur);
    this.sync();
  }

  /** Stacca tutto e cancella il timer: da qui in poi nessun battito, nemmeno in volo. */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.doc?.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.win?.removeEventListener("focus", this.onFocus);
    this.win?.removeEventListener("blur", this.onBlur);
    this.stopTimer();
  }

  /** `true` se il cuore sta battendo adesso (primo piano e timer attivo). */
  isBeating(): boolean {
    return this.timer !== null;
  }

  private foreground(): boolean {
    return this.doc !== null && this.doc.visibilityState === "visible" && this.focused;
  }

  private sync(): void {
    if (!this.running) return;
    if (this.foreground()) this.begin();
    else this.stopTimer();
  }

  private begin(): void {
    if (this.timer !== null) return;
    // Subito: chi torna in primo piano non deve aspettare il primo giro dell'intervallo.
    this.beat();
    this.timer = this.timers.setInterval(this.onTick, this.intervalMs);
  }

  private stopTimer(): void {
    if (this.timer === null) return;
    this.timers.clearInterval(this.timer);
    this.timer = null;
  }

  private beat(): void {
    // Difesa: un tick in ritardo non deve battere dopo che la finestra è andata via.
    if (!this.foreground()) return;
    const target = this.readTarget();
    if (!target) return;
    try {
      this.send(target);
    } catch {
      // Best effort: un battito perso è una notifica in più, non un errore da mostrare.
    }
  }

  private readonly onVisibilityChange = (): void => {
    this.sync();
  };

  private readonly onFocus = (): void => {
    this.focused = true;
    this.sync();
  };

  private readonly onBlur = (): void => {
    this.focused = false;
    this.sync();
  };

  private readonly onTick = (): void => {
    this.beat();
  };
}
