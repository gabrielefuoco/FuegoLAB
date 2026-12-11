import { describe, expect, test } from "bun:test";
import { consumeSseChunk } from "../sseParser";

/**
 * La whitelist del parser è una difesa (gli eventi sconosciuti non toccano il client),
 * ma un evento nuovo che nessuno registra viene scartato **in silenzio**: è quello che è
 * successo a `attachment_delivered`. Questo test lo tiene agganciato.
 */
describe("parser: eventi del protocollo", () => {
  const frame = (name: string, data: unknown) =>
    `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

  test("attachment_delivered è riconosciuto e arriva al chiamante", () => {
    const result = consumeSseChunk(
      "",
      frame("attachment_delivered", {
        attachment: {
          id: "a1",
          filename: "x.pdf",
          mime: "application/pdf",
          size: 10,
          url: "/api/attachments/a1",
        },
        turnId: "t1",
      }),
    );

    expect(result.unknownEvents).toEqual([]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].event).toBe("attachment_delivered");
  });

  test("un evento davvero sconosciuto resta fuori, ma viene segnalato", () => {
    const result = consumeSseChunk("", frame("inventato", { a: 1 }));
    expect(result.events).toHaveLength(0);
    expect(result.unknownEvents).toEqual(["inventato"]);
  });

  test("i frame spezzati fra due chunk si ricompongono", () => {
    const full = frame("text_delta", { delta: "ciao" });
    const first = consumeSseChunk("", full.slice(0, 20));
    expect(first.events).toHaveLength(0);
    const second = consumeSseChunk(first.rest, full.slice(20));
    expect(second.events).toHaveLength(1);
    expect(second.events[0].event).toBe("text_delta");
  });
});
