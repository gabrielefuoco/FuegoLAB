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
  test("il marchio è il primo bottone, e torna al Launcher", () => {
    const { host, chiamate } = rail();
    const bottoni = [...host.querySelectorAll("nav button")];
    expect(bottoni[0]!.getAttribute("aria-label")).toBe("Torna al Launcher");
    expect(bottoni[0]!.querySelector("img")?.getAttribute("src")).toBe("/icons/icon-192.png");
    clicca(bottoni[0]!);
    expect(chiamate).toEqual(["launcher"]);
  });

  test("chiudere la cronologia è un bottone esplicito, e cambia nome con lo stato", () => {
    const aperto = rail({ historyOpen: true });
    const chiudi = [...aperto.host.querySelectorAll("nav button")].find(
      (b) => b.getAttribute("aria-label") === "Richiudi la barra",
    )!;
    expect(chiudi).toBeDefined();
    clicca(chiudi);
    expect(aperto.chiamate).toEqual(["cronologia"]);

    const chiuso = rail({ historyOpen: false });
    const apri = [...chiuso.host.querySelectorAll("nav button")].find(
      (b) => b.getAttribute("aria-label") === "Apri le conversazioni",
    )!;
    expect(apri).toBeDefined();
    clicca(apri);
    expect(chiuso.chiamate).toEqual(["cronologia"]);
  });

  test("ogni agente ha il suo popup con nome e ruolo, e l'attivo è premuto", () => {
    const { host, chiamate } = rail();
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
