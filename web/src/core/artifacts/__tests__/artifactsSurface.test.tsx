import { afterEach, describe, expect, test } from "bun:test";
import "../../ui/__tests__/dom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import { ArtifactsSurface } from "../ArtifactsSurface";

const { createRoot } = await import("react-dom/client");

let root: Root | null = null;
const originalFetch = globalThis.fetch;

function artefatto(
  id: string,
  overrides: Partial<ArtifactDto> = {},
): ArtifactDto {
  const date = overrides.date ?? "2026-12-21T06:00:00.000Z";
  return {
    id,
    instanceId: "inst-1",
    appId: "studio",
    path: `studio/00-reti/${id}.md`,
    kind: "md",
    title: `Titolo ${id}`,
    createdByKind: "agent",
    createdBy: "insegnante",
    chatId: null,
    createdAt: date,
    updatedAt: date,
    date,
    tags: [],
    status: "pubblicata",
    order: null,
    frontmatter: {},
    ...overrides,
  };
}

function monta(nodo: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  root = createRoot(host);
  act(() => {
    root!.render(
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <TooltipProvider>{nodo}</TooltipProvider>
          </ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

async function flushUi(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(25);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

function clicca(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

describe("ArtifactsSurface (T16 / D14)", () => {
  const LIST: ArtifactDto[] = [
    artefatto("bozza-1", {
      title: "Lezione TCP e UDP",
      status: "bozza",
      tags: ["reti"],
      frontmatter: { readingTime: 5, livello: "base" },
    }),
    artefatto("pub-1", {
      title: "Protocollo HTTP",
      status: "pubblicata",
      tags: ["reti", "web"],
      frontmatter: { livello: "intermedio" },
    }),
  ];

  test("lista: UnderlineTabs di stato, filtri in sheet, cartelle leggibili e righe piatte", async () => {
    const host = monta(
      <ArtifactsSurface
        appId="studio"
        artifacts={LIST}
        error={null}
        onChanged={() => {}}
        openId={null}
        onOpenId={() => {}}
      />,
    );

    const tabs = [...host.querySelectorAll('[role="tab"]')];
    expect(
      tabs.map((tab) =>
        [...tab.querySelectorAll("span")].map((s) => s.textContent?.trim()).join(" "),
      ),
    ).toEqual(["Tutte 2", "Bozze 1", "Pubblicate 1"]);

    // Cartella leggibile, mai il path `.md`.
    expect(host.textContent).toContain("Reti");
    expect(host.textContent).not.toContain("studio/00-reti");
    expect(host.textContent).not.toContain(".md");
    expect(host.textContent).not.toContain("Markdown");
    expect(host.textContent).not.toContain("Ordine nel documento");

    // Bottone Filtri presente (al posto delle file di Chip).
    const filterBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Filtri"),
    );
    expect(filterBtn).toBeDefined();

    // Durata di lettura in riga mono quando presente nel frontmatter.
    expect(host.textContent).toContain("21 dicembre 2026 · 5 min");

    // Badge Bozza presente solo sulla bozza (1 volta nella lista, oltre al tab).
    const bozzaBadges = [...host.querySelectorAll("span")].filter(
      (s) => s.textContent === "Bozza" && s.className.includes("rounded-badge"),
    );
    expect(bozzaBadges).toHaveLength(1);

    // Filtrare tramite UnderlineTab «Bozze».
    clicca(tabs[1]!);
    await flushUi();
    expect(host.textContent).toContain("Lezione TCP e UDP");
    expect(host.textContent).not.toContain("Protocollo HTTP");
  });

  test("lettore: header a una riga, titolo text-display e corpo md-editorial", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          id: "bozza-1",
          kind: "md",
          content: "# Lezione TCP e UDP\n\nParagrafo introduttivo di prova.",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const host = monta(
      <ArtifactsSurface
        appId="studio"
        artifacts={LIST}
        error={null}
        onChanged={() => {}}
        openId="bozza-1"
        onOpenId={() => {}}
      />,
    );

    await waitFor(() => host.textContent?.includes("Paragrafo introduttivo") ?? false);

    // Header a una riga con ← Tutte, Modifica in chat e menu ⋯.
    const header = host.querySelector("header")!;
    expect(header.textContent).toContain("Tutte");
    expect(header.textContent).toContain("Modifica in chat");
    expect(header.querySelector('button[aria-label="Altre azioni"]')).not.toBeNull();

    // Nessun box metadati né barra del path in pagina.
    expect(host.textContent).not.toContain("studio/00-reti/bozza-1.md");

    // Titolo in serif (`text-display`) e corpo editoriale (`md-editorial`).
    const h1 = host.querySelector("h1")!;
    expect(h1.className).toContain("text-display");
    expect(h1.textContent).toBe("Lezione TCP e UDP");
    expect(host.querySelector(".md-editorial")).not.toBeNull();
  });
});
