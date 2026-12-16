import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { InboxHitlItem } from "@fuegolab/shared/inbox";
import { ToastProvider } from "@/core/ui";
import type { HitlRendererEntry } from "@/core/hitl/types";

// Dinamico **dopo** `dom.ts`: React legge `document` all'import (vedi `ui/__tests__/dom.ts`).
const { createRoot } = await import("react-dom/client");
const { LauncherHitlSection } = await import("../LauncherHitlSection");
const { launcherHitlRenderers } = await import("../hitlRenderers");
const { appAgentLabel, chatPathFor, routineReason } = await import("../inboxLabels");

/**
 * L'inbox HITL del launcher (ticket 168): la card è quella del **plugin** (stesso renderer
 * della chat), la conferma chiama la rotta della chat, e un `409` si vede in un toast —
 * non in un silenzio.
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
}

function montaSezione(items: InboxHitlItem[] = [ITEM]) {
  const spie: Spie = { risolte: [], committate: [], refresh: 0, unauthorized: 0 };
  const host = monta(
    <LauncherHitlSection
      items={items}
      total={items.length}
      renderers={renderers}
      hasMore={false}
      loadingMore={false}
      onLoadMore={() => {}}
      onResolved={(id) => spie.risolte.push(id)}
      onCommitted={(appId) => spie.committate.push(appId)}
      onRefresh={() => {
        spie.refresh += 1;
      }}
      onUnauthorized={() => {
        spie.unauthorized += 1;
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

describe("LauncherHitlSection", () => {
  test("disegna la card del plugin (stesso renderer della chat) e il conteggio del badge", () => {
    const { host } = montaSezione();

    // L'etichetta viene da `getHeader`, il corpo dal `CardBody` del plugin.
    expect(host.textContent).toContain("Scheda: Solaris");
    expect(host.textContent).toContain("corpo-del-plugin:Solaris");
    // Conferma/Scarta ci sono, e il conteggio è quello del totale (non delle righe).
    // `bottone` lancia se non lo trova: qui basta chiederli.
    bottone(host, "Conferma");
    bottone(host, "Scarta");
    expect(host.querySelector("section")?.getAttribute("aria-label")).toBe(
      "Azioni in attesa",
    );
    expect(host.querySelector("section")?.textContent).toContain("1");
  });

  test("i renderer dei plugin arrivano al launcher dal manifest, senza import a mano", () => {
    const uniti = launcherHitlRenderers();
    // `pin_page` è del core; `book.upsert` e `gym.template` li dichiarano i manifest di
    // books e fitness — se un plugin smette di dichiararli, la sua card sparisce dal launcher.
    expect(uniti.pin_page).toBeDefined();
    expect(uniti["book.upsert"]).toBeDefined();
    expect(uniti["gym.template"]).toBeDefined();
  });

  test("conferma: chiama /api/actions/:id/confirm con payload e chiave, poi l'azione esce dall'inbox", async () => {
    const chiamate: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      chiamate.push({ url, init: init ?? {} });
      return risposta(200, { ...ITEM, status: "confirmed" });
    }) as typeof fetch;

    const { host, spie } = montaSezione();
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

    const { host, spie } = montaSezione();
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

  test("409: il motivo compare in un toast, l'inbox si rilegge e la card esce se già risolta altrove", async () => {
    globalThis.fetch = (async () =>
      risposta(409, {
        code: "HITL_CONFLICT",
        message: "Azione già confermata",
        reason: "Azione già confermata",
        currentAction: { ...ITEM, status: "confirmed" },
      })) as unknown as typeof fetch;

    const { host, spie } = montaSezione();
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

    const { host, spie } = montaSezione();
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

  test("etichette: app · agente, rotta della chat e motivo del run", () => {
    expect(appAgentLabel("books", "librarian")).toContain("·");
    expect(chatPathFor("books", "chat-1")).toBe("/books/chat/chat-1");
    expect(chatPathFor("sconosciuta", "chat-1")).toBe("/sconosciuta/chat/chat-1");
    expect(routineReason({ errorCode: "PROCESS_RESTART", errorMessage: null })).toBe(
      "PROCESS_RESTART",
    );
    expect(routineReason({ errorCode: null, errorMessage: "Rete giù" })).toBe("Rete giù");
    expect(routineReason({ errorCode: null, errorMessage: null })).toBeNull();
  });
});
