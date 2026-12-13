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
  test("è una barra di icone, ognuna con il suo nome in un popup", () => {
    const host = monta(<AppSidebar {...base} collapsed onCollapse={() => {}} onExpand={() => {}} />);
    const bottoni = [...host.querySelectorAll("aside button")];
    expect(bottoni.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Torna al Launcher",
      "Apri le conversazioni",
      "Nuova conversazione",
      "Impostazioni",
    ]);
    // Ogni icona ha il popup accanto: un simbolo muto costringe a indovinare.
    // Il popup è un fratello del bottone (lo avvolge): si legge dal genitore.
    const popup = bottoni.map(
      (b) => b.parentElement?.querySelector('[role="tooltip"]')?.textContent ?? null,
    );
    expect(popup).toEqual([
      "Torna al Launcher",
      "Apri le conversazioni",
      "Nuova chat",
      "Impostazioni",
    ]);
  });

  test("il marchio è il tasto indietro, e aprire la cronologia non fa altro", () => {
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
    const apri = [...host.querySelectorAll("aside button")].find(
      (b) => b.getAttribute("aria-label") === "Apri le conversazioni",
    )!;
    clicca(apri);
    expect(aperte).toBe(1);
    expect(nuove).toBe(0);
    // Il primo bottone è il marchio, non una freccia anonima.
    const marchio = host.querySelector("aside button")!;
    expect(marchio.getAttribute("aria-label")).toBe("Torna al Launcher");
    expect(marchio.textContent).toContain("F");
    expect(marchio.parentElement?.querySelector('[role="tooltip"]')?.textContent).toBe(
      "Torna al Launcher",
    );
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
