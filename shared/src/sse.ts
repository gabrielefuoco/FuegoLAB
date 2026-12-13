import type { PendingAction } from "./hitl";
import type { ChatQueueItemDto, ChatQueueSnapshot } from "./queue";

/** Perché Pi ha compattato: comando esplicito, soglia o overflow del provider. */
export type CompactionReason = "manual" | "threshold" | "overflow";

export type StreamPart =
  | { kind: "thinking"; text: string; done?: boolean }
  /**
   * Divisore di compaction (ticket 147): "Contesto compattato: X → Y token". Non è
   * testo dell'assistente, quindi non viene toccato da `finalizeStreamParts`.
   */
  | {
      kind: "compaction";
      reason: CompactionReason;
      tokensBefore: number | null;
      tokensAfter: number | null;
      status: "running" | "done" | "error";
    }
  | {
      kind: "tool";
      id: string;
      name: string;
      label: string;
      status: "running" | "done" | "error";
    }
  | { kind: "text"; text: string; done: boolean };

/**
 * Il vocabolario SSE. Ogni evento dichiara **la versione che l'ha introdotto**
 * (`@since vN`): gli eventi esistenti al ticket 157 sono tutti `v1` (retroattivo, il
 * numero parte da lì). Un evento nuovo è additivo e porta `PROTOCOL_VERSION` avanti in
 * `shared/src/version.ts` + una riga nella tabella.
 *
 * Le regole che tengono in piedi un client vecchio (la PWA installata che resta indietro
 * di una settimana) sono due e sono testate in `shared/src/__tests__/`:
 *  - un tipo **sconosciuto** non lancia e non fa perdere gli eventi successivi;
 *  - un campo **in più** dentro un `data` noto viene ignorato, non rifiutato.
 */
export type SseEvent =
  /** @since v1 — inizio turno, con gli allegati già consegnati al modello. */
  | {
      event: "turn_start";
      data: {
        turnId: string;
        userMessageId: string;
        attachments?: Array<{ id: string; filename: string; mime: string; size: number; url: string }>;
      };
    }
  /** @since v1 — uno steer preso in carico (o accodato) mentre il turno corre. */
  | {
      event: "steer_queued";
      data: {
        turnId: string;
        userMessageId: string | null;
        status: "queued" | "handled";
        /** `seq` della riga in cronologia (ticket 124: sempre persistita). */
        seq?: number | null;
        clientMessageId?: string | null;
      };
    }
  /** @since v1 — apertura del blocco di ragionamento. */
  | {
      event: "thinking_start";
      data: Record<string, never>;
    }
  /** @since v1 — un pezzo di ragionamento. */
  | {
      event: "thinking_delta";
      data: { delta: string };
    }
  /** @since v1 — chiusura del blocco di ragionamento (con il testo finale, se c'è). */
  | {
      event: "thinking_end";
      data: { content?: string };
    }
  /** @since v1 — un tool ha iniziato a girare. */
  | {
      event: "tool_start";
      data: { toolCallId: string; toolName: string; label: string };
    }
  /** @since v1 — un tool è finito, ok o in errore. */
  | {
      event: "tool_end";
      data: { toolCallId: string; toolName: string; ok: boolean; summary?: string };
    }
  /** @since v1 — un pezzo di testo dell'assistente. */
  | {
      event: "text_delta";
      data: { delta: string };
    }
  /** @since v1 — inizio compattazione del contesto (ticket 147). */
  | {
      event: "compaction_start";
      data: { reason: CompactionReason };
    }
  /** @since v1 — fine compattazione: riuscita, annullata o in errore. */
  | {
      event: "compaction_end";
      data: {
        reason: CompactionReason;
        tokensBefore: number | null;
        tokensAfter: number | null;
        aborted: boolean;
        /** Overflow: Pi riprova il turno. Non deve produrre un secondo `turn_end`. */
        willRetry?: boolean;
        errorMessage?: string;
      };
    }
  /** @since v1 — un'azione in attesa di conferma umana. */
  | {
      event: "hitl_proposed";
      data: { action: PendingAction };
    }
  /** @since v1 — un file prodotto durante il turno, consegnato al client. */
  | {
      event: "attachment_delivered";
      data: {
        attachment: {
          id: string;
          filename: string;
          mime: string;
          size: number;
          url: string;
        };
        turnId: string;
      };
    }
  /** @since v1 — fine turno: id del messaggio, `seq`, token di contesto. */
  | {
      event: "turn_end";
      data: {
        turnId: string;
        assistantMessageId: string;
        /** `seq` definitivo della risposta (ticket 122): chiave d'ordine stabile. */
        seq?: number | null;
        contextTokens: number | null;
        aborted?: boolean;
        chatTitle?: string;
      };
    }
  /** @since v1 — errore con codice stabile (`TURN_TIMEOUT`, `AGENT_ERROR`, …). */
  | {
      event: "error";
      data: { code: string; message: string };
    }
  /**
   * Coda della chat (ticket 152): fotografia **dopo** il commit, con posizioni e stati.
   * Un elemento che aspetta non è un messaggio in cronologia: senza questa fotografia il
   * client non saprebbe che il suo messaggio è accodato e non perso.
   *
   * @since v1 (arriva con il ticket 152: il protocollo era ancora 1, la coda ha aggiunto
   * eventi **additivi**, e per questo un client v1 che non li conosce li ignora).
   */
  | {
      event: "queue_changed";
      data: ChatQueueSnapshot;
    }
  /**
   * Un elemento della coda ha cambiato stato (`queued → starting → running → esito`).
   * Porta il `turnId` appena esiste, così il client può seguire l'esito senza rifare la
   * fotografia della coda.
   *
   * @since v1 — stessa ragione di `queue_changed`: additivo, ignorabile.
   */
  | {
      event: "delivery_updated";
      data: ChatQueueItemDto;
    };

/**
 * Registro esaustivo degli eventi SSE (P4). Il tipo `Record<SseEvent["event"], true>`
 * è la difesa: aggiungere una variante a `SseEvent` e dimenticarla qui non compila.
 * Chi consuma il protocollo (parser del client, test) legge **questo** record invece di
 * tenere una whitelist manuale: un evento nuovo non può più essere scartato in silenzio.
 */
export const SSE_EVENT_MAP: Record<SseEvent["event"], true> = {
  turn_start: true,
  steer_queued: true,
  thinking_start: true,
  thinking_delta: true,
  thinking_end: true,
  tool_start: true,
  tool_end: true,
  text_delta: true,
  compaction_start: true,
  compaction_end: true,
  hitl_proposed: true,
  attachment_delivered: true,
  turn_end: true,
  error: true,
  queue_changed: true,
  delivery_updated: true,
};

/**
 * `true` se `name` è un evento del protocollo. Legge `SSE_EVENT_MAP` a ogni chiamata
 * (non una copia congelata) così il registro resta l'unica fonte di verità.
 */
/**
 * La versione che ha introdotto ogni evento, sullo stesso registro esaustivo di
 * `SSE_EVENT_MAP`: aggiungere una variante a `SseEvent` e dimenticarla qui **non compila**.
 * È la tabella "versione → cosa aggiunge" di `shared/src/version.ts` resa eseguibile: un
 * test verifica che nessun evento dichiari una versione più nuova di `PROTOCOL_VERSION`.
 */
export const SSE_EVENT_VERSIONS: Record<SseEvent["event"], number> = {
  turn_start: 1,
  steer_queued: 1,
  thinking_start: 1,
  thinking_delta: 1,
  thinking_end: 1,
  tool_start: 1,
  tool_end: 1,
  text_delta: 1,
  compaction_start: 1,
  compaction_end: 1,
  hitl_proposed: 1,
  attachment_delivered: 1,
  turn_end: 1,
  error: 1,
  queue_changed: 1,
  delivery_updated: 1,
};

export function isKnownSseEvent(name: string): name is SseEvent["event"] {
  return Object.prototype.hasOwnProperty.call(SSE_EVENT_MAP, name);
}

function closeOpenParts(parts: StreamPart[]): StreamPart[] {
  let changed = false;
  const next: StreamPart[] = [];

  for (const part of parts) {
    if (part.kind === "text" && !part.done) {
      changed = true;
      next.push({ ...part, done: true });
    } else if (part.kind === "thinking" && part.done !== true) {
      changed = true;
      if (part.text.length > 0) {
        next.push({ ...part, done: true });
      }
    } else {
      next.push(part);
    }
  }

  return changed ? next : parts;
}

/** Finalize all open parts at turn end, marking aborted turns cleanly. */
export function finalizeStreamParts(
  prev: StreamPart[],
  aborted: boolean,
  abortedMarker = "⚠︎ interrotto",
): StreamPart[] {
  let next = closeOpenParts(prev);

  // Deduplica dei blocchi di pensiero: lo stesso ragionamento non deve comparire due
  // volte (uno all'inizio e uno in coda al messaggio). Resta la prima occorrenza, che è
  // quella nel punto in cui l'agente l'ha pensato.
  {
    const seen = new Set<string>();
    next = next.filter((part) => {
      if (part.kind !== "thinking") return true;
      const key = part.text.trim();
      if (!key) return false;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  if (aborted) {
    let toolsClosed = false;
    next = next.map((part) => {
      if (part.kind === "tool" && part.status === "running") {
        toolsClosed = true;
        return { ...part, status: "error" as const };
      }
      return part;
    });

    const last = next[next.length - 1];
    if (last?.kind === "text") {
      const trimmed = last.text.trimEnd();
      const withMarker = trimmed
        ? trimmed.endsWith(abortedMarker)
          ? last.text
          : `${trimmed}\n\n${abortedMarker}`
        : abortedMarker;
      if (withMarker !== last.text || !last.done) {
        next = [...next.slice(0, -1), { ...last, text: withMarker, done: true }];
      }
    } else {
      next = [...next, { kind: "text", text: abortedMarker, done: true }];
    }
  }

  return next;
}

function findRunningCompaction(parts: StreamPart[]): number {
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i]!;
    if (part.kind === "compaction" && part.status === "running") return i;
  }
  return -1;
}

/** Pure reducer that accumulates an ordered list of StreamPart from SSE events. */
export function reduceStreamParts(
  prev: StreamPart[],
  event: SseEvent,
): StreamPart[] {
  switch (event.event) {
    case "turn_start":
      return prev.length === 0 ? prev : [];

    case "thinking_start": {
      const last = prev[prev.length - 1];
      if (last?.kind === "thinking" && last.done !== true) {
        return prev;
      }
      const base = closeOpenParts(prev);
      return [...base, { kind: "thinking", text: "", done: false }];
    }

    case "thinking_delta": {
      const delta = event.data.delta;
      if (!delta) return prev;
      const last = prev[prev.length - 1];
      if (last?.kind === "thinking" && last.done !== true) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: last.text + delta },
        ];
      }
      const base = closeOpenParts(prev);
      return [...base, { kind: "thinking", text: delta, done: false }];
    }

    case "thinking_end": {
      let targetIdx = -1;
      for (let i = prev.length - 1; i >= 0; i -= 1) {
        const p = prev[i]!;
        if (p.kind === "thinking" && p.done !== true) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx !== -1) {
        const target = prev[targetIdx] as Extract<StreamPart, { kind: "thinking" }>;
        const finalText = target.text || event.data.content || "";
        if (!finalText) {
          return prev.filter((_, idx) => idx !== targetIdx);
        }
        return prev.map((p, idx) =>
          idx === targetIdx
            ? { kind: "thinking", text: finalText, done: true }
            : p,
        );
      }
      if (event.data.content) {
        // L'evento porta con sé il contenuto completo: se lo stesso blocco è già
        // stato chiuso (doppio thinking_end, o end dopo i delta), non lo si duplica.
        const content = event.data.content;
        const already = prev.some(
          (p) => p.kind === "thinking" && p.text.trim() === content.trim(),
        );
        if (already) return prev;
        const base = closeOpenParts(prev);
        return [
          ...base,
          { kind: "thinking", text: content, done: true },
        ];
      }
      return prev;
    }

    case "tool_start": {
      const base = closeOpenParts(prev);
      const exists = base.some(
        (p) => p.kind === "tool" && p.id === event.data.toolCallId,
      );
      if (exists) {
        return base.map((p) =>
          p.kind === "tool" && p.id === event.data.toolCallId
            ? {
                kind: "tool",
                id: event.data.toolCallId,
                name: event.data.toolName,
                label: event.data.label,
                status: "running",
              }
            : p,
        );
      }
      return [
        ...base,
        {
          kind: "tool",
          id: event.data.toolCallId,
          name: event.data.toolName,
          label: event.data.label,
          status: "running",
        },
      ];
    }

    case "tool_end": {
      let matched = false;
      const next = prev.map((p) => {
        if (p.kind !== "tool" || p.id !== event.data.toolCallId) return p;
        matched = true;
        return {
          ...p,
          status: (event.data.ok ? "done" : "error") as "done" | "error",
        };
      });
      return matched ? next : prev;
    }

    case "compaction_start": {
      // La compaction è una chiamata LLM a sé: chiude le parti aperte (il testo non si
      // perde) e mette un divisore in stato "compattazione…".
      const base = closeOpenParts(prev);
      return [
        ...base,
        {
          kind: "compaction",
          reason: event.data.reason,
          tokensBefore: null,
          tokensAfter: null,
          status: "running",
        },
      ];
    }

    case "compaction_end": {
      const data = event.data;
      const runningIdx = findRunningCompaction(prev);

      // Annullata senza errore: non è successo niente, il divisore non ha senso.
      if (data.aborted && !data.errorMessage) {
        return runningIdx === -1
          ? prev
          : prev.filter((_, idx) => idx !== runningIdx);
      }

      const finished: StreamPart = {
        kind: "compaction",
        reason: data.reason,
        tokensBefore: data.tokensBefore,
        tokensAfter: data.tokensAfter,
        status: data.errorMessage ? "error" : "done",
      };
      if (runningIdx !== -1) {
        return prev.map((part, idx) => (idx === runningIdx ? finished : part));
      }
      return [...closeOpenParts(prev), finished];
    }

    case "text_delta": {
      const delta = event.data.delta;
      if (!delta) return prev;
      const last = prev[prev.length - 1];
      if (last?.kind === "text" && !last.done) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: last.text + delta },
        ];
      }
      const base = closeOpenParts(prev);
      return [...base, { kind: "text", text: delta, done: false }];
    }

    case "turn_end":
      return finalizeStreamParts(prev, Boolean(event.data.aborted));

    default:
      return prev;
  }
}
