import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { SseEvent } from "@fuegolab/shared/sse";

/** Il comando `/compact` e le sue istruzioni opzionali (ticket 147). */
export interface CompactCommand {
  /** Istruzioni per il riassunto: `""` quando l'utente scrive solo `/compact`. */
  instructions: string;
}

/**
 * `/compact` da solo o `/compact <istruzioni>`, con qualunque spazio in mezzo.
 * Qualsiasi altra cosa (compreso `/compaction`, o `/compact` in mezzo a un testo) non è
 * un comando: è un messaggio normale, e non deve sparire dalla cronologia.
 */
export function parseCompactCommand(text: string): CompactCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/compact")) return null;
  const rest = trimmed.slice("/compact".length);
  if (rest.length > 0 && !/^\s/.test(rest)) return null;
  return { instructions: rest.trim() };
}

export type CompactionSessionEvent = Extract<
  AgentSessionEvent,
  { type: "compaction_start" | "compaction_end" }
>;

/**
 * Traduce un evento di compaction della sessione Pi in eventi SSE. Un errore di
 * compaction diventa anche `error { code: COMPACTION_FAILED }`: il turno resta
 * utilizzabile, ma l'utente deve sapere che il contesto **non** è stato riassunto.
 */
export function toSseCompactionEvents(ev: CompactionSessionEvent): SseEvent[] {
  if (ev.type === "compaction_start") {
    return [{ event: "compaction_start", data: { reason: ev.reason } }];
  }

  const events: SseEvent[] = [
    {
      event: "compaction_end",
      data: {
        reason: ev.reason,
        tokensBefore: ev.result?.tokensBefore ?? null,
        tokensAfter: ev.result?.estimatedTokensAfter ?? null,
        aborted: ev.aborted,
        willRetry: ev.willRetry,
        ...(ev.errorMessage ? { errorMessage: ev.errorMessage } : {}),
      },
    },
  ];
  if (ev.errorMessage) {
    events.push({
      event: "error",
      data: { code: "COMPACTION_FAILED", message: ev.errorMessage },
    });
  }
  return events;
}
