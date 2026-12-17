import "@/core/ui/__tests__/dom";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Markdown } from "../Markdown";
import { clearLinkPreviewCache } from "../LinkPreview";
import { splitFences } from "../../widgets/splitFences";

/**
 * Il documento del Briefing reso dal motore ricco condiviso (ticket 188, scenario 3):
 * lo stesso `AssistantBody` che serve chat e artefatti spezza le fence `openui-lang`
 * (`splitFences`) e passa la prosa al `Markdown` del Core. Qui si parte da un documento
 * con la forma di quelli che il Curatore scrive in `briefings/AAAA-MM-GG.md` e si verifica
 * che tutti i pezzi arrivino a destinazione:
 *
 * - markdown (titolo, elenchi, link);
 * - widget OpenUI nella fence `openui-lang` (segmento widget chiuso, non prosa);
 * - diagramma mermaid (facciata lazy col sorgente, nessuno script nell'SSR);
 * - HTML sanificato (`<details>`/`<mark>` restano, lo `<script>` sparisce);
 * - embed YouTube da un link da solo su una riga (facciata, niente iframe finché non clicchi);
 * - anteprima del link nudo (la scheda OpenGraph arriva da `/api/link-preview`).
 */

const BRIEFING = `---
title: "Briefing — 16 dicembre 2026"
date: 2026-12-16
tags: [briefing]
---

# Briefing — 16 dicembre 2026

> Executive summary — due novità dalle fonti di oggi.

## 🔥 In evidenza

- **[Rilascio di Fuego 2.0](https://example.com/blog/fuego-2)** — il rilascio con i widget.

## 🎧 Da guardare

https://www.youtube.com/watch?v=M7lc1UVf-VE

## 📊 I temi in una vista

\`\`\`openui-lang
root = Card([head, tbl])
head = CardHeader("Fonti di oggi", "2 item")
tbl = Table([Col("Fonte", fonti), Col("Item", titoli)])
fonti = ["Blog di prova", "Canale di prova"]
titoli = ["Rilascio di Fuego 2.0", "Video sui widget OpenUI"]
\`\`\`

## 🗺️ Il giro del briefing

\`\`\`mermaid
graph LR
  Fonti[Fonti] --> Fetch[Fetch]
  Fetch --> Briefing[Briefing del giorno]
\`\`\`

<details><summary>Approfondisci</summary><p>Testo <mark>evidenziato</mark> dal feed.</p></details>
<script>window.__xss = 1</script>

## 🔗 Link vault

https://example.com/blog/fuego-2
`;

function renderProse(): string {
  return splitFences(BRIEFING)
    .filter((segment) => segment.kind === "text")
    .map((segment) =>
      renderToStaticMarkup(createElement(Markdown, { source: segment.value })),
    )
    .join("\n");
}

describe("briefing: il documento passa dal motore ricco condiviso", () => {
  test("fence openui-lang = widget, il resto è prosa resa dal Markdown", () => {
    const segments = splitFences(BRIEFING);
    expect(segments.map((segment) => segment.kind)).toEqual([
      "text",
      "widget",
      "text",
    ]);
    const widget = segments[1]!;
    expect(widget.kind === "widget" && widget.closed).toBe(true);
    expect(widget.value).toContain("root = Card([head, tbl])");
  });

  test("markdown, mermaid, HTML sanificato, YouTube e link nudo", () => {
    const html = renderProse();

    // Markdown: titolo, executive summary e la voce con il link.
    expect(html).toContain("<h1>Briefing — 16 dicembre 2026</h1>");
    expect(html).toContain("Executive summary");
    expect(html).toContain("https://example.com/blog/fuego-2");

    // Mermaid: facciata lazy con il sorgente, nessuno script iniettato nell'SSR.
    expect(html).toContain("md-mermaid");
    expect(html).toContain('data-mermaid-state="loading"');
    expect(html).toContain("graph LR");
    expect(html).toContain("Fonti[Fonti] --&gt; Fetch[Fetch]");

    // HTML sanificato: i tag innocui restano, lo script sparisce con il suo contenuto.
    expect(html).toContain("<details>");
    expect(html).toContain("<summary>Approfondisci</summary>");
    expect(html).toContain("<mark>evidenziato</mark>");
    expect(html.includes("<script")).toBe(false);
    expect(html.includes("window.__xss")).toBe(false);

    // YouTube: link da solo su una riga → facciata lazy, niente iframe.
    expect(html).toContain('data-youtube-id="M7lc1UVf-VE"');
    expect(html).toContain("md-youtube-facade");
    expect(html.includes("<iframe")).toBe(false);

    // Link nudo: resta il link esterno in attesa dell'anteprima dal server.
    expect(html).toContain("md-link-standalone");
    expect(html).toContain('href="https://example.com/blog/fuego-2"');
  });
});

describe("briefing: anteprima del link nudo (scheda OpenGraph dal server)", () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearLinkPreviewCache();
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host?.remove();
    host = null;
    globalThis.fetch = originalFetch;
  });

  async function flushUi(ms = 25): Promise<void> {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  }

  test("il link del briefing mostra la scheda con titolo e descrizione OpenGraph", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          preview: {
            url: "https://example.com/blog/fuego-2",
            title: "Rilascio di Fuego 2.0",
            description: "Il rilascio con i widget e il briefing del mattino.",
            image: "https://cdn.example.com/fuego-2.jpg",
            siteName: "Blog di prova",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(Markdown, { source: "https://example.com/blog/fuego-2" }),
      );
    });

    const deadline = Date.now() + 2_500;
    while (Date.now() < deadline && !host.textContent?.includes("Rilascio di Fuego 2.0")) {
      await flushUi(15);
    }

    expect(calls[0]).toBe(
      `/api/link-preview?url=${encodeURIComponent("https://example.com/blog/fuego-2")}`,
    );
    const card = host.querySelector(".md-link-preview-card");
    expect(card?.getAttribute("href")).toBe("https://example.com/blog/fuego-2");
    expect(host.textContent).toContain("Il rilascio con i widget e il briefing del mattino.");
    expect(host.textContent).toContain("Blog di prova");
  });
});
