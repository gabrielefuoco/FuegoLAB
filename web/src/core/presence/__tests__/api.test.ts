import { afterEach, describe, expect, test } from "bun:test";
import { PRESENCE_ENDPOINT, sendPresenceBeat } from "../api";

/**
 * Il battito è **best effort**: parte in POST, e qualunque cosa vada storta (rete giù,
 * risposta non ok) non lancia e non disturba l'utente.
 */

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function mockFetch(response: () => Promise<Response> | Response): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return await response();
  }) as typeof fetch;
  return calls;
}

describe("sendPresenceBeat", () => {
  test("manda un POST JSON a /api/presence con il battito e le credenziali", async () => {
    const calls = mockFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const ok = await sendPresenceBeat({
      appId: "books",
      instanceId: "inst-1",
      chatId: "chat-1",
    });

    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(PRESENCE_ENDPOINT);
    expect(PRESENCE_ENDPOINT).toBe("/api/presence");
    expect(calls[0]!.init?.method).toBe("POST");
    expect(calls[0]!.init?.credentials).toBe("include");
    expect(calls[0]!.init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      appId: "books",
      instanceId: "inst-1",
      chatId: "chat-1",
    });
  });

  test("una risposta non ok non lancia: dice solo che non è passato", async () => {
    mockFetch(() => new Response("nope", { status: 401 }));
    expect(await sendPresenceBeat({ appId: "books" })).toBe(false);
  });

  test("una rete che esplode non lancia", async () => {
    mockFetch(() => {
      throw new Error("offline");
    });
    expect(await sendPresenceBeat({ appId: "books", chatId: "chat-1" })).toBe(false);
  });
});
