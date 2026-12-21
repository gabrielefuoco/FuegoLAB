import { afterEach, describe, expect, test } from "bun:test";
import "./dom";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import type { CollectionViewMode } from "../CollectionView";
import type { FilterGroup, FilterValues } from "../FilterSheet";

const { createRoot } = await import("react-dom/client");
const { CollectionView } = await import("../CollectionView");
const { countActiveFilters } = await import("../FilterSheet");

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

const digita = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
};

const premi = (el: Element, key: string) => {
  act(() => {
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
};

const GRUPPI: FilterGroup[] = [
  {
    id: "genere",
    label: "Genere",
    kind: "chips",
    multiple: true,
    options: [
      { value: "fantascienza", label: "Fantascienza", count: 8 },
      { value: "saggistica", label: "Saggistica", count: 5 },
    ],
  },
  {
    id: "voto",
    label: "Voto minimo",
    kind: "rating",
    options: [
      { value: 7, label: "7+" },
      { value: 9, label: "9+" },
    ],
  },
];

describe("CollectionView", () => {
  test("cambio tab, ricerca, apertura Filtri, applica/reset, cambio vista e stato vuoto", () => {
    let appliedValues: FilterValues | null = null;
    let resetCalls = 0;

    function Esempio() {
      const [tab, setTab] = useState("letti");
      const [query, setQuery] = useState("");
      const [filters, setFilters] = useState<FilterValues>({});
      const [mode, setMode] = useState<CollectionViewMode>("grid");

      const items =
        tab === "letti"
          ? query === "nessuno"
            ? []
            : ["Solaris", "Dune"]
          : ["Funes"];

      return (
        <CollectionView
          tabs={[
            { id: "letti", label: "Letti", count: 17 },
            { id: "da-leggere", label: "Da leggere", count: 21 },
          ]}
          activeTab={tab}
          onTabChange={setTab}
          search={{
            value: query,
            onChange: setQuery,
            placeholder: "Cerca...",
          }}
          filters={{
            activeCount: countActiveFilters(filters),
            groups: GRUPPI,
            values: filters,
            onApply: (next) => {
              appliedValues = next;
              setFilters(next);
            },
            onReset: () => {
              resetCalls += 1;
              setFilters({});
            },
          }}
          viewMode={{
            value: mode,
            onChange: setMode,
            inline: true,
          }}
          isEmpty={items.length === 0}
          empty={<div data-empty="true">Nessun risultato</div>}
        >
          <div data-mode={mode}>{items.join(", ")}</div>
        </CollectionView>
      );
    }

    const host = monta(<Esempio />);

    // Coerenza tablist / tab / tabpanel
    const tabs = [...host.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    const panel = host.querySelector('[role="tabpanel"]')!;
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs[0]!.id);
    expect(tabs[0]!.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.textContent).toContain("Solaris, Dune");

    // Cambio tab via tastiera
    premi(tabs[0]!, "ArrowRight");
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(panel.textContent).toContain("Funes");

    // Torna al tab Letti
    clicca(tabs[0]!);
    expect(panel.textContent).toContain("Solaris, Dune");

    // Cambio vista inline
    expect(host.querySelector('[data-mode="grid"]')).not.toBeNull();
    const toggleBtn = host.querySelector(
      'button[aria-label="Passa alla vista a lista"]',
    )!;
    clicca(toggleBtn);
    expect(host.querySelector('[data-mode="list"]')).not.toBeNull();

    // Ricerca con stato vuoto
    const searchInput = host.querySelector('input[type="search"]') as HTMLInputElement;
    digita(searchInput, "nessuno");
    expect(host.querySelector('[data-empty="true"]')).not.toBeNull();

    // Apertura FilterSheet (Portal su document.body)
    const filterBtn = host.querySelector('button[aria-label="Filtri"]')!;
    clicca(filterBtn);
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();

    // Seleziona un genere e un voto -> ancora bozza (onApply non chiamato)
    const sciFi = [...dialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Fantascienza"),
    )!;
    const rating9 = [...dialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("9+"),
    )!;
    clicca(sciFi);
    clicca(rating9);
    expect(appliedValues).toBeNull();
    expect(sciFi.getAttribute("aria-pressed")).toBe("true");
    expect(rating9.getAttribute("aria-pressed")).toBe("true");

    // Applica
    const applyBtn = [...dialog.querySelectorAll("button")].find(
      (b) => b.textContent === "Applica",
    )!;
    clicca(applyBtn);
    expect(appliedValues).toEqual({
      genere: ["fantascienza"],
      voto: 9,
    });

    // Il bottone Filtri ora annuncia i 2 filtri attivi
    const activeFilterBtn = host.querySelector(
      'button[aria-label="Filtri (2 attivi)"]',
    )!;
    expect(activeFilterBtn).not.toBeNull();
    expect(activeFilterBtn.getAttribute("data-has-active")).toBe("true");

    // Riapre e fa reset
    clicca(activeFilterBtn);
    const dialog2 = document.body.querySelector('[role="dialog"]')!;
    const resetBtn = [...dialog2.querySelectorAll("button")].find(
      (b) => b.textContent === "Azzera",
    )!;
    clicca(resetBtn);
    expect(resetCalls).toBe(1);
    expect(host.querySelector('button[aria-label="Filtri"]')).not.toBeNull();
  });
});

describe("countActiveFilters", () => {
  test("conta array, valori singoli e ignora null/undefined/vuoti", () => {
    expect(
      countActiveFilters({
        a: ["x", "y"],
        b: 7,
        c: null,
        d: undefined,
        e: "",
        f: [],
      }),
    ).toBe(3);
  });
});
