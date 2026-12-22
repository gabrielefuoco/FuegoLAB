import "@/core/ui/__tests__/dom";
import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { AssistantBody, MarkdownFallback } from "@/core/widgets/AssistantBody";

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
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
    await flushUi(20);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

describe("AssistantBody — fallback del markdown senza testo grezzo", () => {
  test("il fallback del Suspense di MarkdownPart mostra lo skeleton, mai il testo grezzo", () => {
    const grezzo = "# Titolo segreto\n\nTesto **grassetto** con `codice`.";
    const markup = renderToStaticMarkup(<MarkdownFallback text={grezzo} />);

    expect(markup).not.toContain("Titolo segreto");
    expect(markup).not.toContain("grassetto");
    expect(markup).not.toContain("codice");
    expect(markup).not.toContain("whitespace-pre-wrap");
    expect(markup).toContain("animate-pulse");
    expect(markup).toContain('role="status"');
  });

  test("il corpo della risposta disegna il markdown renderizzato, non il grezzo", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(<AssistantBody text={"# Titolo segreto\n\nTesto **grassetto**."} />);
    });

    await waitFor(
      () => host.querySelector("h1")?.textContent?.includes("Titolo segreto") ?? false,
    );
    expect(host.querySelector("strong")?.textContent).toBe("grassetto");
    expect(host.querySelector(".whitespace-pre-wrap")).toBeNull();
    expect(host.querySelectorAll(".animate-pulse").length).toBe(0);
  });
});
