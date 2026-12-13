/**
 * La riga `[turn]` (ticket 156, metà «misura»): **una riga JSON per turno finito**.
 *
 * Serve a rispondere alla domanda che oggi non ha risposta: *quanto costa un turno?*
 * Sul `mate` questo è «la chat è lenta per il modello, per il sandbox o per il disco?» —
 * e senza `elapsedMs` / `turnMs` / `toolMs` / token la risposta si indovina.
 *
 * Tre regole che valgono più dello schema:
 *
 * 1. **È un log, non un archivio.** Niente contenuto di messaggio, niente percorsi di
 *    file: solo numeri, id e codici. Un turno = una riga, e la riga si ruota col log.
 * 2. **I token si contano per tipo** (`cached` = cache read, `uncached` = input non
 *    cacheato, `created` = cache write): hanno prezzi diversi, sommarli produce un numero
 *    che sembra un costo e non lo è. Mai un `total`.
 * 3. **Sconosciuto non è zero.** Un turno che non ha mai parlato col modello non ha
 *    token: `null`, non `0` — `0` è un dato, `null` è «non lo so». La stessa regola vale
 *    per `turnMs` quando il provider non ha mai aperto un turno.
 *
 * La riga si emette **una volta sola**, dal punto in cui il turno si chiude
 * (`TurnMeasure.finish()`), e chi la legge è `turnReport.ts` /
 * `bun run turns:report <file…>`.
 */

/** Gli esiti che il report distingue. `interrupted` **non** è `failed`: vedi sotto. */
export type TurnMetricStatus = "completed" | "interrupted" | "failed";

/** Lo stato durevole del turno (`chat_turns.status`), come lo scrive il Core. */
export type DurableTurnStatus = "completed" | "aborted" | "failed";

export interface TurnTokens {
  /** Cache read: il prompt che il provider ha riletto dalla cache. */
  cached: number | null;
  /** Input non cacheato: la parte di prompt pagata a prezzo pieno. */
  uncached: number | null;
  /** Cache write (`cache_creation`): il prompt scritto in cache a un prezzo più alto. */
  created: number | null;
}

/** Il corpo della riga `[turn]`. `ts` è l'unica aggiunta allo schema del ticket. */
export interface TurnMetricLine {
  /** Timestamp ISO della chiusura del turno (change-rule 10: ogni riga è timestampata). */
  ts: string;
  turnId: string;
  appId: string;
  agentId: string;
  provider: string;
  status: TurnMetricStatus;
  errorCode: string | null;
  /** Dalla consegna del messaggio alla chiusura del turno (misura del Core). */
  elapsedMs: number;
  /** Durata del turno del provider: da `turn_start` a `agent_settled`. `null` se non c'è. */
  turnMs: number | null;
  /** Tempo dei tool del turno: unione degli intervalli (sovrapposti contano una volta). */
  toolMs: number;
  /** Comandi shell eseguiti nel turno (`bash`). */
  commands: number;
  /** Risposte del modello nel turno: una per `message_end` dell'assistente. */
  requests: number;
  tokens: TurnTokens;
}

/** L'identità del turno: la conosce chi apre la sessione, non chi chiude il turno. */
export interface TurnMeasureIdentity {
  turnId: string;
  appId: string;
  agentId: string;
  provider: string;
}

/**
 * `failed` + `PROCESS_RESTART` è un `interrupted`: un riavvio del server non è un errore
 * del modello, e un report che lo conta come tale è un report che nasconde i bug veri.
 * Un `aborted` (Stop dell'utente o timeout del turno) è un'interruzione, non un guasto.
 */
export function turnMetricStatus(
  status: DurableTurnStatus,
  errorCode: string | null,
): TurnMetricStatus {
  if (status === "completed") return "completed";
  if (status === "aborted") return "interrupted";
  return errorCode === "PROCESS_RESTART" ? "interrupted" : "failed";
}

const MARKER = "[turn]";

/** La riga come esce sul log: prefisso grep-abile + JSON (niente altro). */
export function formatTurnLine(line: TurnMetricLine): string {
  return `${MARKER} ${JSON.stringify(line)}`;
}

/** Dove finisce la riga. Iniettabile nei test: l'unico effetto collaterale del modulo. */
export type TurnLineWriter = (line: string) => void;

export function emitTurnMetric(
  line: TurnMetricLine,
  write: TurnLineWriter = (text) => console.log(text),
): void {
  write(formatTurnLine(line));
}

/** Ciò che la riga sa del turno *prima* dell'esito (l'esito lo decide il Core). */
export interface TurnMeasureSnapshot {
  turnMs: number | null;
  toolMs: number;
  commands: number;
  requests: number;
  tokens: TurnTokens;
}

export interface TurnMeasureOutcome {
  status: DurableTurnStatus;
  errorCode: string | null;
  /** Dalla consegna del messaggio alla chiusura del turno. */
  elapsedMs: number;
}

/**
 * L'accumulatore del turno. Vive quanto la sessione del provider e non conosce né Pi né
 * il Core: riceve **fatti neutrali** (un turno è iniziato, un tool è finito, il modello ha
 * risposto con questi token) e li somma.
 *
 * Il tempo dei tool è l'**unione** degli intervalli: due tool in parallelo contano una
 * volta sola, altrimenti `toolMs` potrebbe superare `turnMs` e la lettura «modello vs
 * sandbox» salterebbe.
 */
export class TurnMeasure {
  private readonly identity: TurnMeasureIdentity;
  private readonly now: () => number;

  private turnStartedAtMs: number | null = null;
  private settledAtMs: number | null = null;
  private finished = false;

  private readonly openTools = new Map<string, number>();
  private readonly toolIntervals: Array<{ startMs: number; endMs: number }> = [];
  private commands = 0;
  private requests = 0;
  private cached = 0;
  private uncached = 0;
  private created = 0;
  private usageReports = 0;

  constructor(
    identity: TurnMeasureIdentity,
    options: { now?: () => number } = {},
  ) {
    this.identity = identity;
    this.now = options.now ?? (() => Date.now());
  }

  /** `turn_start`: il **primo** apre il cronometro del turno del provider. */
  onTurnStarted(): void {
    if (this.turnStartedAtMs === null) this.turnStartedAtMs = this.now();
  }

  /** `agent_settled`: il turno del provider si chiude qui (non al `prompt()`). */
  onTurnSettled(): void {
    if (this.settledAtMs === null) this.settledAtMs = this.now();
  }

  onToolStarted(toolCallId: string): void {
    this.openTools.set(toolCallId, this.now());
  }

  /**
   * `durationMs` è quella che il SDK misura con un clock monotono: se l'inizio non è
   * stato visto (evento perso, tool partito prima della sessione) è lei a dire quanto è
   * durato, non un intervallo vuoto.
   */
  onToolEnded(toolCallId: string, durationMs?: number): void {
    const endedAtMs = this.now();
    const startedAtMs = this.openTools.get(toolCallId);
    this.openTools.delete(toolCallId);
    const startMs =
      startedAtMs ??
      (typeof durationMs === "number" && durationMs >= 0
        ? endedAtMs - durationMs
        : endedAtMs);
    this.toolIntervals.push({
      startMs: Math.min(startMs, endedAtMs),
      endMs: endedAtMs,
    });
  }

  /** Un comando shell nell'officina: è il tempo che l'utente chiama «il sandbox». */
  onCommand(): void {
    this.commands += 1;
  }

  /** Una risposta del modello: i token arrivano già divisi per tipo. */
  onModelRequest(tokens: {
    cached?: number | null;
    uncached?: number | null;
    created?: number | null;
  }): void {
    this.requests += 1;
    const cached = nonNegative(tokens.cached);
    const uncached = nonNegative(tokens.uncached);
    const created = nonNegative(tokens.created);
    // Basta **un** tipo noto perché la riga dica qualcosa: i campi mancanti restano a sé.
    if (cached === null && uncached === null && created === null) return;
    this.usageReports += 1;
    this.cached += cached ?? 0;
    this.uncached += uncached ?? 0;
    this.created += created ?? 0;
  }

  /**
   * La fotografia. Gli intervalli ancora aperti si chiudono adesso: un turno interrotto
   * mentre un comando gira non deve perdere quel tempo (e non deve nemmeno aspettarlo).
   */
  snapshot(nowMs: number = this.now()): TurnMeasureSnapshot {
    const toolIntervals = [...this.toolIntervals];
    for (const startMs of this.openTools.values()) {
      toolIntervals.push({ startMs: Math.min(startMs, nowMs), endMs: nowMs });
    }

    const turnMs =
      this.turnStartedAtMs === null
        ? null
        : Math.max(0, (this.settledAtMs ?? nowMs) - this.turnStartedAtMs);

    return {
      turnMs,
      toolMs: unionMs(toolIntervals),
      commands: this.commands,
      requests: this.requests,
      tokens:
        this.usageReports === 0
          ? { cached: null, uncached: null, created: null }
          : {
              cached: this.cached,
              uncached: this.uncached,
              created: this.created,
            },
    };
  }

  /**
   * Chiude il turno ed **emette la riga**: una volta sola (una seconda chiamata non
   * scrive un secondo turno — è un log, non un contatore).
   */
  finish(
    outcome: TurnMeasureOutcome,
    write?: TurnLineWriter,
  ): TurnMetricLine {
    const nowMs = this.now();
    const snapshot = this.snapshot(nowMs);
    const line: TurnMetricLine = {
      ts: new Date(nowMs).toISOString(),
      turnId: this.identity.turnId,
      appId: this.identity.appId,
      agentId: this.identity.agentId,
      provider: this.identity.provider,
      status: turnMetricStatus(outcome.status, outcome.errorCode),
      errorCode: outcome.errorCode ?? null,
      elapsedMs: Math.max(0, Math.round(outcome.elapsedMs)),
      turnMs: snapshot.turnMs === null ? null : Math.round(snapshot.turnMs),
      toolMs: Math.round(snapshot.toolMs),
      commands: snapshot.commands,
      requests: snapshot.requests,
      tokens: snapshot.tokens,
    };
    if (!this.finished) {
      this.finished = true;
      emitTurnMetric(line, write);
    }
    return line;
  }
}

function nonNegative(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

/** Somma di unioni di intervalli: sovrapposti contano una volta sola. */
function unionMs(intervals: ReadonlyArray<{ startMs: number; endMs: number }>): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  let total = 0;
  let start = sorted[0]!.startMs;
  let end = sorted[0]!.endMs;
  for (const interval of sorted.slice(1)) {
    if (interval.startMs <= end) {
      end = Math.max(end, interval.endMs);
      continue;
    }
    total += end - start;
    start = interval.startMs;
    end = interval.endMs;
  }
  return total + (end - start);
}
