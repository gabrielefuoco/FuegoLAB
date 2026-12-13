import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "../../ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient } from "@tanstack/react-query";
import { booksKeys } from "../keys";
import {
  bindQueryCacheToDataVersion,
  bumpDataVersion,
  getDataVersion,
  resetDataVersionForTests,
  useDataVersion,
} from "../useDataVersion";

/**
 * `useDataVersion` è il pezzo che salva i widget: uno spec OpenUI chiama `Query()` e
 * risolve **al mount**, quindi con il pannello sempre montato non si rilegge tornando
 * sulla superficie. Se il contatore non si muove dopo un'invalidazione, il widget resta
 * fermo al dato di prima — e non c'è nessun errore a dirlo.
 */
let radice: Root | null = null;

function montaContatore(onRender: (versione: number) => void) {
  function Sonda() {
    const versione = useDataVersion();
    onRender(versione);
    return <span data-versione={versione}>{versione}</span>;
  }
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(<Sonda />);
  });
  return contenitore;
}

beforeEach(() => {
  resetDataVersionForTests();
});

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

describe("useDataVersion", () => {
  test("parte da zero e avanza a ogni bump", () => {
    expect(getDataVersion()).toBe(0);
    bumpDataVersion();
    expect(getDataVersion()).toBe(1);
    bumpDataVersion();
    expect(getDataVersion()).toBe(2);
  });

  test("il componente montato si ridisegna quando cambia", () => {
    const contenitore = montaContatore(() => {});
    expect(contenitore.textContent).toBe("0");

    act(() => {
      bumpDataVersion();
    });

    expect(contenitore.textContent).toBe("1");
    expect(
      contenitore.querySelector("span")?.getAttribute("data-versione"),
    ).toBe("1");
  });

  test("un'invalidazione della cache muove il contatore (aggancio al QueryClient)", async () => {
    const queryClient = new QueryClient();
    const stacca = bindQueryCacheToDataVersion(queryClient);
    const contenitore = montaContatore(() => {});
    const prima = getDataVersion();

    queryClient.setQueryData(booksKeys.library("u-1"), []);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: booksKeys.library("u-1") });
    });

    expect(getDataVersion() > prima).toBe(true);
    expect(contenitore.textContent).toBe(String(getDataVersion()));
    stacca();
  });
});
