import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AgentRail } from "../AgentRail";

/**
 * Il rail multi-agente, dopo i difetti visti a schermo.
 *
 * **Il marchio è il tasto indietro**, come nella colonna a un agente solo: prima, con più agenti,
 * il ritorno al Launcher diventava una «casa» in fondo — due gesti per la stessa cosa, in due
 * posti, e chi imparava il gesto su un'app lo sbagliava sull'altra.
 *
 * **Chiudere la cronologia è un comando suo**, non il marchio: chi voleva solo chiudere la colonna
 * premeva il marchio e usciva dall'app.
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

const agenti = [
  { id: "coach", name: "Coach", badgeLabel: "Allenamenti" },
  { id: "dietitian", name: "Nutrizionista", badgeLabel: "Dieta" },
];

function rail(extra: Partial<Parameters<typeof AgentRail>[0]> = {}) {
  const chiamate: string[] = [];
  const host = monta(
    <AgentRail
      agents={agenti}
      activeAgentId="coach"
      onSelect={(id) => chiamate.push(`agente:${id}`)}
      onLauncher={() => chiamate.push("launcher")}
      onSettings={() => chiamate.push("impostazioni")}
      onToggleHistory={() => chiamate.push("cronologia")}
      onNewChat={() => chiamate.push("nuova")}
      historyOpen
      {...extra}
    />,
  );
  return { host, chiamate };
}

describe("AgentRail", () => {
  test("da chiusa il primo bottone è il marchio, e apre la cronologia", () => {
    const { host, chiamate } = rail({ historyOpen: false });
    const bottoni = [...host.querySelectorAll("nav button")];
    expect(bottoni[0]!.getAttribute("aria-label")).toBe("Apri le conversazioni");
    expect(bottoni[0]!.querySelector("img")?.getAttribute("src")).toBe("/icons/icon-192.png");
    clicca(bottoni[0]!);
    expect(chiamate).toEqual(["cronologia"]);
  });

  test("da aperta il primo bottone è «Richiudi», e non c'è un «+» doppio", () => {
    const { host, chiamate } = rail({ historyOpen: true });
    const bottoni = [...host.querySelectorAll("nav button")];
    // Un solo bottone per il collasso: da aperto è l'icona che chiude (il marchio compare solo
    // da chiusa, dove diventa l'icona «apri»).
    expect(bottoni[0]!.getAttribute("aria-label")).toBe("Richiudi la barra");
    clicca(bottoni[0]!);
    expect(chiamate).toEqual(["cronologia"]);
    // «Nuova chat» sta solo dalla parte della lista (la colonna), non anche qui.
    expect(host.querySelector('nav button[aria-label="Nuova chat"]')).toBeNull();
  });

  test("da chiusa c'è «Nuova chat» (la colonna non c'è, sarebbe l'unico modo)", () => {
    const { host, chiamate } = rail({ historyOpen: false });
    const nuovo = host.querySelector('nav button[aria-label="Nuova chat"]')!;
    expect(nuovo).not.toBeNull();
    clicca(nuovo);
    expect(chiamate).toEqual(["nuova"]);
  });

  test("in fondo: casa sopra, impostazioni sotto", () => {
    const { host } = rail({ historyOpen: true });
    const etichette = [...host.querySelectorAll("nav button")].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(etichette.slice(-2)).toEqual(["Torna al Launcher", "Impostazioni"]);
  });

  test("ogni agente ha il suo popup con nome e ruolo, e l'attivo è premuto", () => {
    const { host, chiamate } = rail({ historyOpen: true });
    const agentiBottoni = [...host.querySelectorAll("nav button")].filter((b) =>
      (b.getAttribute("aria-label") ?? "").startsWith("Parla con"),
    );
    expect(agentiBottoni).toHaveLength(2);
    expect(agentiBottoni[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(agentiBottoni[1]!.getAttribute("aria-pressed")).toBe("false");
    expect(
      agentiBottoni[1]!.parentElement?.querySelector('[role="tooltip"]')?.textContent,
    ).toBe("Nutrizionista · Dieta");
    clicca(agentiBottoni[1]!);
    expect(chiamate).toEqual(["agente:dietitian"]);
  });
});
