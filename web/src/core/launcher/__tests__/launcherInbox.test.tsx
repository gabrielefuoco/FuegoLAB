import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { InboxHitlItem } from "@fuegolab/shared/inbox";
import type { NotificationDto } from "@fuegolab/shared/notifications";
import { ToastProvider } from "@/core/ui";
import type { HitlRendererEntry } from "@/core/hitl/types";

// Dinamico **dopo** `dom.ts`: React legge `document` all'import (vedi `ui/__tests__/dom.ts`).
const { createRoot } = await import("react-dom/client");
const { HitlNotificationCard } = await import("../HitlNotificationCard");
const { launcherHitlRenderers } = await import("../hitlRenderers");
const { buildInbox, findMatchingHitlNotification } = await import("../buildInbox");
const { appAgentLabel, chatPathFor, formatInboxTime, routineReason } = await import(
  "../inboxLabels"
);

/**
 * La card HITL del **popup delle notifiche** (ticket 192/211, ex inbox del launcher): la
 * card è quella del plugin (stesso renderer della chat), la conferma chiama la rotta della
 * chat, e un `409` si vede in un toast — non in un silenzio.
 */

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function monta(nodo: ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <ToastProvider>{nodo}</ToastProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
}

function click(elemento: Element) {
  elemento.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function bottone(host: HTMLElement, testo: string): HTMLButtonElement {
  const trovato = [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === testo,
  );
  if (!trovato) throw new Error(`Bottone "${testo}" non trovato`);
  return trovato;
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

const ITEM: InboxHitlItem = {
  id: "act-1",
  appId: "books",
  agentId: "librarian",
  chatId: "chat-1",
  turnId: "turn-1",
  actionType: "books.upsert",
  status: "pending",
  payload: { title: "Solaris" },
  result: null,
  createdAt: "2026-12-16T10:00:00.000Z",
  resolvedAt: null,
};

/** Un renderer finto con la stessa forma di quelli dei plugin. */
const renderer: HitlRendererEntry<{ title: string }> = {
  getHeader: (draft) => ({ label: `Scheda: ${draft.title}`, tone: "accent" }),
  CardBody: ({ draft }) => <p>corpo-del-plugin:{draft.title}</p>,
  ReceiptRow: () => <span>ricevuta</span>,
};

const renderers = { "books.upsert": renderer as HitlRendererEntry<any> };

interface Spie {
  risolte: string[];
  committate: string[];
  refresh: number;
  unauthorized: number;
  chatAperte: number;
}

function montaCard(items: InboxHitlItem[] = [ITEM]) {
  const item = items[0]!;
  const spie: Spie = {
    risolte: [],
    committate: [],
    refresh: 0,
    unauthorized: 0,
    chatAperte: 0,
  };
  const host = monta(
    <HitlNotificationCard
      item={item}
      renderers={renderers}
      onResolved={(id) => spie.risolte.push(id)}
      onCommitted={(appId) => spie.committate.push(appId)}
      onRefresh={() => {
        spie.refresh += 1;
      }}
      onUnauthorized={() => {
        spie.unauthorized += 1;
      }}
      onOpenChat={() => {
        spie.chatAperte += 1;
      }}
    />,
  );
  return { host, spie };
}

function risposta(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("HitlNotificationCard", () => {
  test("disegna la card del plugin (stesso renderer della chat) con Conferma/Scarta", () => {
    const { host } = montaCard();

    // L'etichetta viene da `getHeader`, il corpo dal `CardBody` del plugin.
    expect(host.textContent).toContain("Scheda: Solaris");
    expect(host.textContent).toContain("corpo-del-plugin:Solaris");
    // Conferma/Scarta ci sono, e c'è il collegamento alla chat.
    bottone(host, "Conferma");
    bottone(host, "Scarta");
    expect(host.textContent).toContain("Apri la chat");
    expect(host.textContent).toContain("Libri · Libraio");
  });

  test("i renderer dei plugin arrivano dal manifest, senza import a mano", () => {
    const uniti = launcherHitlRenderers();
    // `book.upsert` e `gym.template` li dichiarano i manifest di books e fitness — se un
    // plugin smette di dichiararli, la sua card sparisce dal popup. Il core non ne aggiunge
    // più: la proposta di pagina (`pin_page`) è stata sostituita dagli artefatti (ticket 182).
    expect(uniti.pin_page).toBe(undefined);
    expect(uniti["book.upsert"]).toBeDefined();
    expect(uniti["gym.template"]).toBeDefined();
  });

  test("conferma: chiama /api/actions/:id/confirm con payload e chiave, poi l'azione esce", async () => {
    const chiamate: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push({ url, init: init ?? {} });
      return risposta(200, { ...ITEM, status: "confirmed" });
    }) as typeof fetch;

    const { host, spie } = montaCard();
    await act(async () => {
      click(bottone(host, "Conferma"));
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(chiamate).toHaveLength(1);
    expect(chiamate[0]!.url).toBe("/api/actions/act-1/confirm");
    expect(chiamate[0]!.init.method).toBe("POST");
    const corpo = JSON.parse(String(chiamate[0]!.init.body)) as {
      payload: unknown;
      requestId: string;
    };
    expect(corpo.payload).toEqual({ title: "Solaris" });
    expect(typeof corpo.requestId).toBe("string");
    expect(corpo.requestId.length > 0).toBe(true);

    expect(spie.risolte).toEqual(["act-1"]);
    expect(spie.committate).toEqual(["books"]);
    expect(spie.refresh).toBe(0);
  });

  test("scarta: chiama /api/actions/:id/reject e toglie la card", async () => {
    const chiamate: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push({ url, init: init ?? {} });
      return risposta(200, { ...ITEM, status: "rejected" });
    }) as typeof fetch;

    const { host, spie } = montaCard();
    await act(async () => {
      click(bottone(host, "Scarta"));
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(chiamate[0]!.url).toBe("/api/actions/act-1/reject");
    expect(chiamate[0]!.init.method).toBe("POST");
    expect(spie.risolte).toEqual(["act-1"]);
    // Lo scarto non committa nulla nel dominio: niente invalidazione dell'app.
    expect(spie.committate).toEqual([]);
  });

  test("409: il motivo compare in un toast, la notifica si rilegge e la card esce se già risolta altrove", async () => {
    globalThis.fetch = (async () =>
      risposta(409, {
        code: "HITL_CONFLICT",
        message: "Azione già confermata",
        reason: "Azione già confermata",
        currentAction: { ...ITEM, status: "confirmed" },
      })) as unknown as typeof fetch;

    const { host, spie } = montaCard();
    await act(async () => {
      click(bottone(host, "Conferma"));
      await new Promise((r) => setTimeout(r, 20));
    });

    // Il toast (role="alert") nomina lo stato reale, non un errore generico.
    const toast = document.querySelector('[role="alert"]');
    expect(toast?.textContent).toContain("Azione già confermata su un altro dispositivo");
    expect(spie.risolte).toEqual(["act-1"]);
    expect(spie.refresh).toBe(1);
    expect(spie.committate).toEqual([]);
  });

  test("errore non-409: il messaggio del server arriva nel toast e la card resta", async () => {
    globalThis.fetch = (async () =>
      risposta(500, {
        code: "INTERNAL",
        message: "Il server non risponde",
      })) as unknown as typeof fetch;

    const { host, spie } = montaCard();
    await act(async () => {
      click(bottone(host, "Conferma"));
      await new Promise((r) => setTimeout(r, 20));
    });

    const toast = document.querySelector('[role="alert"]');
    expect(toast?.textContent).toContain("Il server non risponde");
    expect(spie.risolte).toEqual([]);
    expect(spie.refresh).toBe(0);
    // La card è ancora lì: si può riprovare.
    expect(host.textContent).toContain("corpo-del-plugin:Solaris");
  });
});

describe("buildInbox e label", () => {
  const notifica = (over: Partial<NotificationDto> = {}): NotificationDto => ({
    id: "n-1",
    instanceId: "inst-1",
    recipientId: "u-1",
    type: "hitl",
    title: "Il Libraio propone: Scheda: Solaris",
    link: { kind: "chat", appId: "books", chatId: "chat-1" },
    actorId: null,
    createdAt: "2026-12-16T10:00:01.000Z",
    readAt: null,
    ...over,
  });

  test("separa pending e today, ordinando entrambe per più recenti in cima", () => {
    const vecchia: NotificationDto = notifica({
      id: "n-old",
      createdAt: "2026-12-16T08:00:00.000Z",
    });
    const nuova: NotificationDto = notifica({
      id: "n-new",
      type: "mention",
      createdAt: "2026-12-16T11:00:00.000Z",
    });
    const azioneVecchia: InboxHitlItem = {
      ...ITEM,
      id: "act-old",
      createdAt: "2026-12-15T09:00:00.000Z",
    };
    const azioneNuova: InboxHitlItem = {
      ...ITEM,
      id: "act-new",
      createdAt: "2026-12-16T12:00:00.000Z",
    };

    const inbox = buildInbox([vecchia, nuova], [azioneVecchia, azioneNuova]);
    expect(inbox.pending.map((a) => a.id)).toEqual(["act-new", "act-old"]);
    expect(inbox.today.map((n) => n.id)).toEqual(["n-new", "n-old"]);
  });

  test("findMatchingHitlNotification trova la notifica della stessa chat più vicina nel tempo", () => {
    const lontana = notifica({
      id: "n-far",
      createdAt: "2026-12-16T08:00:00.000Z",
    });
    const vicina = notifica({
      id: "n-near",
      createdAt: "2026-12-16T10:00:02.000Z",
    });
    const menzione = notifica({
      id: "n-mention",
      type: "mention",
      createdAt: "2026-12-16T10:00:00.000Z",
    });

    expect(findMatchingHitlNotification(ITEM, [lontana, vicina, menzione])?.id).toBe(
      "n-near",
    );
    expect(findMatchingHitlNotification(ITEM, [menzione])).toBeNull();
  });

  test("etichette: app · agente, rotta della chat, ora e motivo del run", () => {
    expect(appAgentLabel("books", "librarian")).toContain("·");
    expect(chatPathFor("books", "chat-1")).toBe("/books/chat/chat-1");
    expect(chatPathFor("sconosciuta", "chat-1")).toBe("/sconosciuta/chat/chat-1");
    expect(formatInboxTime(null)).toBe("—");
    expect(formatInboxTime("non-una-data")).toBe("—");
    expect(/^\d{2}:\d{2}$/.test(formatInboxTime("2026-12-16T10:05:00.000Z"))).toBe(true);
    expect(routineReason({ errorCode: "PROCESS_RESTART", errorMessage: null })).toBe(
      "PROCESS_RESTART",
    );
    expect(routineReason({ errorCode: null, errorMessage: "Rete giù" })).toBe("Rete giù");
    expect(routineReason({ errorCode: null, errorMessage: null })).toBeNull();
  });
});
