import { afterEach, describe, expect, test } from "bun:test";
import "./dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useRef } from "react";
import { useFocusTrap } from "../useFocusTrap";

/**
 * Il comportamento del focus trap, che il test di markup non può vedere.
 *
 * Tre promesse, le stesse scritte in DESIGN.md: il focus entra all'apertura, il `Tab` non esce,
 * alla chiusura torna dov'era. Se una di queste si rompe, una persona che naviga da tastiera
 * finisce dietro l'overlay — ed è esattamente il difetto che c'era nel drawer.
 */
let radice: Root | null = null;
let contenitore: HTMLElement | null = null;

function monta(nodo: React.ReactNode) {
  contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(nodo));
  return contenitore;
}

afterEach(() => {
  act(() => radice?.unmount());
  contenitore?.remove();
  radice = null;
  contenitore = null;
  document.body.innerHTML = "";
});

function Panello({ attivo, onEscape }: { attivo: boolean; onEscape?: () => void }) {
  const ref = useFocusTrap<HTMLDivElement>(attivo, onEscape);
  return (
    <div ref={ref} tabIndex={-1} data-testid="pannello">
      <button type="button">primo</button>
      <button type="button">secondo</button>
    </div>
  );
}

const tasto = (key: string, shiftKey = false) => {
  const evento = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  act(() => {
    window.dispatchEvent(evento);
  });
  return evento;
};

describe("useFocusTrap", () => {
  test("all'apertura il focus entra nel primo elemento del pannello", () => {
    const esterno = document.createElement("button");
    esterno.textContent = "fuori";
    document.body.appendChild(esterno);
    esterno.focus();
    expect(document.activeElement).toBe(esterno);

    const host = monta(<Panello attivo />);
    const pannello = host.querySelector('[data-testid="pannello"]')!;
    expect(pannello.contains(document.activeElement)).toBe(true);
    expect((document.activeElement as HTMLElement).textContent).toBe("primo");
  });

  test("il Tab dall'ultimo elemento torna al primo, senza uscire", () => {
    const host = monta(<Panello attivo />);
    const pannello = host.querySelector('[data-testid="pannello"]')!;
    const bottoni = [...pannello.querySelectorAll("button")];
    (bottoni[1] as HTMLElement).focus();

    tasto("Tab");
    expect(document.activeElement).toBe(bottoni[0] as HTMLElement);
  });

  test("Shift+Tab dal primo va all'ultimo", () => {
    const host = monta(<Panello attivo />);
    const pannello = host.querySelector('[data-testid="pannello"]')!;
    const bottoni = [...pannello.querySelectorAll("button")];
    (bottoni[0] as HTMLElement).focus();

    tasto("Tab", true);
    expect(document.activeElement).toBe(bottoni[1] as HTMLElement);
  });

  test("Escape chiama onEscape", () => {
    let chiamato = 0;
    monta(<Panello attivo onEscape={() => (chiamato += 1)} />);
    tasto("Escape");
    expect(chiamato).toBe(1);
  });

  test("alla chiusura il focus torna a chi aveva aperto", () => {
    const apri = document.createElement("button");
    apri.textContent = "apri";
    document.body.appendChild(apri);
    apri.focus();

    const host = monta(<Panello attivo />);
    expect((document.activeElement as HTMLElement).textContent).toBe("primo");
    const pannello = host.querySelector('[data-testid="pannello"]')!;
    expect(pannello).not.toBeNull();

    // chiusura: `attivo` diventa false. Il componente resta montato — è l'hook che si spegne —
    // quindi la promessa da verificare è il focus, non il markup.
    act(() => radice!.render(<Panello attivo={false} />));
    expect(document.activeElement).toBe(apri);
  });

  test("con `attivo` falso non muove il focus né ascolta la tastiera", () => {
    const apri = document.createElement("button");
    document.body.appendChild(apri);
    apri.focus();
    let chiamato = 0;

    monta(<Panello attivo={false} onEscape={() => (chiamato += 1)} />);
    expect(document.activeElement).toBe(apri);
    tasto("Escape");
    expect(chiamato).toBe(0);
  });
});
