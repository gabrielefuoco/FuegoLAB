import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { InboxHitlItem } from "@fuegolab/shared/inbox";
import type { NotificationDto } from "@fuegolab/shared/notifications";

// Stesso accorgimento di `settingsDialog.test.tsx`: Radix Dialog usa `useLayoutEffect` in un
// pacchetto CJS che sotto Bun legge una copia diversa di React.
const reqDialog = createRequire(import.meta.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect }));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { ToastProvider } = await import("@/core/ui");
const { NotificationsPopup } = await import("../NotificationsPopup");
const { notificationsKeys } = await import("@/core/data/keys");
const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;
const USER = "anon";

function risposta(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function click(elemento: Element) {
  act(() => {
    elemento.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function bottonePerTesto(testo: string): HTMLButtonElement {
  const trovato = [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(testo),
  );
  if (!trovato) throw new Error(`Bottone "${testo}" non trovato`);
  return trovato;
}

function notifica(over: Partial<NotificationDto> = {}): NotificationDto {
  return {
    id: "n-1",
    instanceId: "inst-1",
    recipientId: "u-1",
    type: "mention",
    title: "Marco ti ha menzionato",
    link: { kind: "app", appId: "books" },
    actorId: "u-2",
    createdAt: "2026-12-16T10:00:00.000Z",
    readAt: null,
    ...over,
  };
}

const AZIONE: InboxHitlItem = {
  id: "act-1",
  appId: "books",
  agentId: "librarian",
  chatId: "chat-1",
  turnId: "turn-1",
  actionType: "book.delete",
  status: "pending",
  payload: { title: "Solaris", authors: [], coverUrl: null, reason: null },
  result: null,
  createdAt: "2026-12-16T10:00:01.000Z",
  resolvedAt: null,
};

interface Opzioni {
  notifiche: NotificationDto[];
  azioni?: InboxHitlItem[];
}

function montaPopup({ notifiche, azioni = [] }: Opzioni) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const unreadCount = notifiche.filter((n) => n.readAt === null).length;
  client.setQueryData(notificationsKeys.list(USER), {
    notifications: notifiche,
    unreadCount,
  });
  client.setQueryData(notificationsKeys.pendingHitl(USER), {
    hitl: azioni,
    routineRuns: [],
    counts: { hitl: azioni.length, routineRuns: 0 },
    page: { limit: 50, hitlOffset: 0, routineRunsOffset: 0 },
  });
  const spie = { chiuse: 0 };
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <ToastProvider>
            <Routes>
              <Route
                path="/"
                element={
                  <NotificationsPopup
                    open
                    onClose={() => {
                      spie.chiuse += 1;
                    }}
                  />
                }
              />
              <Route path="/books" element={<p>pagina-libri</p>} />
              <Route path="/books/none" element={<p>pagina-artefatti</p>} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  return { spie, client };
}

async function attendi(ms = 25) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

describe("NotificationsPopup (T11 lista piatta)", () => {
  test("HITL sopra in «In attesa di te», notifiche piatte sotto in «Oggi», nessun pager «di N»", async () => {
    montaPopup({
      notifiche: [
        notifica({
          id: "n-old",
          title: "Notifica precedente",
          type: "artifact",
          createdAt: "2026-12-16T08:00:00.000Z",
          readAt: "2026-12-16T08:05:00.000Z",
        }),
        notifica({
          id: "n-new",
          title: "Marco ti ha menzionato",
          createdAt: "2026-12-16T10:00:00.000Z",
          readAt: null,
        }),
      ],
      azioni: [AZIONE],
    });
    await attendi();

    const sections = [...document.body.querySelectorAll("[data-inbox-section]")].map((el) =>
      el.getAttribute("data-inbox-section"),
    );
    expect(sections).toEqual(["pending", "today"]);

    expect(document.body.textContent).toContain("In attesa di te");
    expect(document.body.textContent).toContain("Oggi");
    expect(document.body.textContent).toContain("1 non letta");
    expect(/\b\d+\s+di\s+\d+\b/.test(document.body.textContent ?? "")).toBe(false);

    const righe = [...document.body.querySelectorAll('[data-inbox-section="today"] button')];
    expect(righe).toHaveLength(2);
    // Più recente in cima
    expect(righe[0]!.textContent).toContain("Marco ti ha menzionato");
    expect(righe[0]!.getAttribute("data-unread")).toBe("true");
    expect(righe[1]!.textContent).toContain("Notifica precedente");
    expect(righe[1]!.getAttribute("data-unread")).toBe("false");

    const dots = righe.map((r) =>
      r.querySelector("[data-unread-dot]")?.getAttribute("data-unread-dot"),
    );
    expect(dots).toEqual(["true", "false"]);
  });

  test("click su una riga: naviga al deep-link e segna letta", async () => {
    const chiamate: Array<{ url: string; method: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push({ url, method: init?.method ?? "GET" });
      if (url.includes("/read")) {
        return risposta(200, {
          notification: notifica({ readAt: "2026-12-16T10:10:00.000Z" }),
          unreadCount: 0,
        });
      }
      return risposta(404, {});
    }) as typeof fetch;

    const { spie } = montaPopup({ notifiche: [notifica()] });
    await attendi();

    click(bottonePerTesto("Marco ti ha menzionato"));
    await attendi(40);

    expect(chiamate.some((c) => c.url === "/api/notifications/n-1/read" && c.method === "POST")).toBe(
      true,
    );
    expect(spie.chiuse).toBe(1);
    expect(document.body.textContent).toContain("pagina-libri");
  });

  test("«Segna lette»: azzera contatore e pallini unread", async () => {
    const chiamate: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push(url);
      if (url === "/api/notifications/read-all") {
        return risposta(200, { marked: 2, unreadCount: 0 });
      }
      return risposta(404, {});
    }) as typeof fetch;

    montaPopup({
      notifiche: [
        notifica({ id: "n-1", readAt: null }),
        notifica({ id: "n-2", title: "Seconda", readAt: null }),
      ],
    });
    await attendi();

    click(bottonePerTesto("Segna lette"));
    await attendi(40);

    expect(chiamate).toContain("/api/notifications/read-all");
    expect(document.body.textContent).toContain("Tutto letto");
    expect(document.body.textContent).not.toContain("Segna lette");
    const dots = [...document.body.querySelectorAll("[data-unread-dot]")].map((d) =>
      d.getAttribute("data-unread-dot"),
    );
    expect(dots).toEqual(["false", "false"]);
  });

  test("bersaglio sparito: mostra toast d'errore e non naviga", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/v1/instances")) {
        return risposta(200, {
          instances: [
            { id: "inst-1", appId: "books", name: "La mia libreria", role: "owner", agents: [], createdAt: "" },
          ],
        });
      }
      if (url === "/api/artifacts/art-sparito") {
        return risposta(404, { message: "Artefatto non trovato" });
      }
      if (url.includes("/read")) {
        return risposta(200, {
          notification: notifica({ readAt: "2026-12-16T10:10:00.000Z" }),
          unreadCount: 0,
        });
      }
      return risposta(404, {});
    }) as typeof fetch;

    montaPopup({
      notifiche: [
        notifica({
          id: "n-1",
          type: "artifact",
          title: "Nuovo artefatto sparito",
          link: { kind: "artifact", appId: "books", artifactId: "art-sparito" },
        }),
      ],
    });
    await attendi();

    click(bottonePerTesto("Nuovo artefatto sparito"));
    await attendi(40);

    const toast = document.body.querySelector('[role="alert"]');
    expect(toast?.textContent).toContain("Questo collegamento non c'è più");
    expect(document.body.textContent).not.toContain("pagina-artefatti");
  });

  test("HITL: la card si conferma in loco, esce da «In attesa di te» e segna letta la notifica collegata", async () => {
    const chiamate: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push(url);
      if (url === "/api/actions/act-1/confirm") {
        return risposta(200, { ...AZIONE, status: "confirmed" });
      }
      if (url.includes("/read")) {
        return risposta(200, {
          notification: notifica({
            id: "n-1",
            type: "hitl",
            title: "Il Libraio propone: Scheda: Solaris",
            link: { kind: "chat", appId: "books", chatId: "chat-1" },
            createdAt: "2026-12-16T10:00:02.000Z",
            readAt: "2026-12-16T10:10:00.000Z",
          }),
          unreadCount: 0,
        });
      }
      return risposta(404, {});
    }) as typeof fetch;

    montaPopup({
      notifiche: [
        notifica({
          id: "n-1",
          type: "hitl",
          title: "Il Libraio propone: Scheda: Solaris",
          link: { kind: "chat", appId: "books", chatId: "chat-1" },
          createdAt: "2026-12-16T10:00:02.000Z",
        }),
      ],
      azioni: [AZIONE],
    });
    await attendi();

    expect(document.body.querySelector('[data-inbox-section="pending"]')).not.toBeNull();
    click(bottonePerTesto("Conferma"));
    await attendi(50);

    expect(chiamate).toContain("/api/actions/act-1/confirm");
    expect(chiamate.some((url) => url === "/api/notifications/n-1/read")).toBe(true);
    const toast = document.body.querySelector('[role="status"]');
    expect(toast?.textContent).toContain("Azione confermata");
    expect(document.body.querySelector('[data-inbox-section="pending"]')).toBeNull();
  });

  test("stato vuoto senza HITL né notifiche", async () => {
    montaPopup({ notifiche: [], azioni: [] });
    await attendi();
    expect(document.body.textContent).toContain("Nessuna notifica oggi.");
    expect(document.body.querySelector('[data-inbox-section="pending"]')).toBeNull();
  });

  test("stato vuoto di «Oggi» con HITL in attesa mostra la sezione pending", async () => {
    montaPopup({ notifiche: [], azioni: [AZIONE] });
    await attendi();
    expect(document.body.querySelector('[data-inbox-section="pending"]')).not.toBeNull();
    expect(document.body.textContent).toContain("Nessuna notifica oggi.");
  });

  test("Esc chiude il popup", async () => {
    const { spie } = montaPopup({ notifiche: [notifica()] });
    await attendi();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await attendi(10);
    expect(spie.chiuse).toBe(1);
  });
});
