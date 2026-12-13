import { describe, expect, test } from "bun:test";
import { consumeSseChunk } from "../sseParse";
import { reduceStreamParts, type StreamPart } from "../sse";
import { protocolSnapshot } from "../contract";
import type { ChatQueueSnapshot } from "../queue";

/**
 * La difesa numero due del ticket 157: **un campo in più non è un errore**.
 *
 * Un server più nuovo aggiunge un campo a un `data` noto (la strada additiva, l'unica che
 * non richiede una versione nuova). Il client vecchio — questo client — non deve
 * accorgersene: legge i campi che conosce, ignora gli altri, e il turno prosegue.
 *
 * Il test guarda il payload **dal lato del client vecchio**, che è il lato che nessuno
 * prova mai: gli altri test verificano che il client nuovo legga il payload nuovo.
 */

const frame = (name: string, data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

/** Un payload "v2": tutti i campi di oggi più roba che questo client non conosce. */
const TURN_END_V2 = {
  turnId: "t1",
  assistantMessageId: "a1",
  seq: 7,
  contextTokens: 1234,
  aborted: false,
  chatTitle: "Titolo nuovo",
  // Campi che arrivano da un server che parla una versione più nuova.
  reasoningTokens: 42,
  stopReason: "end_turn",
  costUsd: 0.0031,
};

describe("protocollo: il client vecchio decodifica un DTO con campi in più", () => {
  test("i campi noti restano leggibili e quelli ignoti non fanno rumore", () => {
    let result: ReturnType<typeof consumeSseChunk>;
    expect(() => {
      result = consumeSseChunk("", frame("turn_end", TURN_END_V2));
    }).not.toThrow();

    const ev = result!.events[0];
    expect(ev?.event).toBe("turn_end");
    expect(result!.unknownEvents).toEqual([]);

    if (ev?.event !== "turn_end") throw new Error("evento atteso: turn_end");
    expect(ev.data.turnId).toBe("t1");
    expect(ev.data.assistantMessageId).toBe("a1");
    expect(ev.data.seq).toBe(7);
    expect(ev.data.contextTokens).toBe(1234);
    expect(ev.data.aborted).toBe(false);
    expect(ev.data.chatTitle).toBe("Titolo nuovo");
  });

  test("il reducer produce le stesse parti con e senza i campi nuovi", () => {
    const base: StreamPart[] = [{ kind: "text", text: "risposta", done: false }];
    const { reasoningTokens: _r, stopReason: _s, costUsd: _c, ...oldOnly } = TURN_END_V2;

    const withExtras = consumeSseChunk("", frame("turn_end", TURN_END_V2)).events[0]!;
    const withoutExtras = consumeSseChunk("", frame("turn_end", oldOnly)).events[0]!;

    expect(reduceStreamParts(base, withExtras)).toEqual(
      reduceStreamParts(base, withoutExtras),
    );
  });

  test("un campo in più annidato (allegato, fotografia della coda) non rompe niente", () => {
    const attachment = {
      id: "att1",
      filename: "contratto.pdf",
      mime: "application/pdf",
      size: 1024,
      url: "/api/attachments/att1",
      // v2: l'allegato dichiara la propria scadenza e un'anteprima.
      expiresAt: "2027-01-01T00:00:00.000Z",
      preview: { width: 320, height: 200 },
    };
    const snapshot: ChatQueueSnapshot & Record<string, unknown> = {
      chatId: "c1",
      paused: false,
      waiting: 1,
      items: [
        {
          id: "q1",
          chatId: "c1",
          text: "ciao",
          clientMessageId: "cm1",
          status: "queued",
          holdReason: null,
          position: 1,
          turnId: null,
          errorCode: null,
          createdAt: "2026-12-13T10:00:00.000Z",
          updatedAt: "2026-12-13T10:00:00.000Z",
        },
      ],
      // v2: la fotografia dichiara quanto manca al prossimo elemento.
      etaSeconds: 12,
      drainPolicy: "strict",
    };

    const parsed = consumeSseChunk(
      "",
      frame("attachment_delivered", { attachment, turnId: "t1" }) +
        frame("queue_changed", snapshot),
    );

    expect(parsed.unknownEvents).toEqual([]);
    expect(parsed.events.map((ev) => ev.event)).toEqual([
      "attachment_delivered",
      "queue_changed",
    ]);

    const delivery = parsed.events[0]!;
    if (delivery.event !== "attachment_delivered") throw new Error("atteso attachment_delivered");
    expect(delivery.data.attachment.filename).toBe("contratto.pdf");
    expect(delivery.data.turnId).toBe("t1");

    const queue = parsed.events[1]!;
    if (queue.event !== "queue_changed") throw new Error("atteso queue_changed");
    expect(queue.data.chatId).toBe("c1");
    expect(queue.data.items).toHaveLength(1);
    expect(queue.data.items[0]?.status).toBe("queued");
  });

  test("lo snapshot dei DTO non contiene i campi inventati qui sopra", () => {
    // Se un giorno `reasoningTokens` o `etaSeconds` diventassero contratto, questo test
    // smette di essere una verifica di *compatibilità* e diventa una bugia: la riga che
    // segue forzerà a ripensare il test, non a cancellarlo.
    const snap = protocolSnapshot();
    const turnEnd = snap.events.find((ev) => ev.name === "turn_end");
    expect(turnEnd?.fields).not.toContain("reasoningTokens");
    expect(snap.dtos.ChatQueueSnapshot).not.toContain("etaSeconds");
  });
});
