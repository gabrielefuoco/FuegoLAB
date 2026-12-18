import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MapPin } from "lucide-react";
import { InstancesEmptyState, InstancesLoadingState } from "../InstancesEmptyState";

/**
 * Un'app **senza istanza di default** (Viaggi, Studio) parte vuota (ticket 175): l'invito a
 * creare la prima è qui, e da qui si torna anche al Launcher — non c'è rail né colonna.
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

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

describe("stato vuoto delle istanze", () => {
  test("invita a creare la prima e chiama onCreate", () => {
    let create = 0;
    const host = monta(
      <InstancesEmptyState
        appName="Viaggi"
        appIcon={MapPin}
        onCreate={() => (create += 1)}
        onHome={() => {}}
      />,
    );
    // Il titolo è il **nome dell'app**: si sa in che app si è. Il messaggio «Qui non c'è
    // ancora niente» resta, come testo secondario.
    expect(host.querySelector("h1")?.textContent).toBe("Viaggi");
    expect(host.textContent).toContain("Qui non c'è ancora niente");
    const bottone = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Crea la prima"),
    )!;
    expect(bottone).not.toBeNull();
    clicca(bottone);
    expect(create).toBe(1);
  });

  test("c'è una via d'uscita al Launcher: senza rail e senza colonna sarebbe l'unica", () => {
    let home = 0;
    const host = monta(
      <InstancesEmptyState
        appName="Viaggi"
        onCreate={() => {}}
        onHome={() => (home += 1)}
      />,
    );
    const esci = host.querySelector('button[aria-label="Torna al Launcher"]')!;
    expect(esci).not.toBeNull();
    clicca(esci);
    expect(home).toBe(1);
  });

  test("l'attesa breve dice cosa sta succedendo", () => {
    const host = monta(<InstancesLoadingState />);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      "Carico le istanze...",
    );
  });
});
