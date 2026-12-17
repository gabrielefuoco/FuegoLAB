/**
 * Il service worker del Web Push (ticket 193), provato **senza browser**: si carica
 * `web/public/push-sw.js` con un finto `self` e si mandano gli eventi `push` e
 * `notificationclick`.
 *
 * Cosa deve restare vero:
 * - il `push` mostra la notifica di sistema con **titolo e corpo brevi** del payload, e
 *   un payload illeggibile non fa esplodere niente (si mostra un titolo di ripiego);
 * - il `notificationclick` apre il **bersaglio giusto** per ogni variante di `link` — lo
 *   stesso percorso che aprirebbe il click nell'inbox — riusando la finestra se c'è;
 * - se il worker non può navigare una finestra esistente, ne apre una nuova: il click non
 *   resta senza effetto.
 */
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SW_PATH = path.resolve(HERE, "../../../../public/push-sw.js");
const ORIGIN = "https://fuegolab.example";

interface ShownNotification {
  title: string;
  options: {
    body?: string;
    icon?: string;
    badge?: string;
    data?: { link: unknown; instanceId: string | null };
  };
}

interface FakeClient {
  url: string;
  focus?: () => Promise<void>;
  navigate?: (url: string) => Promise<void>;
}

function loadServiceWorker() {
  const listeners = new Map<string, (event: any) => void>();
  const shown: ShownNotification[] = [];
  const opened: string[] = [];
  const focused: string[] = [];
  const navigated: string[] = [];
  let windowClients: FakeClient[] = [];

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: (event: any) => void) => {
      listeners.set(type, handler);
    },
    registration: {
      showNotification: async (title: string, options: ShownNotification["options"]) => {
        shown.push({ title, options });
      },
    },
    clients: {
      matchAll: async () => windowClients,
      openWindow: async (url: string) => {
        opened.push(url);
        return null;
      },
    },
  };

  const code = fs.readFileSync(SW_PATH, "utf8");
  // `self` è un parametro: il file gira identico a come lo importerebbe Workbox.
  new Function("self", code)(self);

  function dispatchPush(data: { json: () => unknown } | null): Promise<void> {
    const waited: Array<Promise<unknown>> = [];
    const handler = listeners.get("push");
    if (!handler) throw new Error("nessun listener 'push'");
    handler({ data, waitUntil: (promise: Promise<unknown>) => waited.push(promise) });
    return Promise.all(waited).then(() => undefined);
  }

  function dispatchClick(data: unknown): Promise<void> {
    const waited: Array<Promise<unknown>> = [];
    const handler = listeners.get("notificationclick");
    if (!handler) throw new Error("nessun listener 'notificationclick'");
    let closed = false;
    handler({
      notification: {
        data,
        close: () => {
          closed = true;
        },
      },
      waitUntil: (promise: Promise<unknown>) => waited.push(promise),
    });
    return Promise.all(waited).then(() => {
      if (!closed) throw new Error("la notifica non è stata chiusa");
    });
  }

  return {
    shown,
    opened,
    focused,
    navigated,
    dispatchPush,
    dispatchClick,
    setWindowClients: (clients: FakeClient[]) => {
      windowClients = clients;
    },
  };
}

const payload = (overrides: Record<string, unknown> = {}) => ({
  title: "Bob ti ha menzionato in «Prestiti»",
  body: "Ti ha menzionato in chat",
  link: { kind: "chat", appId: "books", chatId: "chat-9" },
  instanceId: "inst-1",
  ...overrides,
});

describe("service worker: evento push", () => {
  test("mostra la notifica di sistema con titolo, corpo breve e il link nei dati", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchPush({ json: () => payload() });
    expect(sw.shown.length).toBe(1);
    const shown = sw.shown[0]!;
    expect(shown.title).toBe("Bob ti ha menzionato in «Prestiti»");
    expect(shown.options.body).toBe("Ti ha menzionato in chat");
    expect(shown.options.icon).toBe("/icons/icon-192.png");
    expect(shown.options.data).toEqual({
      link: { kind: "chat", appId: "books", chatId: "chat-9" },
      instanceId: "inst-1",
    });
  });

  test("payload illeggibile o assente: titolo di ripiego, nessuna eccezione", async () => {
    const sw = loadServiceWorker();
    await sw.dispatchPush(null);
    await sw.dispatchPush({
      json: () => {
        throw new Error("non è JSON");
      },
    });
    await sw.dispatchPush({ json: () => "una stringa" });
    await sw.dispatchPush({ json: () => ({ title: "   " }) });
    expect(sw.shown.length).toBe(4);
    for (const shown of sw.shown) {
      expect(shown.title).toBe("FuegoLAB");
      expect(shown.options.body).toBe("");
    }
  });
});

describe("service worker: notificationclick apre il bersaglio", () => {
  async function clickAndGetUrl(data: unknown): Promise<string[]> {
    const sw = loadServiceWorker();
    await sw.dispatchClick(data);
    expect(sw.opened.length).toBe(1);
    return sw.opened;
  }

  test("chat → /<app>/i/<istanza>/chat/<chat>", async () => {
    expect(
      await clickAndGetUrl({
        link: { kind: "chat", appId: "books", chatId: "chat-9" },
        instanceId: "inst-1",
      }),
    ).toEqual([`${ORIGIN}/books/i/inst-1/chat/chat-9`]);
  });

  test("artefatto → /<app>/i/<istanza>/artifacts?artefatto=<id> (con encode)", async () => {
    expect(
      await clickAndGetUrl({
        link: { kind: "artifact", appId: "files", artifactId: "art 3/é" },
        instanceId: "inst-2",
      }),
    ).toEqual([`${ORIGIN}/files/i/inst-2/artifacts?artefatto=art%203%2F%C3%A9`]);
  });

  test("istanza → /<app>/i/<istanza>, app → /<app>", async () => {
    expect(
      await clickAndGetUrl({
        link: { kind: "instance", appId: "fitness" },
        instanceId: "inst-7",
      }),
    ).toEqual([`${ORIGIN}/fitness/i/inst-7`]);
    expect(
      await clickAndGetUrl({ link: { kind: "app", appId: "briefing" }, instanceId: "x" }),
    ).toEqual([`${ORIGIN}/briefing`]);
  });

  test("dati mancanti o link sconosciuto → la radice dell'app, mai un click a vuoto", async () => {
    expect(await clickAndGetUrl(null)).toEqual([`${ORIGIN}/`]);
    expect(await clickAndGetUrl({ link: { kind: "boh", appId: "books" } })).toEqual([
      `${ORIGIN}/books`,
    ]);
    expect(
      await clickAndGetUrl({ link: { kind: "chat", appId: "books" }, instanceId: "inst-1" }),
    ).toEqual([`${ORIGIN}/books`]);
  });

  test("una finestra dell'app già aperta viene riportata in primo piano e portata al bersaglio", async () => {
    const sw = loadServiceWorker();
    sw.setWindowClients([
      { url: "https://another.example/x" },
      {
        url: `${ORIGIN}/books`,
        focus: async () => {
          sw.focused.push("books");
        },
        navigate: async (url: string) => {
          sw.navigated.push(url);
        },
      },
    ]);
    await sw.dispatchClick({
      link: { kind: "chat", appId: "books", chatId: "chat-9" },
      instanceId: "inst-1",
    });
    expect(sw.focused).toEqual(["books"]);
    expect(sw.navigated).toEqual([`${ORIGIN}/books/i/inst-1/chat/chat-9`]);
    expect(sw.opened).toEqual([]);
  });

  test("se la finestra non si lascia navigare, si apre una finestra nuova", async () => {
    const sw = loadServiceWorker();
    sw.setWindowClients([
      {
        url: `${ORIGIN}/`,
        focus: async () => {},
        navigate: async () => {
          throw new Error("non controllata");
        },
      },
    ]);
    await sw.dispatchClick({
      link: { kind: "instance", appId: "media" },
      instanceId: "inst-3",
    });
    expect(sw.opened).toEqual([`${ORIGIN}/media/i/inst-3`]);
  });
});
