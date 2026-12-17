import type { TurnTokens } from "../observability/turnMetrics";

/**
 * La **contabilità** del modello per gli slave (ticket 216): un turno di slave non è un
 * turno di chat, quindi non deve confondersi con i turni dell'utente — ma i token li
 * consuma lo stesso.
 *
 * Una riga `[model]` JSON, con `kind: "subagent"`, stessa forma delle righe `[turn]`
 * (timestampata, nessun contenuto di messaggio, solo numeri e id). Il sink è iniettabile
 * nei test: l'unico effetto collaterale del modulo è una riga di log.
 */
export type ModelUsageKind = "turn" | "subagent";

export interface ModelUsageEntry {
  kind: ModelUsageKind;
  /** Run dello slave (`subagent`) o turno della chat (`turn`). */
  runId: string;
  appId: string;
  agentId: string;
  provider: string;
  /** Nome dello slave, quando è un `subagent`. */
  name?: string;
  outcome?: string;
  requests?: number;
  tokens?: TurnTokens;
  turnMs?: number | null;
  ms?: number;
}

export type ModelUsageWriter = (line: string) => void;

/** `recordModelUsage({ kind: "subagent", … })`: una riga JSON, nient'altro. */
export function recordModelUsage(
  entry: ModelUsageEntry,
  write: ModelUsageWriter = (line) => console.log(line),
): ModelUsageEntry & { ts: string } {
  const line = { ts: new Date().toISOString(), ...entry };
  write(`[model] ${JSON.stringify(line)}`);
  return line;
}
