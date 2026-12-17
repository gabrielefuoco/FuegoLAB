import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "@/core/ui/__tests__/dom";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";

/*
 * Stesso rimedio di `settingsDialog.test.tsx`: se un test precedente ha importato Radix
 * prima che `dom.ts` registrasse `document`, il dialog non compare nel DOM.
 */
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

const { CreateInstanceDialog } = await import("../CreateInstanceDialog");
const { createRoot } = await import("react-dom/client");

/**
 * Il «+» del rail (ticket 175): nome + agenti dell'app, deselezionabili, **almeno uno**.
 */

let radice: Root | null = null;

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(nodo));
  return contenitore;
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

const attesa = () => act(async () => {
  await new Promise((r) => setTimeout(r, 20));
});

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

/** `Input` controllato: React vuole il setter nativo per registrare il cambio. */
function scrivi(input: HTMLInputElement, valore: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const agenti = [
  { id: "gym-coach", name: "Coach" },
  { id: "dietitian", name: "Nutrizionista" },
];

async function apri(extra: Partial<Parameters<typeof CreateInstanceDialog>[0]> = {}) {
  const chiamate: { name: string; agentIds: string[] }[] = [];
  monta(
    <CreateInstanceDialog
      open
      onClose={() => {}}
      agents={agenti}
      onCreate={async (name, agentIds) => {
        chiamate.push({ name, agentIds });
      }}
      {...extra}
    />,
  );
  await attesa();
  const dialog = document.body.querySelector('[role="dialog"]')!;
  return { dialog, chiamate };
}

describe("CreateInstanceDialog", () => {
  test("propone tutti gli agenti dell'app, selezionati, e li lascia deselezionare", async () => {
    const { dialog } = await apri();
    const chips = [...dialog.querySelectorAll('button[aria-pressed]')];
    expect(chips.map((c) => c.getAttribute("aria-label"))).toEqual([
      "Coach",
      "Nutrizionista",
    ]);
    expect(chips.every((c) => c.getAttribute("aria-pressed") === "true")).toBe(true);
    clicca(chips[1]!);
    expect(chips[1]!.getAttribute("aria-pressed")).toBe("false");
    expect(chips[0]!.getAttribute("aria-pressed")).toBe("true");
  });

  test("senza nome non si crea; col nome chiama onCreate con nome e agenti scelti", async () => {
    const { dialog, chiamate } = await apri();
    const crea = [...dialog.querySelectorAll("button")].find(
      (b) => b.getAttribute("type") === "submit",
    )!;
    expect(crea.hasAttribute("disabled")).toBe(true);

    const input = dialog.querySelector("input")!;
    scrivi(input, "  Casa  ");
    expect(crea.hasAttribute("disabled")).toBe(false);

    // Deseleziona il secondo agente: la creazione porta solo quelli rimasti.
    clicca(dialog.querySelector('button[aria-label="Nutrizionista"]')!);
    clicca(crea);
    await attesa();
    expect(chiamate).toEqual([{ name: "Casa", agentIds: ["gym-coach"] }]);
  });

  test("almeno un agente: via l'ultimo, il messaggio lo dice e il bottone si spegne", async () => {
    const { dialog, chiamate } = await apri();
    const input = dialog.querySelector("input")!;
    scrivi(input, "Casa");
    const crea = [...dialog.querySelectorAll("button")].find(
      (b) => b.getAttribute("type") === "submit",
    )!;
    for (const id of ["Coach", "Nutrizionista"]) {
      clicca(dialog.querySelector(`button[aria-label="${id}"]`)!);
    }
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(
      "Serve almeno un agente.",
    );
    expect(crea.hasAttribute("disabled")).toBe(true);
    clicca(crea);
    await attesa();
    expect(chiamate).toEqual([]);
  });

  test("il segnaposto del nome è quello dell'app (La mia libreria)", async () => {
    const { dialog } = await apri({ defaultName: "La mia libreria" });
    expect(dialog.querySelector("input")!.getAttribute("placeholder")).toBe(
      "La mia libreria",
    );
  });

  test("se la creazione fallisce, l'errore resta nel dialogo", async () => {
    const { dialog } = await apri({
      onCreate: async () => {
        throw new Error("Nome già usato");
      },
    });
    scrivi(dialog.querySelector("input")!, "Casa");
    const crea = [...dialog.querySelectorAll("button")].find(
      (b) => b.getAttribute("type") === "submit",
    )!;
    clicca(crea);
    await attesa();
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Nome già usato");
  });
});
