import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { AppSidebar } from "../AppSidebar";

/**
 * La regola nata da un difetto vero: **da chiusa la colonna è un bottone**.
 *
 * La versione precedente teneva quattro icone nella striscia da 56 px (Launcher, nuova chat,
 * apri, impostazioni). Chi voleva riaprire la cronologia premeva «nuova chat» o l'ingranaggio —
 * due azioni che non stava chiedendo — e il difetto non si vedeva in nessun test, solo in uno
 * screenshot. Qui è un'asserzione: nella striscia chiusa c'è **un** bottone, e apre.
 */
let radice: Root | null = null;

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(<MemoryRouter>{nodo}</MemoryRouter>));
  return contenitore;
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

const base = {
  chats: [],
  activeChatId: null,
  streamingChatId: null,
  onSelectChat: () => {},
  onNewChat: () => {},
  onOpenSettings: () => {},
};

describe("AppSidebar chiusa", () => {
  test("è il marchio, più le due azioni che restano: nuova chat e impostazioni", () => {
    const host = monta(<AppSidebar {...base} collapsed onCollapse={() => {}} onExpand={() => {}} />);
    const bottoni = [...host.querySelectorAll("aside button")];
    expect(bottoni.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Apri le conversazioni",
      "Nuova conversazione",
      "Impostazioni",
    ]);
    // Il marchio ha accanto il suo nome in un popup (fratello, non figlio): un simbolo muto
    // costringe a indovinare.
    expect(
      bottoni[0]!.parentElement?.querySelector('[role="tooltip"]')?.textContent,
    ).toBe("Apri le conversazioni");
  });

  test("il marchio è l'icona dell'app, e passarci sopra la cambia in «apri»", () => {
    const host = monta(<AppSidebar {...base} collapsed onCollapse={() => {}} onExpand={() => {}} />);
    const marchio = host.querySelector("aside button")!;
    // L'icona vera dell'app, non una lettera disegnata qui.
    expect(marchio.querySelector("img")?.getAttribute("src")).toBe("/icons/icon-192.png");
    // La seconda icona esiste ed è nascosta: appare in hover, senza cambiare bottone né stato.
    const apri = marchio.querySelector("svg");
    expect(apri).not.toBeNull();
    expect(apri!.getAttribute("class")).toContain("group-hover/brand:opacity-100");
  });

  test("cliccare il marchio riapre, e non fa altro", () => {
    let aperte = 0;
    let nuove = 0;
    const host = monta(
      <AppSidebar
        {...base}
        onNewChat={() => (nuove += 1)}
        collapsed
        onCollapse={() => {}}
        onExpand={() => (aperte += 1)}
      />,
    );
    clicca(host.querySelector("aside button")!);
    expect(aperte).toBe(1);
    expect(nuove).toBe(0);
  });
});

describe("AppSidebar aperta", () => {
  test("la cronologia è una pillola di tre viste, e le archiviate non stanno in fondo", () => {
    const host = monta(<AppSidebar {...base} onCollapse={() => {}} onExpand={() => {}} />);
    const tab = [...host.querySelectorAll('[role="tab"]')].map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(tab).toEqual(["Recenti", "Archiviate", "Cerca"]);
    // Il vecchio comando in fondo alla lista non esiste più: era in una posizione che dipendeva
    // da quante chat avevi.
    expect(host.textContent).not.toContain("Archiviate0");
    expect(host.querySelectorAll('[role="tablist"]')).toHaveLength(1);
  });

  test("«Cerca» è una vista: il campo compare solo lì", () => {
    const host = monta(<AppSidebar {...base} onCollapse={() => {}} onExpand={() => {}} />);
    expect(host.querySelector('input[type="search"]')).toBeNull();
    const cerca = [...host.querySelectorAll('[role="tab"]')].find(
      (el) => (el.getAttribute("aria-label") ?? el.textContent) === "Cerca",
    )!;
    clicca(cerca);
    expect(host.querySelector('input[type="search"]')).not.toBeNull();
  });
});
