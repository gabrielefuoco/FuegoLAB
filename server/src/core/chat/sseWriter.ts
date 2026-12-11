import type { SseEvent } from "@fuegolab/shared/sse";

/** Sink SSE minimale: quanto basta per non dipendere da Hono (e per testarlo). */
export interface SseSink {
  writeSSE: (msg: { event: string; data: string }) => Promise<unknown>;
  writeRaw: (chunk: string) => Promise<unknown>;
  isClosed: () => boolean;
}

export interface BoundedSseWriterOptions {
  /** Slot massimi in coda (default 64). Il testo non viene mai perso, i thinking sì. */
  maxQueueSize?: number;
  /** Da questa profondità i `thinking_delta` nuovi vengono scartati (default metà coda). */
  thinkingDropThreshold?: number;
}

export interface SseWriterStats {
  enqueued: number;
  written: number;
  heartbeats: number;
  /** `text_delta` fusi nello slot già in coda: il testo finale non cambia. */
  coalescedTextDeltas: number;
  /** `thinking_delta` scartati perché la coda era sotto pressione. */
  droppedThinkingDeltas: number;
  /** `thinking_start` / `thinking_end` scartati per fare spazio a un evento critico. */
  droppedThinkingEvents: number;
  /** Heartbeat scartati per fare spazio a un evento critico. */
  droppedHeartbeats: number;
  /**
   * Eventi non critici entrati comunque oltre il tetto (coda piena di soli eventi
   * critici). Non dovrebbe accadere: se accade, `maxObservedQueueDepth` lo dice.
   */
  overflowedQueue: number;
  maxObservedQueueDepth: number;
}

/** Eventi che **non** si droppano mai, nemmeno a coda piena. */
const UNDROPPABLE_EVENTS = new Set<SseEvent["event"]>([
  "turn_start",
  "steer_queued",
  "tool_start",
  "tool_end",
  // La compaction cambia il contesto del turno: perdere il divisore vorrebbe dire non
  // poter spiegare perché il modello "ha dimenticato" la conversazione precedente.
  "compaction_start",
  "compaction_end",
  "hitl_proposed",
  "attachment_delivered",
  "turn_end",
  "error",
]);

type QueueItem =
  | { kind: "event"; ev: SseEvent }
  | { kind: "heartbeat" };

const isThinkingItem = (item: QueueItem): boolean =>
  item.kind === "event" &&
  (item.ev.event === "thinking_delta" ||
    item.ev.event === "thinking_start" ||
    item.ev.event === "thinking_end");

/**
 * Writer SSE con backpressure reale per singolo turno.
 *
 * - **Coda limitata**: `maxQueueSize` slot. Il pump scrive un frame alla volta, quindi un
 *   client lento fa crescere la coda, non la memoria: quando è piena si droppa o si fonde.
 * - **Coalescing**: i `text_delta` consecutivi in coda diventano un solo frame. Il testo
 *   consegnato è identico, i frame sono molti meno.
 * - **Drop controllato**: a coda piena si buttano heartbeat e thinking (il pensiero non è
 *   la risposta). `text_delta` e gli eventi critici (`turn_end`, `error`, `hitl_proposed`,
 *   `attachment_delivered`, `compaction_start`/`compaction_end`, …) non si droppano
 *   **mai**, nemmeno oltre il tetto.
 * - **Statistiche**: `maxObservedQueueDepth`, `coalescedTextDeltas`,
 *   `droppedThinkingDeltas` e compagne.
 */
export class BoundedSseWriter {
  private readonly queue: QueueItem[] = [];
  private readonly maxQueueSize: number;
  private readonly thinkingDropThreshold: number;
  private pumping = false;
  private closed = false;
  private drainResolvers: Array<() => void> = [];

  readonly stats: SseWriterStats = {
    enqueued: 0,
    written: 0,
    heartbeats: 0,
    coalescedTextDeltas: 0,
    droppedThinkingDeltas: 0,
    droppedThinkingEvents: 0,
    droppedHeartbeats: 0,
    overflowedQueue: 0,
    maxObservedQueueDepth: 0,
  };

  constructor(
    private readonly sink: SseSink,
    options: BoundedSseWriterOptions = {},
  ) {
    this.maxQueueSize = Math.max(2, options.maxQueueSize ?? 64);
    const threshold =
      options.thinkingDropThreshold ?? Math.floor(this.maxQueueSize / 2);
    this.thinkingDropThreshold = Math.min(
      this.maxQueueSize,
      Math.max(1, threshold),
    );
  }

  /** Il client si è disconnesso (o il turno è finito): coda svuotata, drain sbloccato. */
  markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.queue.length = 0;
    this.resolveDrains();
  }

  /**
   * Heartbeat SSE (`: ping`). Se la coda non è vuota lo stream sta già scrivendo: un ping
   * in più non serve a nessuno.
   */
  enqueueHeartbeat(): void {
    if (this.closed || this.sink.isClosed()) return;
    if (this.queue.length > 0) return;
    this.queue.push({ kind: "heartbeat" });
    this.bumpDepth();
    this.kickPump();
  }

  enqueue(ev: SseEvent): void {
    if (this.closed || this.sink.isClosed()) return;
    this.stats.enqueued += 1;

    if (ev.event === "thinking_delta") {
      // Sotto pressione il pensiero è la prima cosa che si perde.
      if (this.queue.length >= this.thinkingDropThreshold) {
        this.stats.droppedThinkingDeltas += 1;
        return;
      }
      const last = this.queue[this.queue.length - 1];
      if (last?.kind === "event" && last.ev.event === "thinking_delta") {
        last.ev = {
          event: "thinking_delta",
          data: { delta: last.ev.data.delta + ev.data.delta },
        };
        return;
      }
      this.push({ kind: "event", ev });
      return;
    }

    if (ev.event === "text_delta") {
      // Fusione: il testo resta identico, occupa uno slot solo.
      const last = this.queue[this.queue.length - 1];
      if (last?.kind === "event" && last.ev.event === "text_delta") {
        last.ev = {
          event: "text_delta",
          data: { delta: last.ev.data.delta + ev.data.delta },
        };
        this.stats.coalescedTextDeltas += 1;
        return;
      }
      // A coda piena il testo non si droppa mai: se davanti all'ultimo `text_delta` ci
      // sono solo thinking (droppabili) si fonde lì, liberando gli slot intermedi.
      if (
        this.queue.length >= this.maxQueueSize &&
        this.mergeTextUnderPressure(ev.data.delta)
      ) {
        this.stats.coalescedTextDeltas += 1;
        return;
      }
      if (this.queue.length >= this.maxQueueSize) this.makeRoom();
      this.push({ kind: "event", ev });
      return;
    }

    // Eventi strutturali: mai droppati, si fa spazio togliendo un thinking o un ping.
    if (this.queue.length >= this.maxQueueSize) this.makeRoom();
    this.push({ kind: "event", ev });
  }

  /** Attende che la coda sia stata scritta (o che lo stream si chiuda). */
  drain(): Promise<void> {
    if (!this.pumping && this.queue.length === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.drainResolvers.push(resolve);
    });
  }

  /**
   * A coda piena, fonde il nuovo testo nell'ultimo `text_delta` già accodato **solo se**
   * fra i due ci sono esclusivamente thinking/heartbeat: quelli si possono droppare senza
   * cambiare né il testo né l'ordine degli eventi strutturali.
   */
  private mergeTextUnderPressure(delta: string): boolean {
    let target = -1;
    for (let i = this.queue.length - 1; i >= 0; i -= 1) {
      const item = this.queue[i]!;
      if (item.kind === "event" && item.ev.event === "text_delta") {
        target = i;
        break;
      }
    }
    if (target === -1) return false;

    for (let i = target + 1; i < this.queue.length; i += 1) {
      const item = this.queue[i]!;
      if (!isThinkingItem(item) && item.kind !== "heartbeat") return false;
    }

    // Via i droppabili in mezzo (dal fondo, così gli indici restano validi).
    for (let i = this.queue.length - 1; i > target; i -= 1) {
      const item = this.queue[i]!;
      if (item.kind === "heartbeat") {
        this.stats.droppedHeartbeats += 1;
      } else if (item.kind === "event" && item.ev.event === "thinking_delta") {
        this.stats.droppedThinkingDeltas += 1;
      } else {
        this.stats.droppedThinkingEvents += 1;
      }
      this.queue.splice(i, 1);
    }

    const item = this.queue[target]!;
    if (item.kind !== "event" || item.ev.event !== "text_delta") return false;
    item.ev = {
      event: "text_delta",
      data: { delta: item.ev.data.delta + delta },
    };
    return true;
  }

  private makeRoom(): void {
    // Ordine di sacrificio: thinking_delta, poi heartbeat, poi thinking_start/end.
    let idx = this.queue.findIndex(
      (item) => item.kind === "event" && item.ev.event === "thinking_delta",
    );
    if (idx !== -1) {
      this.queue.splice(idx, 1);
      this.stats.droppedThinkingDeltas += 1;
      return;
    }
    idx = this.queue.findIndex((item) => item.kind === "heartbeat");
    if (idx !== -1) {
      this.queue.splice(idx, 1);
      this.stats.droppedHeartbeats += 1;
      return;
    }
    idx = this.queue.findIndex(isThinkingItem);
    if (idx !== -1) {
      this.queue.splice(idx, 1);
      this.stats.droppedThinkingEvents += 1;
      return;
    }
    // Coda piena di soli eventi critici: chi arriva resta comunque (mai drop).
    this.stats.overflowedQueue += 1;
  }

  private push(item: QueueItem): void {
    this.queue.push(item);
    this.bumpDepth();
    this.kickPump();
  }

  private bumpDepth(): void {
    if (this.queue.length > this.stats.maxObservedQueueDepth) {
      this.stats.maxObservedQueueDepth = this.queue.length;
    }
  }

  private resolveDrains(): void {
    while (this.drainResolvers.length > 0) {
      this.drainResolvers.shift()!();
    }
  }

  private kickPump(): void {
    if (this.pumping) return;
    this.pumping = true;

    void (async () => {
      try {
        while (!this.closed && !this.sink.isClosed() && this.queue.length > 0) {
          const item = this.queue.shift()!;
          try {
            if (item.kind === "heartbeat") {
              await this.sink.writeRaw(": ping\n\n");
              this.stats.heartbeats += 1;
            } else {
              await this.sink.writeSSE({
                event: item.ev.event,
                data: JSON.stringify(item.ev.data),
              });
              this.stats.written += 1;
            }
          } catch {
            // Il client non c'è più: niente da salvare, niente da aspettare.
            this.closed = true;
            this.queue.length = 0;
            break;
          }
        }
      } finally {
        this.pumping = false;
        if (this.queue.length === 0 || this.closed || this.sink.isClosed()) {
          this.resolveDrains();
        } else {
          this.kickPump();
        }
      }
    })();
  }
}
