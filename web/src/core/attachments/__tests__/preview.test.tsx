import * as bunTest from "bun:test";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AttachmentDto } from "@fuegolab/shared/apps";
import { previewKind } from "../preview";

// Radix congela `useLayoutEffect` a no-op se un test precedente ha importato un modulo React
// prima che `dom.ts` registrasse `document`: stesso rimedio di `shadcn.test.tsx`.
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

if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
  if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
  if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
  if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
}

const { AttachmentPill } = await import("../AttachmentPill");

let radice: Root | null = null;
const fetchOriginale = globalThis.fetch;
const createObjectURLOriginale = URL.createObjectURL;
const revokeObjectURLOriginale = URL.revokeObjectURL;

beforeEach(() => {
  URL.createObjectURL = () => "blob:anteprima";
  URL.revokeObjectURL = () => {};
});

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = fetchOriginale;
  URL.createObjectURL = createObjectURLOriginale;
  URL.revokeObjectURL = revokeObjectURLOriginale;
});

function allegato(over: Partial<AttachmentDto> = {}): AttachmentDto {
  return {
    id: "a1",
    filename: "foto.png",
    mime: "image/png",
    size: 2048,
    url: "/api/attachments/a1",
    ...over,
  };
}

function monta(nodo: React.ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  radice = createRoot(host);
  act(() => radice!.render(nodo));
  return host;
}

async function attendi(condizione: () => boolean, timeoutMs = 3000): Promise<void> {
  const scadenza = Date.now() + timeoutMs;
  while (Date.now() < scadenza) {
    if (condizione()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
  throw new Error("Condizione non raggiunta");
}

/** Un server finto che risponde a `/api/attachments/:id`. */
function serverAllegato(risposta: () => Response): { chiamate: string[]; credenziali: Array<RequestCredentials | undefined> } {
  const chiamate: string[] = [];
  const credenziali: Array<RequestCredentials | undefined> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    chiamate.push(url);
    credenziali.push(init?.credentials);
    if (url.startsWith("/api/attachments/")) return risposta();
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { chiamate, credenziali };
}

function bottonePillola(host: HTMLElement, nome: string): HTMLButtonElement {
  const b = [...host.querySelectorAll("button")].find((x) =>
    x.textContent?.includes(nome),
  );
  if (!b) throw new Error(`pillola «${nome}» non trovata`);
  return b as HTMLButtonElement;
}

describe("previewKind", () => {
  test("immagini, PDF e testo hanno un'anteprima; i binari no", () => {
    expect(previewKind("image/png")).toBe("image");
    expect(previewKind("image/jpeg")).toBe("image");
    expect(previewKind("application/pdf")).toBe("pdf");
    expect(previewKind("text/plain")).toBe("text");
    expect(previewKind("text/markdown; charset=utf-8")).toBe("text");
    expect(previewKind("application/json")).toBe("text");
    expect(previewKind("application/zip")).toBeNull();
    expect(previewKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBeNull();
  });

  test("HTML e SVG non hanno anteprima attiva", () => {
    // L'SVG è un documento, non un'immagine: resta al download.
    expect(previewKind("image/svg+xml")).toBeNull();
    // L'HTML si mostra come sorgente in un <pre>, mai in un iframe.
    expect(previewKind("text/html")).toBe("text");
  });

  test("un mime generico si decide dall'estensione", () => {
    expect(previewKind("application/octet-stream", "contratto.pdf")).toBe("pdf");
    expect(previewKind("", "note.md")).toBe("text");
    expect(previewKind("application/octet-stream", "foto.jpg")).toBe("image");
    expect(previewKind("application/octet-stream", "archivio.zip")).toBeNull();
  });
});

describe("Anteprima degli allegati in dialog (ticket 169)", () => {
  test("un'immagine apre il dialog con <img>, titolo = nome file, Scarica e Chiudi", async () => {
    const server = serverAllegato(
      () => new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), { status: 200 }),
    );
    const host = monta(<AttachmentPill attachment={allegato()} />);

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    act(() => {
      bottonePillola(host, "foto.png").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await attendi(() => document.querySelector('[role="dialog"] img') !== null);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("foto.png");
    const img = dialog.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("blob:anteprima");
    expect(img.getAttribute("alt")).toBe("foto.png");
    expect(dialog.textContent).toContain("Scarica");
    expect(dialog.textContent).toContain("Chiudi");

    // Il contenuto è passato dal percorso autenticato (cookie), non da un href grezzo.
    expect(server.chiamate).toContain("/api/attachments/a1");
    expect(server.credenziali).toContain("include");
  });

  test("un testo apre il dialog con <pre> e il contenuto del file", async () => {
    serverAllegato(
      () => new Response(new Blob(["# Note\nriga due"], { type: "text/markdown" }), { status: 200 }),
    );
    const host = monta(
      <AttachmentPill
        attachment={allegato({
          id: "a2",
          filename: "note.md",
          mime: "text/markdown",
          url: "/api/attachments/a2",
        })}
      />,
    );

    act(() => {
      bottonePillola(host, "note.md").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await attendi(() => document.querySelector('[role="dialog"] pre') !== null);
    const pre = document.querySelector('[role="dialog"] pre')!;
    expect(pre.textContent).toBe("# Note\nriga due");
    // Il riquadro del testo scorre dentro di sé, non allarga il foglio.
    expect(pre.className).toContain("scroll-slim");
    expect(pre.className).toContain("max-h-");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("note.md");
  });

  test("un binario non apre il dialog: resta il download di prima", async () => {
    const server = serverAllegato(
      () => new Response(new Blob([new Uint8Array([80, 75])], { type: "application/zip" }), { status: 200 }),
    );
    const host = monta(
      <AttachmentPill
        attachment={allegato({
          id: "a3",
          filename: "pacchetto.zip",
          mime: "application/zip",
          url: "/api/attachments/a3",
        })}
      />,
    );

    act(() => {
      bottonePillola(host, "pacchetto.zip").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await attendi(() => server.chiamate.includes("/api/attachments/a3"));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test("un errore di caricamento si legge nel dialog, con Riprova", async () => {
    let chiamate = 0;
    serverAllegato(() => {
      chiamate += 1;
      return new Response("nope", { status: 404 });
    });
    const host = monta(<AttachmentPill attachment={allegato()} />);

    act(() => {
      bottonePillola(host, "foto.png").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await attendi(() =>
      (document.querySelector('[role="dialog"]')?.textContent ?? "").includes(
        "Anteprima non disponibile",
      ),
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    // Nessun vuoto silenzioso: c'è il motivo e c'è il recupero.
    expect(dialog.textContent).toContain("404");
    const riprova = [...dialog.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Riprova",
    );
    expect(riprova).toBeDefined();

    const prima = chiamate;
    act(() => {
      riprova!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await attendi(() => chiamate > prima);
    // Il secondo giro finisce dentro `act`: niente stato aggiornato a metà test.
    await attendi(() =>
      (document.querySelector('[role="dialog"]')?.textContent ?? "").includes(
        "Anteprima non disponibile",
      ),
    );
  });
});
