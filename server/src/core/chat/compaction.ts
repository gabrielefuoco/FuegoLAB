import type { ProviderEvent } from "@fuegolab/shared/provider";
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

/**
 * I due eventi di compaction, presi dal vocabolario **dei provider**
 * (`@fuegolab/shared/provider`): qui non si legge più la forma di un evento Pi.
 */
export type CompactionProviderEvent = Extract<
  ProviderEvent,
  { type: "compaction_start" | "compaction_end" }
>;

/** `true` per i due eventi di compaction: comodo nel ciclo di sottoscrizione. */
export function isCompactionProviderEvent(
  event: ProviderEvent,
): event is CompactionProviderEvent {
  return event.type === "compaction_start" || event.type === "compaction_end";
}

/**
 * Traduce un evento di compaction in eventi SSE. Un errore di compaction diventa anche
 * `error { code: COMPACTION_FAILED }`: il turno resta utilizzabile, ma l'utente deve sapere
 * che il contesto **non** è stato riassunto.
 *
 * Chi compatta è dichiarato nel descriptor (`capabilities.compaction`): con `"native"` il
 * Core non decide niente, traduce soltanto.
 */
export function toSseCompactionEvents(ev: CompactionProviderEvent): SseEvent[] {
  if (ev.type === "compaction_start") {
    return [{ event: "compaction_start", data: { reason: ev.reason } }];
  }

  const events: SseEvent[] = [
    {
      event: "compaction_end",
      data: {
        reason: ev.reason,
        tokensBefore: ev.tokensBefore,
        tokensAfter: ev.tokensAfter,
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
