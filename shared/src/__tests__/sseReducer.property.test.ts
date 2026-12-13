import { describe, expect, test } from "bun:test";
import {
  SSE_EVENT_MAP,
  finalizeStreamParts,
  isKnownSseEvent,
  reduceStreamParts,
  type SseEvent,
  type StreamPart,
} from "../sse";

/**
 * Property-based test del reducer SSE (ticket 139, Q18 §2).
 *
 * Niente dipendenze nuove: il PRNG è `mulberry32`, seedato a mano. Lo stesso seed produce
 * sempre la stessa sequenza, quindi un fallimento è riproducibile: copia il seed e il
 * trial dal messaggio di errore e rilancia solo quel caso.
 *
 * Il dominio è ristretto agli eventi **validi per fase** (un `tool_end` senza
 * `tool_start`, un `thinking_delta` fuori da un blocco di pensiero o un tool ancora
 * aperto a fine turno sono stati impossibili, non bug: li produce il generatore, non il
 * server). Le invarianti verificate sono quelle che devono valere per ogni sequenza
 * valida:
 *
 *  1. nessun carattere di testo perso (né aggiunto) dal reducer;
 *  2. nessun tool resta `running` a fine turno;
 *  3. nessun blocco di pensiero duplicato o vuoto;
 *  4. a fine turno tutte le parti sono chiuse (`done === true`);
 *  5. `finalizeStreamParts` è idempotente (un secondo `turn_end` non duplica il
 *     marcatore "⚠︎ interrotto" né il testo);
 *  6. lo stesso seed rigenera la stessa sequenza (fallimenti riproducibili).
 */

const SEEDS = [1, 7, 42, 2026, 20261211, 987_654_321];
const TRIALS_PER_SEED = 60;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ABORT_MARKER = "⚠︎ interrotto";

interface GeneratedSequence {
  events: SseEvent[];
  expectedText: string;
  aborted: boolean;
  /** Un tool è stato lasciato aperto di proposito (solo per il caso aborted). */
  leftToolOpen: boolean;
}

/**
 * Genera una sequenza valida per fase: thinking, tool e testo non si sovrappongono,
 * ogni tool aperto viene chiuso da `tool_end` prima di `turn_end` (a meno che il turno
 * non sia interrotto, caso in cui il reducer deve chiuderlo d'ufficio).
 */
function generateSequence(
  rand: () => number,
  trial: number,
  allowOpenToolAtAbort = false,
): GeneratedSequence {
  const turnId = `turn-${trial}`;
  const events: SseEvent[] = [
    { event: "turn_start", data: { turnId, userMessageId: `user-${trial}` } },
  ];

  let expectedText = "";
  let thinkingOpen = false;
  let openToolId: string | null = null;
  let toolSeq = 0;

  const steps = 2 + Math.floor(rand() * 22);
  for (let i = 0; i < steps; i += 1) {
    const r = rand();

    if (thinkingOpen) {
      // Dentro un blocco di pensiero: solo delta o chiusura.
      if (r < 0.75) {
        events.push({ event: "thinking_delta", data: { delta: `th${i} ` } });
      } else {
        events.push({ event: "thinking_end", data: {} });
        thinkingOpen = false;
      }
      continue;
    }

    if (openToolId) {
      // Un tool alla volta, e niente testo mentre gira.
      events.push({
        event: "tool_end",
        data: { toolCallId: openToolId, toolName: "ping", ok: rand() > 0.25 },
      });
      openToolId = null;
      continue;
    }

    if (r < 0.22) {
      events.push({ event: "thinking_start", data: {} });
      thinkingOpen = true;
    } else if (r < 0.42) {
      const delta = `txt${i}_`;
      expectedText += delta;
      events.push({ event: "text_delta", data: { delta } });
    } else if (r < 0.62) {
      openToolId = `tc-${trial}-${++toolSeq}`;
      events.push({
        event: "tool_start",
        data: { toolCallId: openToolId, toolName: "ping", label: "Ping" },
      });
    } else if (r < 0.7) {
      // Evento che il reducer deve ignorare senza rompere nulla.
      events.push({ event: "steer_queued", data: { turnId, userMessageId: null, status: "queued" } });
    } else if (r < 0.76) {
      events.push({ event: "hitl_proposed", data: { action: makeFakeAction(turnId) } });
    } else if (r < 0.82) {
      events.push({
        event: "attachment_delivered",
        data: {
          attachment: {
            id: `att-${i}`,
            filename: "report.md",
            mime: "text/markdown",
            size: 10,
            url: `/api/attachments/att-${i}/content`,
          },
          turnId,
        },
      });
    } else if (r < 0.9) {
      events.push({ event: "error", data: { code: "AGENT_ERROR", message: "boom" } });
    } else {
      const delta = `t${i}`;
      expectedText += delta;
      events.push({ event: "text_delta", data: { delta } });
    }
  }

  // Chiude ciò che è rimasto aperto: pensiero e tool sempre, tranne il caso esplicito
  // "tool aperto quando il turno viene interrotto".
  if (thinkingOpen) {
    events.push({ event: "thinking_end", data: {} });
  }
  const aborted = rand() < 0.3;
  const leftToolOpen = openToolId !== null && allowOpenToolAtAbort && aborted;
  if (openToolId && !leftToolOpen) {
    events.push({
      event: "tool_end",
      data: { toolCallId: openToolId, toolName: "ping", ok: true },
    });
    openToolId = null;
  }

  events.push({
    event: "turn_end",
    data: {
      turnId,
      assistantMessageId: `asst-${trial}`,
      contextTokens: 100,
      aborted,
    },
  });

  return { events, expectedText, aborted, leftToolOpen };
}

function makeFakeAction(turnId: string) {
  return {
    id: "act-1",
    appId: "test",
    chatId: "chat-1",
    turnId,
    actionType: "test.action",
    status: "pending" as const,
    payload: { title: "Solaris" },
    createdAt: "2026-01-01T00:00:00.000Z",
    resolvedAt: null,
  };
}

function foldEvents(events: SseEvent[]): StreamPart[] {
  let parts: StreamPart[] = [];
  for (const event of events) {
    parts = reduceStreamParts(parts, event);
  }
  return parts;
}

function joinedText(parts: StreamPart[]): string {
  return parts
    .filter((p): p is Extract<StreamPart, { kind: "text" }> => p.kind === "text")
    .map((p) => p.text)
    .join("");
}

describe("property-based reducer SSE (seed fissi, niente fast-check)", () => {
  test("ogni seed genera sequenze valide e riproducibili", () => {
    for (const seed of SEEDS) {
      const a = generateSequence(mulberry32(seed), seed);
      const b = generateSequence(mulberry32(seed), seed);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }
  });

  test("ogni evento generato è nel registro SSE_EVENT_MAP", () => {
    const rand = mulberry32(1);
    for (let trial = 0; trial < TRIALS_PER_SEED; trial += 1) {
      const { events } = generateSequence(rand, trial);
      for (const ev of events) {
        expect(isKnownSseEvent(ev.event)).toBe(true);
      }
    }
    // Il registro è esaustivo: il compilatore lo impone con Record<SseEvent["event"], true>,
    // qui lo verifichiamo anche a runtime perché il test fallisca in modo leggibile.
    expect(Object.keys(SSE_EVENT_MAP).sort()).toEqual(
      [
        "attachment_delivered",
        "compaction_end",
        "compaction_start",
        "delivery_updated",
        "error",
        "hitl_proposed",
        "queue_changed",
        "steer_queued",
        "text_delta",
        "thinking_delta",
        "thinking_end",
        "thinking_start",
        "tool_end",
        "tool_start",
        "turn_end",
        "turn_start",
      ].sort(),
    );
  });

  test("il generatore copre davvero i casi interessanti (test non vacuo)", () => {
    let aborted = 0;
    let withThinking = 0;
    let withTool = 0;
    let withText = 0;
    let openToolAtAbort = 0;

    for (const seed of SEEDS) {
      const rand = mulberry32(seed);
      for (let trial = 0; trial < TRIALS_PER_SEED; trial += 1) {
        const seq = generateSequence(rand, trial, true);
        const names = seq.events.map((ev) => ev.event);
        if (seq.aborted) aborted += 1;
        if (names.includes("thinking_delta")) withThinking += 1;
        if (names.includes("tool_start")) withTool += 1;
        if (names.includes("text_delta")) withText += 1;
        if (seq.leftToolOpen) openToolAtAbort += 1;
      }
    }

    expect(aborted).toBeGreaterThan(0);
    expect(withThinking).toBeGreaterThan(0);
    expect(withTool).toBeGreaterThan(0);
    expect(withText).toBeGreaterThan(0);
    expect(openToolAtAbort).toBeGreaterThan(0);
  });

  test("mai testo perso, mai tool running a fine turno, mai thinking duplicato", () => {
    for (const seed of SEEDS) {
      const rand = mulberry32(seed);
      for (let trial = 0; trial < TRIALS_PER_SEED; trial += 1) {
        const seq = generateSequence(rand, trial);
        const where = `seed=${seed} trial=${trial}`;
        const parts = foldEvents(seq.events);

        // 1. Testo: nessun carattere perso, nessuno aggiunto. Su un turno interrotto il
        //    reducer aggiunge il marcatore (con o senza riga vuota prima, secondo
        //    l'ultima parte aperta): lo si toglie prima del confronto.
        let text = joinedText(parts);
        if (seq.aborted) {
          expect({ where, endsWithMarker: text.endsWith(ABORT_MARKER) }).toEqual({
            where,
            endsWithMarker: true,
          });
          text = text.slice(0, -ABORT_MARKER.length).replace(/\n\n$/, "");
        }
        expect({ where, text }).toEqual({ where, text: seq.expectedText });

        // 2. Nessun tool ancora in esecuzione.
        const running = parts.filter(
          (p) => p.kind === "tool" && p.status === "running",
        );
        expect({ where, running }).toEqual({ where, running: [] });

        // 3. Nessun pensiero duplicato o vuoto, e sempre chiuso.
        const thinking = parts.filter(
          (p): p is Extract<StreamPart, { kind: "thinking" }> =>
            p.kind === "thinking",
        );
        const thinkingTexts = thinking.map((p) => p.text.trim());
        expect({ where, thinking: thinkingTexts }).toEqual({
          where,
          thinking: [...new Set(thinkingTexts)].filter((t) => t.length > 0),
        });
        for (const p of thinking) {
          expect({ where, done: p.done }).toEqual({ where, done: true });
        }

        // 4. Tutte le parti di testo sono chiuse.
        for (const p of parts) {
          if (p.kind === "text") {
            expect({ where, done: p.done }).toEqual({ where, done: true });
          }
        }

        // 5. Idempotenza del finale: un secondo turn_end non cambia niente.
        expect(finalizeStreamParts(parts, seq.aborted)).toEqual(parts);
      }
    }
  });

  test("un turno interrotto chiude in errore i tool rimasti aperti", () => {
    for (const seed of SEEDS) {
      const rand = mulberry32(seed);
      for (let trial = 0; trial < TRIALS_PER_SEED; trial += 1) {
        const seq = generateSequence(rand, trial, true);
        if (!seq.leftToolOpen) continue;
        const where = `seed=${seed} trial=${trial}`;
        const parts = foldEvents(seq.events);
        const tools = parts.filter(
          (p): p is Extract<StreamPart, { kind: "tool" }> => p.kind === "tool",
        );
        // Il tool aperto è stato chiuso d'ufficio come `error`, non lasciato `running`.
        expect({ where, running: tools.filter((p) => p.status === "running") }).toEqual({
          where,
          running: [],
        });
        expect({ where, errors: tools.filter((p) => p.status === "error") }).not.toEqual({
          where,
          errors: [],
        });
        expect(joinedText(parts).endsWith(ABORT_MARKER)).toBe(true);
      }
    }
  });
});
