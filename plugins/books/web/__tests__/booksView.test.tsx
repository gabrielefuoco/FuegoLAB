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
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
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
      await new Promise((resolve) => setTimeout(resolve, 15));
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
    categories: ["Narrativa / Romanzo"],
    flair: ["Narrativa / Romanzo", "Sudcoreana"],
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

describe("LibraryView — CollectionView, griglia/lista e filtri in sheet", () => {
  test("parte in griglia, passa a lista piatta con generi normalizzati come testo e filtra da FilterSheet", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(LIBRI), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    const selected: string[] = [];
    const host = monta(<LibraryView onSelectBook={(b) => selected.push(b.id)} />);

    await attendi(() => (host.textContent ?? "").includes("La vegetariana"));

    // Tab con conteggi in UnderlineTabs
    const tabs = host.querySelectorAll('[role="tab"]');
    expect(tabs.length).toBe(2);
    expect(tabs[0]!.textContent).toContain("Letti");
    expect(tabs[0]!.textContent).toContain("2");
    expect(tabs[1]!.textContent).toContain("Da leggere");
    expect(tabs[1]!.textContent).toContain("0");

    // Default: griglia
    expect(host.querySelector('[data-view-mode="grid"]')).not.toBeNull();
    expect(host.querySelector('[data-view-mode="list"]')).toBeNull();

    // Scambio a lista piatta
    const toggleBtn = host.querySelector('button[aria-label="Passa alla vista a lista"]') as HTMLButtonElement;
    expect(toggleBtn).not.toBeNull();
    clicca(toggleBtn);
    const list = host.querySelector('[data-view-mode="list"]') as HTMLElement | null;
    expect(list).not.toBeNull();
    expect(list!.className).toContain("divide-y");
    expect(host.textContent).toContain("Han Kang · 2016");
    expect(host.textContent).toContain("8,5");
    expect(host.textContent).toContain("Trama lunga di Yeong-hye.");
    // Generi normalizzati in testo mono minuscolo (senza "/" né Chip)
    expect(host.textContent).toContain("narrativa · sudcoreana");
    expect(host.textContent).not.toContain("Narrativa / Romanzo");

    // Apri FilterSheet e filtra per genere "sudcoreana"
    clicca(bottoneConTesto(host, "Filtri"));
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);
    const dialog = document.body.querySelector('[role="dialog"]')!;
    clicca(bottoneConTesto(dialog, "sudcoreana"));
    clicca(bottoneConTesto(dialog, "Applica"));
    await attendi(() => !host.textContent?.includes("1984"));
    expect(host.textContent).toContain("La vegetariana");
    expect(host.textContent).not.toContain("1984");

    clicca(bottoneConTesto(host, "La vegetariana"));
    expect(selected).toEqual(["b1"]);
  });
});

describe("BookDetailSheet — autosave, indicatore e azioni essenziali", () => {
  test("niente Salva modifiche né Chiedi simili; autosave con debounce 400 ms e indicatore Salvato", async () => {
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
      />,
    );

    expect(document.body.textContent).toContain("LETTO · 2016 · Adelphi · 176 pp. · ISBN 9788845978432");
    expect(document.body.textContent).not.toContain("Salva modifiche");
    expect(document.body.textContent).not.toContain("Chiedi simili in chat");
    expect(document.body.textContent).toContain("Rimuovi dalla libreria");
    expect(document.body.querySelector('button[aria-label="Aggiorna copertina"]')).toBeNull();
    // Si apre in Google Books (per ISBN): link esterno accanto a «Rimuovi dalla libreria».
    const gbooks = document.body.querySelector('a[href^="https://books.google.com/books?vid=ISBN"]');
    expect(gbooks?.getAttribute("href")).toBe("https://books.google.com/books?vid=ISBN9788845978432");
    expect(gbooks?.getAttribute("target")).toBe("_blank");
    // Niente campo lingua.
    expect(document.body.textContent).not.toContain("Lingua");

    // Incrementa di 0,5 -> 9
    const plus = document.body.querySelector('button[aria-label="Aumenta Voto"]') as HTMLButtonElement;
    clicca(plus);
    expect(document.body.textContent).toContain("9/10");

    // Attendi debounce autosave (400 ms)
    await attendi(() => patches.length === 1, 1500);
    expect(patches[0]).toEqual({
      status: "read",
      rating: 9,
      readAt: "2026-12-14",
      notes: "Molto bello",
      flair: ["narrativa", "sudcoreana"],
    });
    expect(updated).toBe(1);
    await attendi(() => document.body.textContent?.includes("✓ Salvato") ?? false);
  });

  test("errore autosave non chiude la scheda e mostra Non salvato · Riprova", async () => {
    let attempts = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        attempts += 1;
        if (attempts === 1) {
          return new Response(JSON.stringify({ error: "boom" }), { status: 500 });
        }
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    let closed = 0;
    monta(
      <BookDetailSheet
        book={LIBRI[0]!}
        onClose={() => {
          closed += 1;
        }}
        onUpdated={() => {}}
      />,
    );

    const plus = document.body.querySelector('button[aria-label="Aumenta Voto"]') as HTMLButtonElement;
    clicca(plus);

    await attendi(() => document.body.textContent?.includes("Non salvato") ?? false, 1500);
    expect(closed).toBe(0);

    clicca(bottoneConTesto(document.body, "Riprova"));
    await attendi(() => document.body.textContent?.includes("✓ Salvato") ?? false, 1500);
    expect(attempts).toBe(2);
  });
});
