import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { MacroTargetsDto } from "@fuegolab/shared/fitness";
import { MacroInputsGrid } from "../components/MacroInputsGrid";

const { createRoot } = await import("react-dom/client");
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

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const proto = Object.getPrototypeOf(input) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("MacroInputsGrid", () => {
  test("mostra etichetta opzionale e i 4 valori macro nell'ordine kcal/P/C/G", () => {
    const initial: MacroTargetsDto = {
      kcal: 2400,
      proteinG: 180,
      carbsG: 260,
      fatG: 70,
    };
    const host = monta(
      <MacroInputsGrid
        label="Giorno allenamento"
        values={initial}
        onChange={() => {}}
      />,
    );

    expect(host.textContent).toContain("Giorno allenamento");
    const inputs = [...host.querySelectorAll("input")];
    expect(inputs).toHaveLength(4);
    expect(inputs.map((i) => i.value)).toEqual(["2400", "180", "260", "70"]);
  });

  test("propaga onChange con i valori aggiornati e rispettando i limiti", () => {
    const initial: MacroTargetsDto = {
      kcal: 2000,
      proteinG: 150,
      carbsG: 200,
      fatG: 65,
    };
    const updates: MacroTargetsDto[] = [];
    const host = monta(
      <MacroInputsGrid
        values={initial}
        bounds={{
          kcal: { min: 800, max: 5000, step: 10 },
          proteinG: { min: 20, max: 400 },
        }}
        onChange={(next) => updates.push(next)}
      />,
    );

    const inputs = [...host.querySelectorAll("input")];
    act(() => {
      setNativeInputValue(inputs[0]!, "2500");
    });
    expect(updates[0]).toEqual({ ...initial, kcal: 2500 });

    act(() => {
      setNativeInputValue(inputs[1]!, "999");
    });
    expect(updates[1]).toEqual({ ...initial, proteinG: 400 });

    act(() => {
      setNativeInputValue(inputs[0]!, "100");
    });
    expect(updates[2]).toEqual({ ...initial, kcal: 800 });
  });

  test("propaga disabled su tutti i 4 campi", () => {
    const host = monta(
      <MacroInputsGrid
        disabled
        values={{ kcal: 1800, proteinG: 140, carbsG: 180, fatG: 55 }}
        onChange={() => {}}
      />,
    );
    const inputs = [...host.querySelectorAll("input")];
    expect(inputs.every((i) => i.disabled)).toBe(true);
  });
});
