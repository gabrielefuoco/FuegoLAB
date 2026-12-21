import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import "./dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useAutosave, type UseAutosaveResult } from "../useAutosave";

/**
 * `useAutosave` (D15 / T09): debounce, primo valore ignorato, `saving` immediato,
 * errore + `retry`, `reset`, niente salvataggi dopo lo smontaggio. Timer finti e
 * happy-dom: il tempo lo muove il test, non `Bun.sleep`.
 */

interface Props<T> {
  value: T;
  onSave: (value: T) => void | Promise<void>;
  delay?: number;
  enabled?: boolean;
}

let radice: Root | null = null;

function monta<T>(props: Props<T>) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  let latest!: UseAutosaveResult;
  let current = props;

  function Harness() {
    latest = useAutosave({
      value: current.value,
      onSave: current.onSave,
      ...(current.delay !== undefined ? { delay: current.delay } : {}),
      ...(current.enabled !== undefined ? { enabled: current.enabled } : {}),
    });
    // Stato in un data attribute: si legge dal DOM senza closure stantie.
    return <span data-state={latest.state} />;
  }

  act(() => radice!.render(<Harness />));
  return {
    get result() {
      return latest;
    },
    state: () => contenitore.querySelector("span")!.getAttribute("data-state"),
    update(next: Props<T>) {
      current = next;
      act(() => radice!.render(<Harness />));
    },
  };
}

const avanza = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  jest.useRealTimers();
});

describe("useAutosave", () => {
  test("il primo valore non salva; il debounce aspetta l'ultimo cambio", async () => {
    const calls: string[] = [];
    const h = monta<string>({ value: "a", onSave: (v) => void calls.push(v) });

    await avanza(1_000);
    expect(calls).toEqual([]);
    expect(h.state()).toBe("idle");

    // Cambio a "b", poi a "c" entro il debounce: parte una sola chiamata con "c".
    h.update({ value: "b", onSave: (v) => void calls.push(v) });
    await avanza(200);
    h.update({ value: "c", onSave: (v) => void calls.push(v) });
    await avanza(399);
    expect(calls).toEqual([]);
    expect(h.state()).toBe("idle");

    await avanza(1);
    expect(calls).toEqual(["c"]);
    expect(h.state()).toBe("saved");

    // Dopo il salvataggio, niente altre chiamate.
    await avanza(2_000);
    expect(calls).toEqual(["c"]);
  });

  test("saving immediato alla partenza, poi saved", async () => {
    let resolveSave!: () => void;
    const avviato = new Promise<void>((resolve) => {
      resolveSave = resolve;
    });
    const h = monta<string>({ value: "a", onSave: () => avviato });

    h.update({ value: "b", onSave: () => avviato });
    await avanza(400);
    expect(h.state()).toBe("saving");

    await act(async () => {
      resolveSave();
      await avviato;
      await Promise.resolve();
    });
    expect(h.state()).toBe("saved");
  });

  test("errore → error, retry() riparte subito col valore corrente", async () => {
    let fail = true;
    const calls: string[] = [];
    const onSave = (v: string) => {
      calls.push(v);
      return fail ? Promise.reject(new Error("rete giù")) : Promise.resolve();
    };
    const h = monta<string>({ value: "a", onSave });

    h.update({ value: "b", onSave });
    await avanza(400);
    expect(calls).toEqual(["b"]);
    expect(h.state()).toBe("error");

    fail = false;
    await act(async () => {
      h.result.retry();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls).toEqual(["b", "b"]);
    expect(h.state()).toBe("saved");
  });

  test("reset() cancella il timer e prende il valore corrente come baseline", async () => {
    const calls: string[] = [];
    const onSave = (v: string) => void calls.push(v);
    const h = monta<string>({ value: "a", onSave });

    h.update({ value: "b", onSave });
    await avanza(300);
    await act(async () => {
      h.result.reset();
    });
    expect(h.state()).toBe("idle");

    await avanza(1_000);
    expect(calls).toEqual([]);

    // Dopo il reset, un cambio nuovo salva normalmente.
    h.update({ value: "c", onSave });
    await avanza(400);
    expect(calls).toEqual(["c"]);
    expect(h.state()).toBe("saved");
  });

  test("enabled=false non salva; quando torna true parte il debounce", async () => {
    const calls: string[] = [];
    const h = monta<string>({ value: "a", onSave: (v) => void calls.push(v), enabled: false });

    h.update({ value: "b", onSave: (v) => void calls.push(v), enabled: false });
    await avanza(1_000);
    expect(calls).toEqual([]);

    h.update({ value: "b", onSave: (v) => void calls.push(v), enabled: true });
    await avanza(399);
    expect(calls).toEqual([]);
    await avanza(1);
    expect(calls).toEqual(["b"]);
    expect(h.state()).toBe("saved");
  });

  test("smontaggio: il timer si cancella e non si salva più", async () => {
    const calls: string[] = [];
    const onSave = (v: string) => void calls.push(v);
    const h = monta<string>({ value: "a", onSave });

    h.update({ value: "b", onSave });
    await avanza(300);
    act(() => radice!.unmount());
    radice = null;

    await avanza(1_000);
    expect(calls).toEqual([]);
  });

  test("smontaggio con salvataggio in volo: nessun aggiornamento dopo la risposta", async () => {
    let resolveSave!: () => void;
    const pending = new Promise<void>((resolve) => {
      resolveSave = resolve;
    });
    const h = monta<string>({ value: "a", onSave: () => pending });

    h.update({ value: "b", onSave: () => pending });
    await avanza(400);
    expect(h.state()).toBe("saving");

    act(() => radice!.unmount());
    radice = null;
    // La risposta arriva dopo lo smontaggio: non deve lanciare né toccare niente.
    await act(async () => {
      resolveSave();
      await pending;
      await Promise.resolve();
    });
  });

  test("delay personalizzato", async () => {
    const calls: string[] = [];
    const h = monta<string>({ value: "a", onSave: (v) => void calls.push(v), delay: 1_000 });

    h.update({ value: "b", onSave: (v) => void calls.push(v), delay: 1_000 });
    await avanza(999);
    expect(calls).toEqual([]);
    await avanza(1);
    expect(calls).toEqual(["b"]);
  });
});
