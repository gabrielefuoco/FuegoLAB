import { describe, expect, test } from "bun:test";
import { consumeSseChunk, flushSseBuffer } from "../sseParse";
import { reduceStreamParts, type StreamPart } from "../sse";
import { isKnownSseEvent } from "../sse";

/**
 * La difesa numero uno del ticket 157: **un tipo sconosciuto non ferma un client vecchio**.
 *
 * La PWA installata sul telefono resta indietro di giorni. Quando il server aggiunge un
 * evento (la coda del 152 è l'esempio vero), il suo parser non lo trova in `SSE_EVENT_MAP`:
 * deve ignorarlo e continuare, non lanciare. Un `throw` a metà stream vorrebbe dire un turno
 * che si interrompe e un errore in faccia all'utente per una feature che non ha chiesto.
 *
 * Il test usa il parser **di produzione** (`shared/src/sseParse.ts`) e il reducer di
 * produzione: non una simulazione della regola, la regola.
 */

const frame = (name: string, data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

describe("protocollo: un evento che non conosco non mi ferma", () => {
  test("il parser non lancia e non perde gli eventi successivi (stesso chunk)", () => {
    const chunk =
      frame("text_delta", { delta: "prima" }) +
      frame("agent_subagent_spawned", { subagentId: "s1", model: "x" }) +
      frame("text_delta", { delta: "dopo" });

    let parsed: ReturnType<typeof consumeSseChunk>;
    expect(() => {
      parsed = consumeSseChunk("", chunk);
    }).not.toThrow();

    const result = parsed!;
    expect(result.unknownEvents).toEqual(["agent_subagent_spawned"]);
    expect(result.events.map((ev) => ev.event)).toEqual(["text_delta", "text_delta"]);

    // E gli eventi noti arrivano al reducer con il loro effetto, non come rumore.
    let parts: StreamPart[] = [];
    for (const ev of result.events) parts = reduceStreamParts(parts, ev);
    expect(parts).toEqual([{ kind: "text", text: "primadopo", done: false }]);
  });

  test("l'evento ignoto può stare anche fra due chunk: il buffer non si perde", () => {
    const unknown = frame("queue_eta", { seconds: 12 });
    const first = consumeSseChunk("", unknown.slice(0, 15));
    expect(first.events).toHaveLength(0);

    const second = consumeSseChunk(
      first.rest,
      unknown.slice(15) + frame("turn_start", { turnId: "t1", userMessageId: "m1" }),
    );
    expect(second.unknownEvents).toEqual(["queue_eta"]);
    expect(second.events.map((ev) => ev.event)).toEqual(["turn_start"]);
  });

  test("un evento ignoto con un data illeggibile resta un evento ignoto, non un crash", () => {
    const raw = "event: evento_del_futuro\ndata: {non-json\n\n";
    expect(() => flushSseBuffer(raw)).not.toThrow();
    const result = flushSseBuffer(raw);
    expect(result.events).toHaveLength(0);
    expect(result.unknownEvents).toEqual(["evento_del_futuro"]);
  });

  test("il test non si auto-inganna: un evento nuovo *davvero* registrato è noto", () => {
    // Se il parser accettasse tutto, il test qui sopra non proverebbe niente. Questo
    // controllo tiene ancorato il significato di "sconosciuto".
    expect(isKnownSseEvent("delivery_updated")).toBe(true);
    expect(isKnownSseEvent("agent_subagent_spawned")).toBe(false);
  });
});
