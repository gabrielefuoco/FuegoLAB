import * as bunTest from "bun:test";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "./dom";
import { act, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Root } from "react-dom/client";
import type { PhotoViewerItem } from "../PhotoViewer";

function resetDomUrl() {
  (window as unknown as { happyDOM?: { setURL: (url: string) => void } }).happyDOM?.setURL(
    "http://localhost:3000/",
  );
}
resetDomUrl();

const reqDialog = createRequire(import.meta.resolve("@radix-ui/react-dialog"));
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

const { createRoot } = await import("react-dom/client");
const { PhotoViewer } = await import("../PhotoViewer");

let radice: Root | null = null;

beforeEach(() => {
  resetDomUrl();
});

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

function monta(nodo: React.ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  radice = createRoot(host);
  act(() => radice!.render(nodo));
  return host;
}

function clicca(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function premiTasto(target: EventTarget, key: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

function swipe(el: Element, startX: number, endX: number, startY = 200, endY = 205) {
  act(() => {
    const start = new Event("touchstart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "touches", {
      value: [{ clientX: startX, clientY: startY }],
    });
    el.dispatchEvent(start);

    const end = new Event("touchend", { bubbles: true, cancelable: true });
    Object.defineProperty(end, "changedTouches", {
      value: [{ clientX: endX, clientY: endY }],
    });
    el.dispatchEvent(end);
  });
}

const PHOTOS: PhotoViewerItem[] = [
  { url: "/img/1-small.jpg", largeUrl: "/img/1-large.jpg", alt: "Foto 1" },
  { url: "/img/2-small.jpg", largeUrl: "/img/2-large.jpg", alt: "Foto 2" },
  { url: "/img/3-small.jpg", alt: "Foto 3" },
];

describe("PhotoViewer", () => {
  test("chiuso non produce markup e rispetta i token di raggio", () => {
    expect(renderToStaticMarkup(<PhotoViewer open={false} onClose={() => {}} photos={PHOTOS} />)).toBe("");
  });

  test("apre all'indice iniziale, mostra largeUrl ?? url, contatore, bottoni prev/next e chiudi >= 44px", () => {
    let closed = 0;
    monta(
      <PhotoViewer
        open
        onClose={() => {
          closed += 1;
        }}
        photos={PHOTOS}
        initialIndex={1}
        title="Wawel"
      />,
    );

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("Wawel");

    const counter = dialog.querySelector('[data-photoviewer-counter="true"]')!;
    expect(counter.textContent).toBe("2 / 3");

    const img = dialog.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/img/2-large.jpg");
    expect(img.getAttribute("alt")).toBe("Foto 2");

    // Nessun raggio primitivo
    for (const classe of ["rounded-md", "rounded-lg", "rounded-xl", "rounded-2xl", "rounded-full"]) {
      expect(dialog.outerHTML).not.toContain(classe);
    }

    // Chiudi ha classe h-11 w-11 (>= 44px)
    const closeBtn = dialog.querySelector('button[aria-label="Chiudi"]') as HTMLButtonElement;
    expect(closeBtn.className).toContain("h-11");
    expect(closeBtn.className).toContain("w-11");

    // Navigazione next -> foto 3 senza largeUrl usa url
    const nextBtn = dialog.querySelector('button[aria-label="Foto successiva"]') as HTMLButtonElement;
    const prevBtn = dialog.querySelector('button[aria-label="Foto precedente"]') as HTMLButtonElement;
    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(false);

    clicca(nextBtn);
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("3 / 3");
    expect((dialog.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe("/img/3-small.jpg");
    expect(nextBtn.disabled).toBe(true);

    clicca(prevBtn);
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("2 / 3");

    clicca(closeBtn);
    expect(closed).toBe(1);
  });

  test("foto singola nasconde frecce prev/next", () => {
    monta(<PhotoViewer open onClose={() => {}} photos={[PHOTOS[0]!]} />);
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('button[aria-label="Foto precedente"]')).toBeNull();
    expect(dialog.querySelector('button[aria-label="Foto successiva"]')).toBeNull();
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 1");
  });

  test("tastiera (ArrowRight, ArrowLeft, Esc) e ripristino focus sul trigger", async () => {
    function Demo() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" id="trigger" onClick={() => setOpen(true)}>
            Apri
          </button>
          <PhotoViewer open={open} onClose={() => setOpen(false)} photos={PHOTOS} title="Wawel" />
        </div>
      );
    }

    const host = monta(<Demo />);
    const trigger = host.querySelector("#trigger") as HTMLButtonElement;
    trigger.focus();
    clicca(trigger);

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 3");

    premiTasto(dialog, "ArrowRight");
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("2 / 3");

    premiTasto(dialog, "ArrowLeft");
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 3");

    premiTasto(dialog, "Escape");
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test("click sullo sfondo chiude, click sull'immagine no; swipe cambia foto", () => {
    let closed = 0;
    monta(
      <PhotoViewer
        open
        onClose={() => {
          closed += 1;
        }}
        photos={PHOTOS}
      />,
    );

    const backdrop = document.body.querySelector('[data-photoviewer-backdrop="true"]')!;
    const img = backdrop.querySelector("img")!;

    clicca(img);
    expect(closed).toBe(0);

    // Swipe sinistra -> foto 2, swipe destra -> foto 1
    swipe(backdrop, 260, 140);
    expect(document.body.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("2 / 3");
    swipe(backdrop, 120, 240);
    expect(document.body.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 3");

    clicca(backdrop);
    expect(closed).toBe(1);
  });

  test("fallback su onError: prima ripiega da largeUrl a url, poi mostra stato non disponibile", () => {
    monta(<PhotoViewer open onClose={() => {}} photos={[PHOTOS[0]!]} />);

    const img1 = document.body.querySelector("img") as HTMLImageElement;
    expect(img1.getAttribute("src")).toBe("/img/1-large.jpg");

    // Errore sulla large -> ripiega su url
    act(() => {
      img1.dispatchEvent(new Event("error"));
    });
    const img2 = document.body.querySelector("img") as HTMLImageElement;
    expect(img2).not.toBeNull();
    expect(img2.getAttribute("src")).toBe("/img/1-small.jpg");

    // Errore anche sulla small -> mostra tile fallback
    act(() => {
      img2.dispatchEvent(new Event("error"));
    });
    expect(document.body.querySelector("img")).toBeNull();
    expect(document.body.querySelector('[data-photoviewer-fallback="true"]')).not.toBeNull();
  });
});
