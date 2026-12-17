import "@/core/ui/__tests__/dom";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MermaidDiagram, MERMAID_SCRIPT_SRC, clearMermaidLoaderCache } from "../MermaidDiagram";
import { Markdown } from "../Markdown";
import { clearLinkPreviewCache } from "../LinkPreview";

let root: Root | null = null;
let host: HTMLElement | null = null;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  clearLinkPreviewCache();
  clearMermaidLoaderCache();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  globalThis.fetch = originalFetch;
  document.querySelectorAll("script").forEach((script) => {
    if (script.getAttribute("src") === MERMAID_SCRIPT_SRC) script.remove();
  });
});

function mount(node: React.ReactNode): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

async function flushUi(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await flushUi(15);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

describe("LinkPreview: anteprima dal server e fallimento silenzioso", () => {
  test("mostra la scheda OpenGraph quando il server risponde e non ripete il fetch in cache", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          preview: {
            url: "https://example.com/articolo",
            title: "Titolo OG",
            description: "Descrizione OG",
            image: "https://cdn.example.com/img.jpg",
            siteName: "Esempio",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const el = mount(<Markdown source="https://example.com/articolo" />);
    await waitFor(() => el.textContent?.includes("Titolo OG") ?? false);

    expect(calls[0]).toBe(
      `/api/link-preview?url=${encodeURIComponent("https://example.com/articolo")}`,
    );
    const card = el.querySelector(".md-link-preview-card");
    expect(card?.getAttribute("href")).toBe("https://example.com/articolo");
    expect(el.querySelector(".md-link-preview-image")?.getAttribute("src")).toBe(
      "https://cdn.example.com/img.jpg",
    );
    expect(el.textContent).toContain("Descrizione OG");
    expect(el.textContent).toContain("Esempio");

    // Rimontare lo stesso link usa la cache client: niente seconda richiesta.
    act(() => root?.unmount());
    host?.remove();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<Markdown source="https://example.com/articolo" />));
    expect(host.textContent).toContain("Titolo OG");
    expect(calls).toHaveLength(1);
  });

  test("se il fetch fallisce (o il server dice null) resta il link, senza errori", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ preview: null }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    const el = mount(<Markdown source="https://example.com/rotto" />);
    await flushUi(40);

    const link = el.querySelector("a.md-link-standalone");
    expect(link?.getAttribute("href")).toBe("https://example.com/rotto");
    expect(el.querySelector(".md-link-preview-card")).toBeNull();

    // Anche un errore di rete non rompe nulla.
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    clearLinkPreviewCache();
    const el2 = mount(<Markdown source="https://example.com/offline" />);
    await flushUi(40);
    expect(el2.querySelector("a.md-link-standalone")?.getAttribute("href")).toBe(
      "https://example.com/offline",
    );
  });
});

describe("YouTubeEmbed: iframe solo dopo il click", () => {
  test("la facciata non contiene iframe finché non si clicca, poi monta youtube-nocookie", async () => {
    const el = mount(
      <Markdown source="https://www.youtube.com/watch?v=dQw4w9WgXcQ" />,
    );
    expect(el.querySelector("iframe")).toBeNull();

    const button = el.querySelector<HTMLButtonElement>(".md-youtube-facade");
    expect(button).not.toBeNull();
    act(() => {
      button!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushUi(10);

    const iframe = el.querySelector("iframe");
    expect(iframe?.getAttribute("src")).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1",
    );
  });
});

describe("MermaidDiagram: libreria self-hosted caricata solo al bisogno", () => {
  test("senza window.mermaid inietta lo script self-hosted e mostra il sorgente", () => {
    (window as unknown as { mermaid?: unknown }).mermaid = undefined;
    const originalAppend = document.head.appendChild;
    const captured: HTMLScriptElement[] = [];
    // Intercetta l'append senza farlo scaricare a happy-dom: il load lo simula il test.
    document.head.appendChild = ((node: Node): Node => {
      if (node.nodeName === "SCRIPT") {
        captured.push(node as unknown as HTMLScriptElement);
        return node;
      }
      return originalAppend.call(document.head, node);
    }) as typeof document.head.appendChild;
    try {
      const el = mount(<MermaidDiagram code={"graph TD\nA-->B"} />);
      expect(el.textContent).toContain("graph TD");
      expect(el.querySelector('[data-mermaid-state="loading"]')).not.toBeNull();
      expect(captured).toHaveLength(1);
      expect(captured[0]!.getAttribute("src")).toBe(MERMAID_SCRIPT_SRC);
      expect(el.textContent).toContain("A-->B");
    } finally {
      document.head.appendChild = originalAppend;
    }
  });

  test("con mermaid disponibile disegna l'SVG con securityLevel strict", async () => {
    const calls: {
      initialized?: Record<string, unknown>;
      renders: number;
    } = { renders: 0 };
    (window as unknown as { mermaid?: unknown }).mermaid = {
      initialize: (config: Record<string, unknown>) => {
        calls.initialized = config;
      },
      render: async (_id: string, code: string) => {
        calls.renders += 1;
        return { svg: `<svg data-testid="mermaid-svg"><text>${code}</text></svg>` };
      },
    };

    try {
      const el = mount(<MermaidDiagram code={"graph TD\nA-->B"} />);
      await waitFor(
        () => el.querySelector('[data-mermaid-state="ready"]') !== null,
      );

      expect(calls.renders).toBe(1);
      expect(calls.initialized?.securityLevel).toBe("strict");
      expect(el.querySelector('[data-testid="mermaid-svg"]')).not.toBeNull();
      expect(el.textContent).toContain("A-->B");
    } finally {
      (window as unknown as { mermaid?: unknown }).mermaid = undefined;
    }
  });
});
