import { afterEach, describe, expect, test } from "bun:test";
import "./dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Chip } from "../Chip";
import { IconButton } from "../IconButton";

/**
 * Il comportamento dei primitivi: quando sono bottoni, fanno quello che un bottone fa.
 *
 * Il test di markup dice *che forma* hanno; questo dice che rispondono. La distinzione non è
 * formale: `Chip` senza `onClick` **deve** essere uno `<span>` (un badge cliccabile che non fa
 * niente è un invito a sbatterci contro), e con `onClick` deve chiamare la funzione.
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

describe("Chip", () => {
  test("con onClick chiama la funzione", () => {
    let chiamate = 0;
    const host = monta(<Chip onClick={() => (chiamate += 1)}>Tutti</Chip>);
    clicca(host.querySelector("button")!);
    expect(chiamate).toBe(1);
  });

  test("senza onClick non è cliccabile: nessun bottone nel documento", () => {
    const host = monta(<Chip>generale</Chip>);
    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("span")).not.toBeNull();
  });
});

describe("IconButton", () => {
  test("da disabilitato non chiama la funzione", () => {
    let chiamate = 0;
    const host = monta(
      <IconButton aria-label="Chiudi" disabled onClick={() => (chiamate += 1)}>
        ×
      </IconButton>,
    );
    const bottone = host.querySelector("button")!;
    expect(bottone.disabled).toBe(true);
    clicca(bottone);
    expect(chiamate).toBe(0);
  });

  test("il contenuto è raggiungibile: l'etichetta resta l'unico nome", () => {
    const host = monta(
      <IconButton aria-label="Chiudi">×</IconButton>,
    );
    const bottone = host.querySelector("button")!;
    expect(bottone.getAttribute("aria-label")).toBe("Chiudi");
  });
});
