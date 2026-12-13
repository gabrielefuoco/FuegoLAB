/**
 * Metriche applicative del Core (ticket 138, review Q18 §1).
 *
 * **Sono in memoria**: si azzerano a ogni riavvio del processo. Non sono uno storico —
 * i totali durevoli restano in `chat_turns` (SQLite). Servono a rispondere in un `curl`
 * alle domande che oggi richiedono `docker logs`: quanti turni al minuto, la latenza p95,
 * i token per turno, il tasso d'errore per tool, la profondità massima della coda SSE,
 * quanti turni sono attivi e quanta RAM usa il processo.
 *
 * Nessuna dipendenza, nessuna allocazione per campione registrato (ring-buffer
 * preallocato) e nessun contenuto di messaggio: solo contatori e numeri.
 */

import { isClientVersionSupported, MIN_SUPPORTED_CLIENT } from "@fuegolab/shared/version";

export interface LatencyStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface TokenStats {
  count: number;
  avg: number;
  p95: number;
  total: number;
}

export interface TurnMetricsSnapshot {
  started: number;
  completed: number;
  aborted: number;
  failed: number;
  timedOut: number;
  perMinuteLast5m: number;
  latency: LatencyStats;
  tokensPerTurn: TokenStats;
}

export interface ToolMetricsSnapshot {
  callsTotal: number;
  errorsTotal: number;
  errorRate: number;
  byTool: Record<string, { calls: number; errors: number }>;
}

export interface SseMetricsSnapshot {
  activeStreams: number;
  maxObservedQueueDepth: number;
  coalescedTextDeltas: number;
  droppedThinkingDeltas: number;
  /** Codici degli eventi `error` SSE emessi (`TURN_TIMEOUT`, `AGENT_ERROR`, …). */
  errorCodes: Record<string, number>;
}

export interface PoolMetricsSnapshot {
  /** Turni attivi in questo istante (`PiSessionHost.getActiveTurnCount()`). */
  activeTurns: number;
  /** Tetto ai turni simultanei (`maxConcurrentTurns`, ticket 142). */
  maxTurns: number;
  /** RSS del processo in MB: la metrica che dice se il container sta per finire la RAM. */
  rssMb: number;
}

/**
 * Chi parla con questo server e con quale versione del protocollo (ticket 157).
 *
 * È il pezzo che rende viva la regola: senza il conteggio, `MIN_SUPPORTED_CLIENT` non si può
 * alzare con cognizione — si alzerebbe a naso, rompendo la PWA di qualcuno. `byVersion` ha
 * una chiave per versione dichiarata più `0` = «non dichiarata» (header assente o invalido).
 */
export interface ClientVersionSnapshot {
  /** Richieste per versione dichiarata (`"1"`, `"2"`, …); `"0"` = non dichiarata. */
  byVersion: Record<string, number>;
  /** Richieste da un client sotto il minimo servito: da guardare prima di alzare la soglia. */
  belowMinimum: number;
  minSupported: number;
}

/** Snapshot JSON-serializzabile: è il corpo di `GET /api/metrics`. */
export interface CoreMetricsSnapshot {
  uptimeSec: number;
  turns: TurnMetricsSnapshot;
  tools: ToolMetricsSnapshot;
  sse: SseMetricsSnapshot;
  pool: PoolMetricsSnapshot;
  clients: ClientVersionSnapshot;
}

/** Statistiche del writer SSE che le metriche consumano (sottoinsieme di `SseWriterStats`). */
export interface SseStreamStats {
  maxObservedQueueDepth: number;
  coalescedTextDeltas: number;
  droppedThinkingDeltas: number;
}

export type TurnEndStatus = "completed" | "aborted" | "failed";

export interface TurnEndParams {
  status: TurnEndStatus;
  /** `true` se il turno è finito per timeout (`TURN_TIMEOUT`, ticket 125). */
  timedOut?: boolean;
  durationMs: number;
  /** Token di contesto a fine turno (`getContextUsage()?.tokens`), se disponibile. */
  contextTokens?: number | null;
}

export interface PoolSnapshotInput {
  activeTurns: number;
  maxTurns: number;
}

const DEFAULT_SAMPLE_CAPACITY = 500;
const RATE_WINDOW_MS = 5 * 60_000;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Campioni circolari degli ultimi `capacity` valori. `record()` scrive in uno slot
 * preallocato (nessuna allocazione, nessuna crescita illimitata); i percentili si
 * calcolano **solo** quando qualcuno chiede lo snapshot.
 */
export class RollingSamples {
  private readonly buf: number[];
  private readonly capacity: number;
  private cursor = 0;
  private filled = 0;
  private totalCount = 0;
  private totalSum = 0;

  constructor(capacity: number = DEFAULT_SAMPLE_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.buf = new Array<number>(this.capacity);
  }

  record(value: number): void {
    // Un campione non finito (timer rotto, contatore NaN) non deve avvelenare i percentili.
    if (!Number.isFinite(value) || value < 0) return;
    this.buf[this.cursor] = value;
    this.cursor = (this.cursor + 1) % this.capacity;
    if (this.filled < this.capacity) this.filled += 1;
    this.totalCount += 1;
    this.totalSum += value;
  }

  get count(): number {
    return this.totalCount;
  }

  private sorted(): number[] {
    return this.buf.slice(0, this.filled).sort((a, b) => a - b);
  }

  private percentileOf(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
    );
    return round1(sorted[idx]!);
  }

  /** `count` è il totale dei campioni (anche quelli usciti dal ring), non `filled`. */
  stats(): LatencyStats {
    if (this.filled === 0) return { count: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
    const sorted = this.sorted();
    return {
      count: this.totalCount,
      p50Ms: this.percentileOf(sorted, 50),
      p95Ms: this.percentileOf(sorted, 95),
      maxMs: round1(sorted[sorted.length - 1]!),
    };
  }

  tokenSummary(): TokenStats {
    if (this.filled === 0) return { count: 0, avg: 0, p95: 0, total: 0 };
    const sorted = this.sorted();
    return {
      count: this.totalCount,
      avg:
        this.totalCount > 0
          ? Math.round(this.totalSum / this.totalCount)
          : 0,
      p95: Math.round(this.percentileOf(sorted, 95)),
      total: Math.round(this.totalSum),
    };
  }
}

/**
 * Registro delle metriche del Core. Una sola istanza per `createCore`, passata alle
 * rotte come dipendenza esplicita: **niente singleton all'import** (due core nello
 * stesso processo non si mescolano le metriche, e i test partono da zero).
 */
export class MetricsRegistry {
  private readonly startedAtMs: number;
  private readonly recentTurnTimestamps: number[] = [];
  private readonly turnLatency: RollingSamples;
  private readonly turnTokens: RollingSamples;

  private turnsStarted = 0;
  private turnsCompleted = 0;
  private turnsAborted = 0;
  private turnsFailed = 0;
  private turnsTimedOut = 0;

  private toolCalls = 0;
  private toolErrors = 0;
  private readonly byTool = new Map<string, { calls: number; errors: number }>();

  private activeStreams = 0;
  private maxQueueDepth = 0;
  private coalescedText = 0;
  private droppedThinking = 0;
  private readonly sseErrorCodes = new Map<string, number>();

  private clientsBelowMinimum = 0;
  private readonly clientsByVersion = new Map<number, number>();

  constructor(options: { startedAtMs?: number; sampleCapacity?: number } = {}) {
    this.startedAtMs = options.startedAtMs ?? Date.now();
    this.turnLatency = new RollingSamples(options.sampleCapacity);
    this.turnTokens = new RollingSamples(options.sampleCapacity);
  }

  /** Un turno è stato accettato: il denominatore di "turni al minuto" parte qui. */
  onTurnStart(nowMs: number = Date.now()): void {
    this.turnsStarted += 1;
    this.recentTurnTimestamps.push(nowMs);
    this.pruneRecentTurns(nowMs);
  }

  onTurnEnd(params: TurnEndParams): void {
    if (params.status === "completed") this.turnsCompleted += 1;
    else if (params.status === "aborted") this.turnsAborted += 1;
    else this.turnsFailed += 1;
    if (params.timedOut) this.turnsTimedOut += 1;

    this.turnLatency.record(params.durationMs);
    if (
      typeof params.contextTokens === "number" &&
      Number.isFinite(params.contextTokens) &&
      params.contextTokens > 0
    ) {
      this.turnTokens.record(params.contextTokens);
    }
  }

  /** `tool_execution_end`: un tool che finisce, ok o in errore. */
  onToolEnd(toolName: string, ok: boolean): void {
    this.toolCalls += 1;
    if (!ok) this.toolErrors += 1;
    const entry = this.byTool.get(toolName);
    if (entry) {
      entry.calls += 1;
      if (!ok) entry.errors += 1;
    } else {
      this.byTool.set(toolName, { calls: 1, errors: ok ? 0 : 1 });
    }
  }

  /** Uno stream SSE (turno o `/compact`) è stato aperto. */
  onStreamOpen(): void {
    this.activeStreams += 1;
  }

  /** Lo stream si chiude: si accumulano le statistiche del `BoundedSseWriter`. */
  onStreamClose(stats: SseStreamStats): void {
    this.activeStreams = Math.max(0, this.activeStreams - 1);
    if (stats.maxObservedQueueDepth > this.maxQueueDepth) {
      this.maxQueueDepth = stats.maxObservedQueueDepth;
    }
    this.coalescedText += stats.coalescedTextDeltas;
    this.droppedThinking += stats.droppedThinkingDeltas;
  }

  /** Un evento `error` SSE è stato emesso: si conta il codice, mai il messaggio. */
  onSseError(code: string): void {
    this.sseErrorCodes.set(code, (this.sseErrorCodes.get(code) ?? 0) + 1);
  }

  /**
   * Una richiesta ha dichiarato `X-Client-Version` (o non l'ha dichiarata: `0`). Si conta
   * **sempre**, anche quando la versione è sotto il minimo: il conteggio è la ragione per
   * cui il server logga e non rifiuta (ticket 157).
   */
  onClientVersion(version: number): void {
    const key = Number.isSafeInteger(version) && version > 0 ? version : 0;
    this.clientsByVersion.set(key, (this.clientsByVersion.get(key) ?? 0) + 1);
    if (!isClientVersionSupported(version)) this.clientsBelowMinimum += 1;
  }

  private pruneRecentTurns(nowMs: number): void {
    const cutoff = nowMs - RATE_WINDOW_MS;
    while (
      this.recentTurnTimestamps.length > 0 &&
      this.recentTurnTimestamps[0]! < cutoff
    ) {
      this.recentTurnTimestamps.shift();
    }
  }

  /**
   * Fotografia dei contatori. `pool` arriva dal chiamante (session host + processo):
   * il registro non conosce né Hono né `PiSessionHost`.
   */
  snapshot(
    pool: PoolSnapshotInput = { activeTurns: 0, maxTurns: 0 },
    nowMs: number = Date.now(),
  ): CoreMetricsSnapshot {
    this.pruneRecentTurns(nowMs);

    const byTool: Record<string, { calls: number; errors: number }> = {};
    for (const [name, stats] of this.byTool.entries()) {
      byTool[name] = { calls: stats.calls, errors: stats.errors };
    }
    const errorCodes: Record<string, number> = {};
    for (const [code, count] of this.sseErrorCodes.entries()) {
      errorCodes[code] = count;
    }
    const clientsByVersion: Record<string, number> = {};
    for (const [version, count] of this.clientsByVersion.entries()) {
      clientsByVersion[String(version)] = count;
    }

    return {
      uptimeSec: Math.max(0, Math.floor((nowMs - this.startedAtMs) / 1000)),
      turns: {
        started: this.turnsStarted,
        completed: this.turnsCompleted,
        aborted: this.turnsAborted,
        failed: this.turnsFailed,
        timedOut: this.turnsTimedOut,
        perMinuteLast5m:
          Math.round((this.recentTurnTimestamps.length / 5) * 100) / 100,
        latency: this.turnLatency.stats(),
        tokensPerTurn: this.turnTokens.tokenSummary(),
      },
      tools: {
        callsTotal: this.toolCalls,
        errorsTotal: this.toolErrors,
        errorRate:
          this.toolCalls > 0
            ? Number((this.toolErrors / this.toolCalls).toFixed(4))
            : 0,
        byTool,
      },
      sse: {
        activeStreams: this.activeStreams,
        maxObservedQueueDepth: this.maxQueueDepth,
        coalescedTextDeltas: this.coalescedText,
        droppedThinkingDeltas: this.droppedThinking,
        errorCodes,
      },
      pool: {
        activeTurns: pool.activeTurns,
        maxTurns: pool.maxTurns,
        rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      },
      clients: {
        byVersion: clientsByVersion,
        belowMinimum: this.clientsBelowMinimum,
        minSupported: MIN_SUPPORTED_CLIENT,
      },
    };
  }
}
