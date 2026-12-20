import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import type { BookViewItem } from "../bookUtils";

const requireDaWeb = createRequire(
  new URL("../../../../web/package.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
);
const reqDialog = createRequire(requireDaWeb.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
const useLayoutEffectMock = await import("react").then((mod) => mod.useLayoutEffect);
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect: useLayoutEffectMock }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect: useLayoutEffectMock }));

if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
  if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
  if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
  if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
}

const { createRoot } = await import("react-dom/client");
const { LibraryView } = await import("../components/LibraryView");
const { BookDetailSheet } = await import("../components/BookDetailSheet");

let radice: Root | null = null;
const fetchOriginale = globalThis.fetch;

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = fetchOriginale;
});

function monta(nodo: React.ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  radice = createRoot(host);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <ToastProvider>
            <TooltipProvider>{nodo}</TooltipProvider>
          </ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return host;
}

function clicca(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 3000): Promise<void> {
  const scadenza = Date.now() + timeoutMs;
  while (Date.now() < scadenza) {
    if (condizione()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error("Condizione non raggiunta");
}

function bottoneConTesto(radice: ParentNode, testo: string): HTMLButtonElement {
  const trovato = [...radice.querySelectorAll("button")].find((bottone) =>
    bottone.textContent?.includes(testo),
  );
  if (!trovato) throw new Error(`Bottone «${testo}» non trovato`);
  return trovato as HTMLButtonElement;
}

const LIBRI: BookViewItem[] = [
  {
    id: "b1",
    externalId: null,
    isbn13: "9788845978432",
    title: "La vegetariana",
    authors: ["Han Kang"],
    publishedYear: 2016,
    categories: ["Narrativa"],
    flair: ["Narrativa", "Sudcoreana"],
    description: "Breve descrizione",
    longDescription: "Trama lunga di Yeong-hye.",
    pages: 176,
    publisher: "Adelphi",
    language: "Coreano",
    coverUrl: "https://example.com/veg.jpg",
    gallery: [
      { kind: "cover", url: "https://example.com/veg.jpg" },
      { kind: "spine", url: "https://example.com/veg-spine.jpg" },
    ],
    status: "read",
    rating: 8.5,
    notes: "Molto bello",
    readAt: "2026-12-14",
    createdAt: "2026-12-14T10:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z",
  },
  {
    id: "b2",
    externalId: null,
    isbn13: null,
    title: "1984",
    authors: ["George Orwell"],
    publishedYear: 2013,
    categories: ["Distopia"],
    flair: ["Distopia"],
    description: "Winston Smith",
    longDescription: null,
    pages: null,
    publisher: null,
    language: null,
    coverUrl: null,
    gallery: [],
    status: "read",
    rating: 10,
    notes: null,
    readAt: "2026-12-01",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  },
];

describe("LibraryView — card, filtri flair e ordinamento", () => {
  test("mostra voto con mezze stelle, filtra per flair e cicla ordinamento con Titolo", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(LIBRI), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    const selected: string[] = [];
    const host = monta(<LibraryView onSelectBook={(b) => selected.push(b.id)} />);

    await attendi(() => (host.textContent ?? "").includes("La vegetariana"));
    expect(host.textContent).toContain("Letti 2 · Da leggere 0");
    expect(host.textContent).toContain("Han Kang · 2016");
    expect(host.textContent).toContain("8,5");
    expect(host.textContent).toContain("Trama lunga di Yeong-hye.");

    // Filtro per flair
    clicca(bottoneConTesto(host, "Sudcoreana"));
    expect(host.textContent).toContain("La vegetariana");
    expect(host.textContent).not.toContain("1984");
    clicca(bottoneConTesto(host, "Sudcoreana"));
    expect(host.textContent).toContain("1984");

    // Ordinamento: Recenti -> Voto -> Titolo
    clicca(bottoneConTesto(host, "Ordina: Recenti"));
    expect(host.textContent).toContain("Ordina: Voto");
    clicca(bottoneConTesto(host, "Ordina: Voto"));
    expect(host.textContent).toContain("Ordina: Titolo");

    clicca(bottoneConTesto(host, "La vegetariana"));
    expect(selected).toEqual(["b1"]);

    // BUG-1: `@container` deve stare su un antenato della griglia `@[34rem]:grid-cols-2`, non sulla griglia stessa
    const grid = host.querySelector(".grid") as HTMLElement | null;
    expect(grid).not.toBeNull();
    expect(grid!.className).toContain("@[34rem]:grid-cols-2");
    expect(grid!.className.split(/\s+/)).not.toContain("@container");
    const containerAncestor = grid!.parentElement;
    expect(containerAncestor).not.toBeNull();
    expect(containerAncestor!.className.split(/\s+/)).toContain("@container");
  });
});

describe("BookDetailSheet — voto 0,5, flair editabili e salvataggio", () => {
  test("stepper a passi 0,5, flair e salvataggio inviano il payload aggiornato", async () => {
    const patches: unknown[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    let updated = 0;
    monta(
      <BookDetailSheet
        book={LIBRI[0]!}
        onClose={() => {}}
        onUpdated={() => {
          updated += 1;
        }}
        onAskSimilar={() => {}}
      />,
    );

    expect(document.body.textContent).toContain("Adelphi · 176 pp. · ISBN 9788845978432");
    expect(document.body.textContent).toContain("Coreano");
    expect(document.body.textContent).toContain("8,5");
    expect(document.body.textContent).not.toContain("8.5");

    // Incrementa di 0,5 -> 9, poi decrementa -> 8,5
    const plus = document.body.querySelector('button[aria-label="Aumenta Voto"]') as HTMLButtonElement;
    const minus = document.body.querySelector('button[aria-label="Diminuisci Voto"]') as HTMLButtonElement;
    clicca(plus);
    expect(document.body.textContent).toContain("9/10");
    clicca(minus);
    expect(document.body.textContent).toContain("8,5/10");
    expect(document.body.textContent).not.toContain("8.5");

    // Aggiungi un flair e salva
    const flairInput = document.body.querySelector('input[placeholder="Aggiungi genere o etichetta..."]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(flairInput, "Premio Booker");
      flairInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    clicca(bottoneConTesto(document.body, "Aggiungi"));
    expect(document.body.textContent).toContain("Premio Booker");

    clicca(bottoneConTesto(document.body, "Salva modifiche"));
    await attendi(() => patches.length === 1);
    expect(patches[0]).toEqual({
      status: "read",
      rating: 8.5,
      readAt: "2026-12-14",
      notes: "Molto bello",
      flair: ["Narrativa", "Sudcoreana", "Premio Booker"],
    });
    expect(updated).toBe(1);
  });

  test("nasconde la riga Lingua quando la lingua del libro è assente", () => {
    monta(
      <BookDetailSheet
        book={LIBRI[1]!}
        onClose={() => {}}
        onUpdated={() => {}}
        onAskSimilar={() => {}}
      />,
    );
    expect(document.body.textContent).not.toContain("Lingua");
    expect(document.body.textContent).not.toContain("—");
  });
});
