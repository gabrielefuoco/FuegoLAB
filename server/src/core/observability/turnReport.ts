/**
 * Lettura e riepilogo delle righe `[turn]` (ticket 156, metà «misura»).
 *
 * Il file di log è la fonte: qui non si tocca il DB e non si tocca la rete. La regola che
 * rende utile il report è una sola: **`interrupted` non è `failed`**. Un timeout, uno Stop
 * dell'utente e un riavvio del server non sono bug del modello, e un report che li somma
 * agli errori veri è un report da cui non si cava niente.
 *
 * Le mediane e le medie si calcolano **solo sui turni che hanno fornito il valore**: una
 * metrica che nessuno ha riportato è `null` («sconosciuto»), non `0` — `0` è un dato.
 */

import type {
  TurnMetricLine,
  TurnMetricStatus,
  TurnTokens,
} from "./turnMetrics";

/** `[turn]` come prefisso grep-abile della riga di log. */
const MARKER = "[turn]";

export interface TurnTokenAverages {
  cached: number;
  uncached: number;
  created: number;
}

export interface TurnGroupStats {
  turns: number;
  completed: number;
  interrupted: number;
  failed: number;
  /** Mediana di `elapsedMs`; `null` se il gruppo è vuoto. */
  medianElapsedMs: number | null;
  medianTurnMs: number | null;
  medianToolMs: number | null;
  /** Somma dei comandi shell di tutti i turni del gruppo. */
  commands: number;
  /** Somma delle risposte del modello. */
  requests: number;
  /** Media dei token **sui turni che li hanno riportati**: `null` = nessuno li ha. */
  avgTokens: TurnTokenAverages | null;
  /** Quanti turni hanno fornito i token (il denominatore di `avgTokens`). */
  tokenSamples: number;
}

export interface TurnReport {
  /** Righe `[turn]` lette e valide. */
  turns: number;
  /** Righe che contenevano `[turn]` ma non erano JSON leggibili (log troncato). */
  skipped: number;
  /** Raggruppato per `agentId`, ordine alfabetico. */
  byAgent: Array<{ agentId: string; stats: TurnGroupStats }>;
  /** Raggruppato per esito, ordine fisso `completed` / `interrupted` / `failed`. */
  byOutcome: Array<{ status: TurnMetricStatus; stats: TurnGroupStats }>;
}

const STATUSES: readonly TurnMetricStatus[] = [
  "completed",
  "interrupted",
  "failed",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function tokensOf(value: unknown): TurnTokens {
  if (!isRecord(value)) return { cached: null, uncached: null, created: null };
  return {
    cached: num(value.cached),
    uncached: num(value.uncached),
    created: num(value.created),
  };
}

/**
 * Una riga è valida se ha l'identità e un esito riconosciuto. I numeri mancanti non
 * invalidano la riga (una metrica assente è un'informazione), un `status` inventato sì.
 */
function toLine(value: unknown): TurnMetricLine | null {
  if (!isRecord(value)) return null;
  const { turnId, appId, agentId, provider, status } = value;
  if (
    typeof turnId !== "string" ||
    typeof appId !== "string" ||
    typeof agentId !== "string" ||
    typeof provider !== "string" ||
    typeof status !== "string" ||
    !STATUSES.includes(status as TurnMetricStatus)
  ) {
    return null;
  }
  return {
    ts: typeof value.ts === "string" ? value.ts : "",
    turnId,
    appId,
    agentId,
    provider,
    status: status as TurnMetricStatus,
    errorCode: typeof value.errorCode === "string" ? value.errorCode : null,
    elapsedMs: num(value.elapsedMs) ?? 0,
    turnMs: num(value.turnMs),
    toolMs: num(value.toolMs) ?? 0,
    commands: num(value.commands) ?? 0,
    requests: num(value.requests) ?? 0,
    tokens: tokensOf(value.tokens),
  };
}

/** Estrae le righe `[turn]` da uno o più file di log già letti come testo. */
export function parseTurnLines(text: string): {
  lines: TurnMetricLine[];
  skipped: number;
} {
  const lines: TurnMetricLine[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const markerAt = raw.indexOf(MARKER);
    if (markerAt === -1) continue;
    const payload = raw.slice(markerAt + MARKER.length).trim();
    if (!payload) {
      skipped += 1;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      skipped += 1;
      continue;
    }
    const line = toLine(parsed);
    if (!line) {
      skipped += 1;
      continue;
    }
    lines.push(line);
  }
  return { lines, skipped };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function collect(values: ReadonlyArray<number | null>): number[] {
  return values.filter((value): value is number => value !== null);
}

export function statsOf(lines: readonly TurnMetricLine[]): TurnGroupStats {
  const tokenLines = lines.filter(
    (line) =>
      line.tokens.cached !== null ||
      line.tokens.uncached !== null ||
      line.tokens.created !== null,
  );
  const sum = (pick: (tokens: TurnTokens) => number | null): number =>
    tokenLines.reduce((total, line) => total + (pick(line.tokens) ?? 0), 0);

  return {
    turns: lines.length,
    completed: lines.filter((l) => l.status === "completed").length,
    interrupted: lines.filter((l) => l.status === "interrupted").length,
    failed: lines.filter((l) => l.status === "failed").length,
    medianElapsedMs: median(collect(lines.map((l) => l.elapsedMs))),
    medianTurnMs: median(collect(lines.map((l) => l.turnMs))),
    medianToolMs: median(collect(lines.map((l) => l.toolMs))),
    commands: lines.reduce((total, l) => total + l.commands, 0),
    requests: lines.reduce((total, l) => total + l.requests, 0),
    avgTokens:
      tokenLines.length === 0
        ? null
        : {
            cached: Math.round(sum((t) => t.cached) / tokenLines.length),
            uncached: Math.round(sum((t) => t.uncached) / tokenLines.length),
            created: Math.round(sum((t) => t.created) / tokenLines.length),
          },
    tokenSamples: tokenLines.length,
  };
}

export function summarizeTurns(
  lines: readonly TurnMetricLine[],
  options: { skipped?: number } = {},
): TurnReport {
  const agents = [...new Set(lines.map((line) => line.agentId))].sort();
  return {
    turns: lines.length,
    skipped: options.skipped ?? 0,
    byAgent: agents.map((agentId) => ({
      agentId,
      stats: statsOf(lines.filter((line) => line.agentId === agentId)),
    })),
    // Gli esiti si stampano sempre tutti e tre: «zero failed» è la notizia, e una riga
    // assente non deve sembrare una metrica mancante.
    byOutcome: STATUSES.map((status) => ({
      status,
      stats: statsOf(lines.filter((line) => line.status === status)),
    })),
  };
}

function formatMs(value: number | null): string {
  if (value === null) return "—";
  if (value < 1_000) return `${Math.round(value)}ms`;
  if (value < 60_000) return `${(value / 1_000).toFixed(1)}s`;
  return `${(value / 60_000).toFixed(1)}m`;
}

function formatTokens(stats: TurnGroupStats): string {
  if (!stats.avgTokens) return "—";
  const { cached, uncached, created } = stats.avgTokens;
  return `${cached} / ${uncached} / ${created} (n=${stats.tokenSamples})`;
}

/** Tabella a colonne allineate, senza dipendenze: `padEnd` e una riga di separazione. */
function renderTable(
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): string[] {
  const widths = headers.map((header, index) =>
    Math.max(
      header.length,
      ...rows.map((row) => (row[index] ?? "").length),
    ),
  );
  const renderRow = (cells: readonly string[]): string =>
    cells
      .map((cell, index) => cell.padEnd(widths[index]!))
      .join("  ")
      .trimEnd();
  return [
    renderRow(headers),
    widths.map((width) => "-".repeat(width)).join("  "),
    ...rows.map(renderRow),
  ];
}

/** Il report come testo: due tabelle, una per agente e una per esito. */
export function formatTurnReport(report: TurnReport): string {
  const out: string[] = [];
  out.push(
    `[turn] ${report.turns} turni` +
      (report.skipped > 0 ? `, ${report.skipped} righe illeggibili` : ""),
  );

  out.push("");
  out.push("Per agente");
  out.push(
    ...renderTable(
      [
        "AGENTE",
        "TURNI",
        "COMPLETED",
        "INTERRUPTED",
        "FAILED",
        "DURATA MED.",
        "TOKEN MEDI (cached / uncached / created)",
      ],
      report.byAgent.map(({ agentId, stats }) => [
        agentId,
        String(stats.turns),
        String(stats.completed),
        String(stats.interrupted),
        String(stats.failed),
        formatMs(stats.medianElapsedMs),
        formatTokens(stats),
      ]),
    ),
  );

  out.push("");
  out.push("Per esito");
  out.push(
    ...renderTable(
      [
        "ESITO",
        "TURNI",
        "DURATA MED.",
        "TURNMS MED.",
        "TOOLMS MED.",
        "COMANDI",
        "RICHIESTE",
        "TOKEN MEDI (cached / uncached / created)",
      ],
      report.byOutcome.map(({ status, stats }) => [
        status,
        String(stats.turns),
        formatMs(stats.medianElapsedMs),
        formatMs(stats.medianTurnMs),
        formatMs(stats.medianToolMs),
        String(stats.commands),
        String(stats.requests),
        formatTokens(stats),
      ]),
    ),
  );

  // Le metriche che il provider non sa dire restano «—»: è la differenza fra una metrica
  // parziale e una metrica inventata. Se una colonna è tutta vuota, lo si dice.
  const emptyMetrics: string[] = [];
  if (report.byOutcome.every(({ stats }) => stats.medianTurnMs === null)) {
    emptyMetrics.push("turnMs");
  }
  if (report.byOutcome.every(({ stats }) => stats.avgTokens === null)) {
    emptyMetrics.push("tokens");
  }
  if (emptyMetrics.length > 0) {
    out.push("");
    out.push(
      `Non misurato dai turni di questi log: ${emptyMetrics.join(", ")} (— = sconosciuto, non zero).`,
    );
  }

  return out.join("\n");
}
