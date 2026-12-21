import { afterEach, describe, expect, test } from "bun:test";
import { ChatApiError, fetchRecentChats, type RecentChatSummary } from "../chatListApi";

/**
 * `fetchRecentChats` (D11 / T09): l'unica cosa che vale la pena fissare qui è **l'URL** e
 * la forma della risposta. Il `limit` di default è 10; un errore porta lo `status`.
 */
const fetchOriginale = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = fetchOriginale;
});

function rispondi(corpo: unknown, init: ResponseInit = {}) {
  const chiamate: Array<{ url: string; init: RequestInit | undefined }> = [];
  globalThis.fetch = (async (url: string, requestInit?: RequestInit) => {
    chiamate.push({ url: String(url), init: requestInit });
    return new Response(JSON.stringify(corpo), {
      status: init.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return chiamate;
}

describe("fetchRecentChats", () => {
  test("chiede /api/chats/recent?limit=10 con le credenziali e ritorna la lista", async () => {
    const chat: RecentChatSummary = {
      id: "c1",
      appId: "books",
      agentId: "librarian",
      title: "Letture",
      archived: false,
      lastContextTokens: null,
      pendingCount: 0,
      updatedAt: "2026-01-01T00:00:00.000Z",
      instanceId: "inst-1",
    };
    const chiamate = rispondi([chat]);

    const lista = await fetchRecentChats();

    expect(chiamate).toHaveLength(1);
    expect(chiamate[0]!.url).toBe("/api/chats/recent?limit=10");
    expect(chiamate[0]!.init?.credentials).toBe("include");
    expect(lista).toEqual([chat]);
  });

  test("rispetta un limit esplicito", async () => {
    const chiamate = rispondi([]);
    await fetchRecentChats(4);
    expect(chiamate[0]!.url).toBe("/api/chats/recent?limit=4");
  });

  test("un errore porta con sé lo status e il messaggio del server", async () => {
    rispondi({ message: "Parametro limit non valido" }, { status: 400 });

    const errore = await fetchRecentChats(-1).catch((e: unknown) => e);

    expect(errore instanceof ChatApiError).toBe(true);
    expect((errore as ChatApiError).status).toBe(400);
    expect((errore as ChatApiError).message).toBe("Parametro limit non valido");
  });
});
