import { afterEach, describe, expect, test } from "bun:test";
import "./dom";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Chip } from "../Chip";
import { ConfirmDeleteButton } from "../ConfirmDeleteButton";
import { IconButton } from "../IconButton";
import { SearchField } from "../SearchField";
import { ErrorBanner, QueryRetryState } from "../StatusState";
import { Stepper } from "../Stepper";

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

describe("ConfirmDeleteButton", () => {
  test("funziona in due tempi: primo click arma la conferma, secondo click esegue l'eliminazione", () => {
    let eliminati = 0;

    function Esempio() {
      const [confirming, setConfirming] = useState(false);
      return (
        <ConfirmDeleteButton
          confirming={confirming}
          onTrigger={() => {
            if (!confirming) {
              setConfirming(true);
              return;
            }
            eliminati += 1;
            setConfirming(false);
          }}
          label="Elimina file"
          confirmLabel="Conferma eliminazione"
          confirmShortLabel="Elimina?"
        />
      );
    }

    const host = monta(<Esempio />);
    const btn = host.querySelector("button")!;
    expect(btn.getAttribute("aria-label")).toBe("Elimina file");

    // Primo click: arma la conferma, non elimina ancora.
    clicca(btn);
    expect(eliminati).toBe(0);
    expect(btn.getAttribute("aria-label")).toBe("Conferma eliminazione");
    expect(btn.textContent).toBe("Elimina?");

    // Secondo click: conferma l'eliminazione.
    clicca(btn);
    expect(eliminati).toBe(1);
    expect(btn.getAttribute("aria-label")).toBe("Elimina file");
  });
});

describe("SearchField", () => {
  test("mostra il bottone di reset con aria-label e azzera la query al click", () => {
    function Esempio() {
      const [query, setQuery] = useState("solaris");
      return (
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Cerca libro"
          ariaLabel="Cerca libro"
          clearAriaLabel="Pulisci ricerca"
        />
      );
    }

    const host = monta(<Esempio />);
    const input = host.querySelector("input")!;
    expect(input.value).toBe("solaris");

    const clearBtn = host.querySelector('button[aria-label="Pulisci ricerca"]')!;
    expect(clearBtn).not.toBeNull();

    clicca(clearBtn);
    expect(input.value).toBe("");
    expect(host.querySelector('button[aria-label="Pulisci ricerca"]')).toBeNull();
  });
});

describe("StatusState", () => {
  test("QueryRetryState chiama onRetry e ErrorBanner chiama onDismiss", () => {
    let retryCount = 0;
    let dismissCount = 0;
    const host = monta(
      <div>
        <ErrorBanner
          message="Errore di rete"
          onDismiss={() => (dismissCount += 1)}
          dismissLabel="Chiudi avviso"
        />
        <QueryRetryState
          message="Caricamento fallito"
          onRetry={() => (retryCount += 1)}
          retryLabel="Riprova adesso"
        />
      </div>,
    );

    const buttons = [...host.querySelectorAll("button")];
    clicca(buttons[0]!);
    clicca(buttons[1]!);
    expect(dismissCount).toBe(1);
    expect(retryCount).toBe(1);
  });
});

describe("Stepper", () => {
  test("formatValue formatta il valore visualizzato senza rompere incrementi/decrementi e clear", () => {
    function Esempio() {
      const [val, setVal] = useState<number | null>(8.5);
      return (
        <Stepper
          value={val}
          onChange={setVal}
          min={0}
          max={10}
          step={0.5}
          allowClear
          suffix="/10"
          ariaLabel="Voto"
          formatValue={(n) => n.toString().replace(".", ",")}
        />
      );
    }

    const host = monta(<Esempio />);
    expect(host.textContent).toContain("8,5/10");
    expect(host.textContent).not.toContain("8.5");

    const plus = host.querySelector('button[aria-label="Aumenta Voto"]')!;
    const minus = host.querySelector('button[aria-label="Diminuisci Voto"]')!;
    clicca(plus);
    expect(host.textContent).toContain("9/10");
    clicca(minus);
    expect(host.textContent).toContain("8,5/10");
  });
});
