import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { ChatSummary } from "@fuegolab/shared/apps";
import type { CommandItem, CommandSources } from "../commands";

/*
 * Stesso rimedio di `ui/__tests__/shadcn.test.tsx`: se un test precedente ha importato
 * `@openuidev/react-ui` prima che `dom.ts` registrasse `document`, Radix congela
 * `useLayoutEffect` a no-op e il dialogo non compare nel DOM.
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

const { CommandPalette } = await import("../CommandPalette");
const { isCommandHotkey, useCommandHotkey } = await import("../useCommandHotkey");
// Dinamico **dopo** `dom.ts`: con un import statico React cattura i globali prima che
// `document` esista e gli eventi `input` non arrivano a `onChange` (verificato).
const { createRoot } = await import("react-dom/client");

/**
 * Il comportamento della palette (ticket 166): filtro, frecce + Invio, `Esc`, aria.
 *
 * Il markup da solo non basta — `aria-activedescendant` è vero solo se combacia con
 * l'opzione accesa, e le frecce sono stato, non attributi.
 */

const CHAT: ChatSummary = {
  id: "chat-1",
  appId: "books",
  agentId: "librarian",
  title: "Chat della libreria",
  archived: false,
  lastContextTokens: null,
  pendingCount: 0,
  updatedAt: "2026-12-16T10:00:00.000Z",
};

const SORGENTI: CommandSources = {
  apps: [
    {
      id: "books",
      name: "Libri",
      tagline: "La tua libreria",
      basePath: "/books",
      agents: [{ id: "librarian", name: "Bibliotecario", description: "Cerca fra i libri" }],
    },
    {
      id: "fitness",
      name: "Fitness",
      tagline: "Allenamento e dieta",
      basePath: "/fitness",
      agents: [{ id: "coach", name: "Coach" }],
    },
  ],
  currentAppId: "books",
  chats: [CHAT],
  routeChatId: null,
  routeAgentId: null,
  storedAgentId: null,
  artifacts: [],
  shellConnected: true,
  queue: null,
};

let radice: Root | null = null;
let contenitore: HTMLDivElement | null = null;

function monta(nodo: React.ReactNode) {
  contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(nodo));
  return contenitore;
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  contenitore?.remove();
  contenitore = null;
  document.body.innerHTML = "";
});

/** Attende un giro di microtask/render (Radix apre il Portal in un effetto). */
const attendi = async (condizione: () => boolean, giri = 40) => {
  for (let i = 0; i < giri; i += 1) {
    if (condizione()) return;
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    });
  }
  throw new Error("condizione mai raggiunta");
};

const campo = () =>
  document.querySelector<HTMLInputElement>('input[role="combobox"]');

/** Scrive nel campo come farebbe la tastiera: React ascolta `input`, non `change`. */
const scrivi = (input: HTMLInputElement, valore: string) => {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const tasto = (target: EventTarget, key: string) => {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
};

const voci = () =>
  [...document.querySelectorAll('[role="option"]')].map(
    (o) => o.firstElementChild?.firstElementChild?.textContent ?? "",
  );

function palette(chiuso: (i: CommandItem) => void, onClose: () => void = () => {}) {
  return (
    <CommandPalette
      open
      onClose={onClose}
      sources={SORGENTI}
      onSelect={(item) => chiuso(item)}
    />
  );
}

describe("CommandPalette: aria e struttura", () => {
  test("è un dialogo modale con un combobox che nomina la voce attiva", async () => {
    monta(palette(() => {}));
    await attendi(() => campo() !== null);

    const dialogo = document.querySelector('[role="dialog"]');
    expect(dialogo?.getAttribute("aria-modal")).toBe("true");

    const input = campo()!;
    expect(input.getAttribute("aria-controls")).toBe("command-palette-list");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.getAttribute("aria-autocomplete")).toBe("list");

    // `aria-activedescendant` punta a un'opzione vera, ed è quella accesa.
    const attivo = input.getAttribute("aria-activedescendant");
    expect(attivo).toBe("command-option-action-new-chat");
    const opzione = document.getElementById(attivo!)!;
    expect(opzione.getAttribute("role")).toBe("option");
    expect(opzione.getAttribute("aria-selected")).toBe("true");

    // Tutte le opzioni stanno dentro il listbox.
    const listbox = document.getElementById("command-palette-list")!;
    expect(listbox.getAttribute("role")).toBe("listbox");
    expect(listbox.querySelectorAll('[role="option"]').length).toBe(
      document.querySelectorAll('[role="option"]').length,
    );
  });

  test("chiusa non produce niente nel DOM", () => {
    monta(
      <CommandPalette
        open={false}
        onClose={() => {}}
        sources={SORGENTI}
        onSelect={() => {}}
      />,
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[role="option"]')).toBeNull();
  });
});

describe("CommandPalette: filtro", () => {
  test("scrivendo, le voci si restringono e i gruppi vuoti spariscono", async () => {
    monta(palette(() => {}));
    await attendi(() => campo() !== null);

    const prima = voci();
    expect(prima).toContain("Nuova chat");
    expect(prima).toContain("Chat della libreria");
    expect(prima).toContain("Routine");

    scrivi(campo()!, "routine");
    await attendi(() => voci().length === 1);
    expect(voci()).toEqual(["Routine"]);
    // I gruppi rimasti sono solo quelli con un risultato.
    const gruppi = [...document.querySelectorAll('[role="group"]')].map((g) =>
      g.getAttribute("aria-label"),
    );
    expect(gruppi).toEqual(["Pagine"]);
  });

  test("senza risultati mostra il vuoto, e Invio non esegue niente", async () => {
    const scelti: CommandItem[] = [];
    monta(palette((item) => scelti.push(item)));
    await attendi(() => campo() !== null);

    scrivi(campo()!, "zzzznulla");
    await attendi(() => voci().length === 0);
    expect(document.body.textContent).toContain("Nessun risultato per «zzzznulla»");
    expect(campo()!.getAttribute("aria-activedescendant")).toBeNull();

    tasto(campo()!, "Enter");
    expect(scelti).toEqual([]);
  });
});

describe("CommandPalette: tastiera", () => {
  test("le frecce muovono la voce attiva e Invio la esegue", async () => {
    const scelti: CommandItem[] = [];
    monta(palette((item) => scelti.push(item)));
    await attendi(() => campo() !== null);

    const input = campo()!;
    tasto(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe(
      "command-option-action-settings",
    );

    tasto(input, "ArrowUp");
    expect(input.getAttribute("aria-activedescendant")).toBe(
      "command-option-action-new-chat",
    );
    // Dal primo, su ancora: si gira in tondo e si finisce sull'ultimo.
    tasto(input, "ArrowUp");
    expect(input.getAttribute("aria-activedescendant")).toBe(
      "command-option-page-routines",
    );

    tasto(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe(
      "command-option-action-new-chat",
    );
    tasto(input, "Enter");
    expect(scelti.map((item) => item.id)).toEqual(["action:new-chat"]);
    expect(scelti[0]?.action).toEqual({
      type: "shell",
      command: { type: "new-chat" },
    });
  });

  test("filtrare riporta la voce attiva sulla prima", async () => {
    monta(palette(() => {}));
    await attendi(() => campo() !== null);
    const input = campo()!;
    tasto(input, "ArrowDown");
    tasto(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe("command-option-app-books");

    scrivi(input, "routine");
    await attendi(() => voci().length === 1);
    expect(input.getAttribute("aria-activedescendant")).toBe("command-option-page-routines");
  });

  test("Esc chiude", async () => {
    let chiusure = 0;
    monta(palette(() => {}, () => {
      chiusure += 1;
    }));
    await attendi(() => campo() !== null);

    tasto(campo()!, "Escape");
    expect(chiusure).toBe(1);
  });

  test("il click su una voce la esegue", async () => {
    const scelti: CommandItem[] = [];
    monta(palette((item) => scelti.push(item)));
    await attendi(() => campo() !== null);

    const fitness = [...document.querySelectorAll('[role="option"]')].find((o) =>
      o.textContent?.includes("Fitness"),
    )!;
    act(() => {
      fitness.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(scelti.map((item) => item.id)).toEqual(["app:fitness"]);
    expect(scelti[0]?.action).toEqual({ type: "navigate", to: "/fitness" });
  });
});

describe("scorciatoia Ctrl/⌘+K", () => {
  test("solo Ctrl+K e ⌘K: niente k semplice, niente combinazioni con Alt o Shift", () => {
    const base = { key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    expect(isCommandHotkey({ ...base, ctrlKey: true })).toBe(true);
    expect(isCommandHotkey({ ...base, metaKey: true })).toBe(true);
    expect(isCommandHotkey({ ...base, key: "K", ctrlKey: true })).toBe(true);
    expect(isCommandHotkey(base)).toBe(false);
    expect(isCommandHotkey({ ...base, ctrlKey: true, altKey: true })).toBe(false);
    expect(isCommandHotkey({ ...base, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isCommandHotkey({ ...base, ctrlKey: true, key: "j" })).toBe(false);
  });

  test("l'ascoltatore apre e chiude: Ctrl+K, ⌘K; spento non fa niente", () => {
    function Sonda({ enabled }: { enabled: boolean }) {
      useCommandHotkey(enabled, () => {
        aperture.push(aperture.length);
      });
      return <span>sonda</span>;
    }
    const aperture: number[] = [];
    const host = monta(<Sonda enabled />);
    expect(host.textContent).toBe("sonda");

    const premi = (init: KeyboardEventInit) => {
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true, ...init }),
        );
      });
    };

    premi({ ctrlKey: true });
    premi({ metaKey: true });
    premi({});
    premi({ ctrlKey: true, altKey: true });
    expect(aperture.length).toBe(2);

    act(() => radice!.unmount());
    radice = null;
    monta(<Sonda enabled={false} />);
    premi({ ctrlKey: true });
    expect(aperture.length).toBe(2);
  });
});
