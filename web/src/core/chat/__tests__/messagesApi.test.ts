import { afterEach, describe, expect, test } from "bun:test";
import type { PendingAction } from "@fuegolab/shared/hitl";
import {
  fetchMessagesPage,
  groupActionsByTurn,
  MessagesFetchError,
} from "../messagesApi";

/**
 * La lettura dei messaggi: l'unica cosa che vale la pena fissare qui è **l'URL**.
 *
 * Il cursore è la parte che si sbaglia: senza `before` si chiede la pagina più recente,
 * con `before` la precedente. Se il parametro non arrivasse (o arrivasse vuoto) la
 * paginazione tornerebbe sempre la prima pagina, e il bottone «Carica precedenti»
 * sembrerebbe non fare niente — un difetto silenzioso.
 */
const fetchOriginale = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = fetchOriginale;
});

function rispondi(corpo: unknown, init: ResponseInit = {}) {
  const chiamate: string[] = [];
  globalThis.fetch = (async (url: string) => {
    chiamate.push(String(url));
    return new Response(JSON.stringify(corpo), {
      status: init.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return chiamate;
}

describe("fetchMessagesPage", () => {
  test("senza cursore chiede la pagina più recente", async () => {
    const chiamate = rispondi({
      messages: [],
      actions: [],
      activeTurnId: null,
      hasMore: false,
      nextCursor: null,
    });

    await fetchMessagesPage("chat 1");

    expect(chiamate).toHaveLength(1);
    expect(chiamate[0]).toBe("/api/chats/chat%201/messages");
  });

  test("con il cursore chiede la pagina precedente, codificata", async () => {
    const chiamate = rispondi({
      messages: [],
      actions: [],
      activeTurnId: null,
      hasMore: true,
      nextCursor: "cursore/2",
    });

    const pagina = await fetchMessagesPage("chat-1", "cursore/2");

    expect(chiamate[0]).toBe(
      "/api/chats/chat-1/messages?before=cursore%2F2",
    );
    expect(pagina.nextCursor).toBe("cursore/2");
    expect(pagina.hasMore).toBe(true);
  });

  test("un errore porta con sé lo stato: 401 non è un errore come gli altri", async () => {
    rispondi({ message: "Non sei autenticato" }, { status: 401 });

    const errore = await fetchMessagesPage("chat-1").catch((e: unknown) => e);

    expect(errore instanceof MessagesFetchError).toBe(true);
    expect((errore as MessagesFetchError).status).toBe(401);
    expect((errore as MessagesFetchError).message).toBe("Non sei autenticato");
  });
});

function azione(id: string, turnId: string): PendingAction {
  // Solo i campi che il raggruppamento usa: il resto non conta per questo test.
  return { id, turnId, chatId: "chat-1", status: "pending" } as PendingAction;
}

describe("groupActionsByTurn", () => {
  test("raggruppa per turno, mantenendo l'ordine", () => {
    const gruppi = groupActionsByTurn([
      azione("a", "t1"),
      azione("b", "t2"),
      azione("c", "t1"),
    ]);

    expect(Object.keys(gruppi)).toEqual(["t1", "t2"]);
    expect(gruppi["t1"]!.map((a) => a.id)).toEqual(["a", "c"]);
    expect(gruppi["t2"]!.map((a) => a.id)).toEqual(["b"]);
  });
});
