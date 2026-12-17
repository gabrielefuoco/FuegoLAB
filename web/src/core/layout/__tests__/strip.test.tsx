import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { AppSidebar } from "../AppSidebar";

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
  act(() =>
    radice!.render(<MemoryRouter>{nodo}</MemoryRouter>),
  );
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

function striscia(extra: Partial<Record<string, unknown>> = {}) {
  const chiamate: string[] = [];
  const host = monta(
    <AppSidebar
      strip
      chats={[]}
      activeChatId={null}
      streamingChatId={null}
      onSelectChat={() => {}}
      title="Fitness"
      agents={agenti}
      activeAgentId="coach"
      onSelectAgent={(id: string) => chiamate.push(`agente:${id}`)}
      onHome={() => chiamate.push("launcher")}
      onOpenSettings={() => chiamate.push("impostazioni")}
      onToggleHistory={() => chiamate.push("cronologia")}
      onNewChat={() => chiamate.push("nuova")}
      historyOpen
      {...extra}
    />,
  );
  return { host, chiamate };
}

describe("striscia (rail agenti)", () => {
  test("da chiusa il primo bottone è il marchio, e apre la cronologia", () => {
    const { host, chiamate } = striscia({ historyOpen: false });
    const bottoni = [...host.querySelectorAll("nav button")];
    expect(bottoni[0]!.getAttribute("aria-label")).toBe("Apri le conversazioni");
    expect(bottoni[0]!.querySelector("img")?.getAttribute("src")).toBe("/icons/icon-192.png");
    clicca(bottoni[0]!);
    expect(chiamate).toEqual(["cronologia"]);
  });

  test("da aperta il marchio è un'insegna (nessun bottone) e non c'è un «+» doppio", () => {
    const { host } = striscia({ historyOpen: true });
    // Il marchio c'è ma non è un bottone: chiudere è il `PanelLeftClose` della testata, che ora
    // c'è sia con un agente solo sia col rail.
    expect(host.querySelector("nav img")).not.toBeNull();
    expect(host.querySelector('nav button[aria-label="Apri le conversazioni"]')).toBeNull();
    expect(host.querySelector('nav button[aria-label="Richiudi la barra"]')).toBeNull();
    // «Nuova chat» sta solo dalla parte della lista (la colonna), non anche qui.
    expect(host.querySelector('nav button[aria-label="Nuova chat"]')).toBeNull();
  });

  test("da chiusa c'è «Nuova chat» (la colonna non c'è, sarebbe l'unico modo)", () => {
    const { host, chiamate } = striscia({ historyOpen: false });
    const nuovo = host.querySelector('nav button[aria-label="Nuova chat"]')!;
    expect(nuovo).not.toBeNull();
    clicca(nuovo);
    expect(chiamate).toEqual(["nuova"]);
  });

  test("in fondo: casa sopra, impostazioni sotto", () => {
    const { host } = striscia({ historyOpen: true });
    const etichette = [...host.querySelectorAll("nav button")].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(etichette.slice(-2)).toEqual(["Torna al Launcher", "Impostazioni"]);
  });

  test("ogni agente ha il suo popup con nome e ruolo, e l'attivo è premuto", () => {
    const { host, chiamate } = striscia({ historyOpen: true });
    const agentiBottoni = [...host.querySelectorAll("nav button")].filter((b) =>
      (b.getAttribute("aria-label") ?? "").startsWith("Parla con"),
    );
    expect(agentiBottoni).toHaveLength(2);
    expect(agentiBottoni[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(agentiBottoni[1]!.getAttribute("aria-pressed")).toBe("false");
    act(() => {
      (agentiBottoni[1] as HTMLElement).focus();
    });
    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe(
      "Nutrizionista · Dieta",
    );
    act(() => {
      (agentiBottoni[1] as HTMLElement).blur();
    });
    clicca(agentiBottoni[1]!);
    expect(chiamate).toEqual(["agente:dietitian"]);
  });
});

/**
 * Il livello istanza nel rail (ticket 175): le istanze stanno **sopra** gli agenti, nella
 * stessa striscia da 56 px, e il «+» in fondo all'elenco apre la creazione.
 */
describe("striscia (istanze)", () => {
  const istanze = [
    { id: "i-1", name: "Palestra", agents: [] },
    { id: "i-2", name: "Casa", agents: [] },
  ];

  function strisciaConIstanze(extra: Partial<Record<string, unknown>> = {}) {
    const chiamate: string[] = [];
    const host = monta(
      <AppSidebar
        strip
        chats={[]}
        activeChatId={null}
        streamingChatId={null}
        onSelectChat={() => {}}
        title="Fitness"
        agents={agenti}
        activeAgentId="coach"
        onSelectAgent={(id: string) => chiamate.push(`agente:${id}`)}
        instances={istanze}
        activeInstanceId="i-1"
        onSelectInstance={(id: string) => chiamate.push(`istanza:${id}`)}
        onNewInstance={() => chiamate.push("nuova-istanza")}
        onHome={() => chiamate.push("launcher")}
        onOpenSettings={() => chiamate.push("impostazioni")}
        onToggleHistory={() => chiamate.push("cronologia")}
        onNewChat={() => chiamate.push("nuova")}
        historyOpen
        {...extra}
      />,
    );
    return { host, chiamate };
  }

  test("elenca le istanze con l'attiva premuta, e le mette sopra gli agenti", () => {
    const { host } = strisciaConIstanze();
    const gruppo = host.querySelector('[role="group"][aria-label="Istanze dell\'app"]')!;
    expect(gruppo).not.toBeNull();
    const bottoni = [...gruppo.querySelectorAll("button")];
    expect(bottoni.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Apri Palestra",
      "Apri Casa",
      "Nuova istanza",
    ]);
    expect(bottoni[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(bottoni[1]!.getAttribute("aria-pressed")).toBe("false");
    // L'iniziale del nome finché non c'è una copertina: una «C» si legge, un'icona inventata no.
    expect(bottoni[0]!.textContent).toBe("P");
    // L'ordine nel DOM: prima le istanze, poi gli agenti.
    const tutte = [...host.querySelectorAll("nav button")].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(tutte.indexOf("Apri Palestra") < tutte.indexOf("Parla con Coach")).toBe(true);
  });

  test("si sceglie l'istanza e si apre la creazione dal «+»", () => {
    const { host, chiamate } = strisciaConIstanze();
    clicca(host.querySelector('button[aria-label="Apri Casa"]')!);
    clicca(host.querySelector('button[aria-label="Nuova istanza"]')!);
    expect(chiamate).toEqual(["istanza:i-2", "nuova-istanza"]);
  });

  test("senza istanze il rail resta quello di oggi: nessun gruppo, nessun «+»", () => {
    const { host } = strisciaConIstanze({ instances: [], onNewInstance: undefined, historyOpen: false });
    expect(host.querySelector('[role="group"][aria-label="Istanze dell\'app"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Nuova istanza"]')).toBeNull();
    expect([...host.querySelectorAll("nav button")].map((b) => b.getAttribute("aria-label"))).toEqual([
      "Apri le conversazioni",
      "Nuova chat",
      "Parla con Coach",
      "Parla con Nutrizionista",
      "Torna al Launcher",
      "Impostazioni",
    ]);
  });

  test("un'app senza agenti da mostrare (Viaggi con 1 agente) tiene solo le istanze e il «+»", () => {
    const { host } = strisciaConIstanze({ agents: [], onSelectAgent: undefined, historyOpen: false });
    const etichette = [...host.querySelectorAll("nav button")].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(etichette).toEqual([
      "Apri le conversazioni",
      "Nuova chat",
      "Apri Palestra",
      "Apri Casa",
      "Nuova istanza",
      "Torna al Launcher",
      "Impostazioni",
    ]);
  });
});
