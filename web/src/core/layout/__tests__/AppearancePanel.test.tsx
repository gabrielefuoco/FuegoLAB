import * as bunTest from "bun:test";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";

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

const { createRoot } = await import("react-dom/client");
const { AuthProvider } = await import("@/core/auth/AuthContext");
const { ThemeProvider, useAppearance } = await import("@/core/theme");
const { ToastProvider } = await import("@/core/ui");
const { AppearancePanel } = await import("../AppearancePanel");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function mountPanel(open = true, onClose = () => {}) {
  // Un altro file di test può lasciare DOM in document.body (es. un pannello Aspetto dentro
  // il SettingsDialog): gli slider si cercano su document.body, quindi qui si riparte puliti.
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  let latest: ReturnType<typeof useAppearance> | null = null;

  function Probe() {
    latest = useAppearance();
    return null;
  }

  radice = createRoot(host);
  act(() => {
    radice!.render(
      <AuthProvider>
        <ThemeProvider>
          <ToastProvider>
            <Probe />
            <AppearancePanel open={open} onClose={onClose} />
          </ToastProvider>
        </ThemeProvider>
      </AuthProvider>,
    );
  });

  return { host, getAppearance: () => latest! };
}

function setRangeValue(input: HTMLInputElement, value: number) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  act(() => {
    setter?.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function attendi(ms = 25) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

beforeEach(() => {
  try { localStorage.clear(); } catch {}
  document.documentElement.removeAttribute("style");
  document.documentElement.style.cssText = "";
  document.body.innerHTML = "";
  document.body.removeAttribute("style");
  document.body.removeAttribute("data-appearance-dragging");
  document.body.removeAttribute("data-scroll-locked");
});

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  document.body.removeAttribute("data-appearance-dragging");
  window.localStorage.clear();
  globalThis.fetch = originalFetch;
});

describe("AppearancePanel", () => {
  test("mostra i 10 stop, la striscia dei 5 toni, l'anteprima e nessun nome/modo legacy", async () => {
    globalThis.fetch = (async () =>
      new Response("{}", { status: 404 })) as unknown as typeof fetch;

    const { getAppearance } = mountPanel(true);
    await attendi(20);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const text = dialog!.textContent ?? "";

    expect(text).toContain("Aspetto");
    expect(text).toContain("Sfondo");
    expect(text).toContain("Accento");
    expect(text).toContain("Mono (inchiostro)");
    expect(text).toContain("Scala dei toni");
    expect(text).toContain("Anteprima");
    expect(text).toContain(getAppearance().stop.label);
    // La sezione «Segui il sistema» è stata tolta: si sceglie direttamente lo sfondo.
    expect(text).not.toContain("Segui il sistema");
    expect(dialog!.querySelector('button[role="switch"][aria-label="Segui il sistema"]')).toBeNull();

    // 10 bottoni-tacca per gli stop
    const stopButtons = dialog!.querySelectorAll('button[aria-label^="Imposta sfondo "]');
    expect(stopButtons).toHaveLength(10);

    // Nomi legacy assenti
    for (const legacy of ["Fuego", "Verde", "Viola", "Giallo", "Blu", "Sistema"]) {
      expect(text).not.toContain(legacy);
    }
  });

  test("cambio sfondo: sceglie lo stop e esce da «segui il sistema»", async () => {
    globalThis.fetch = (async () =>
      new Response("{}", { status: 404 })) as unknown as typeof fetch;

    const { getAppearance } = mountPanel(true);
    await attendi(20);

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const bgSlider = dialog.querySelector<HTMLInputElement>("#appearance-bg-slider")!;
    expect(bgSlider).not.toBeNull();

    // Stato iniziale: systemOn = true; il primo movimento manuale lo spegne e sceglie lo stop.
    expect(getAppearance().appearance.systemOn).toBe(true);
    setRangeValue(bgSlider, 5);
    expect(getAppearance().appearance.systemOn).toBe(false);
    expect(getAppearance().appearance.bgStop).toBe(5);
    expect(getAppearance().stop.label).toBe("Grafite");

    // Un secondo stop, l'altro lato dell'asse: nessun vincolo di metà.
    setRangeValue(bgSlider, 3);
    expect(getAppearance().appearance.bgStop).toBe(3);
    expect(getAppearance().stop.label).toBe("Pietra");
  });

  test("cambio tinta, toggle Mono e reset con toast", async () => {
    globalThis.fetch = (async () =>
      new Response("{}", { status: 404 })) as unknown as typeof fetch;

    const { getAppearance } = mountPanel(true);
    await attendi(20);

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const hueSlider = dialog.querySelector<HTMLInputElement>("#appearance-hue-slider")!;
    setRangeValue(hueSlider, 210);
    expect(getAppearance().appearance.hue).toBe(210);

    const monoSwitch = dialog.querySelector<HTMLButtonElement>(
      'button[role="switch"][aria-label="Mono (inchiostro)"]',
    )!;
    act(() => {
      monoSwitch.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(getAppearance().appearance.mono).toBe(true);
    expect(dialog.textContent).toContain("Inchiostro");

    // Ripristina
    const resetBtn = dialog.querySelector<HTMLButtonElement>(
      'button[aria-label="Ripristina l\'aspetto predefinito"]',
    )!;
    act(() => {
      resetBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await attendi(20);

    expect(getAppearance().appearance.hue).toBe(355);
    expect(getAppearance().appearance.mono).toBe(false);
    expect(getAppearance().appearance.systemOn).toBe(true);
    expect(document.body.textContent).toContain("Aspetto ripristinato ai valori predefiniti");
  });

  test("durante il drag dei cursori imposta data-appearance-dragging sul body", async () => {
    globalThis.fetch = (async () =>
      new Response("{}", { status: 404 })) as unknown as typeof fetch;

    mountPanel(true);
    await attendi(20);

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    const bgSlider = dialog.querySelector<HTMLInputElement>("#appearance-bg-slider")!;
    act(() => {
      bgSlider.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(document.body.getAttribute("data-appearance-dragging")).toBe("true");

    act(() => {
      window.dispatchEvent(new Event("pointerup"));
    });
    expect(document.body.getAttribute("data-appearance-dragging")).toBeNull();
  });
});
