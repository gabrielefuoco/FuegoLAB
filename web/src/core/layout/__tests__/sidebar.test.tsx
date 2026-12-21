import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { AppSidebar } from "../AppSidebar";

/**
 * Le regole nate da difetti veri, ognuna con la sua asserzione.
 *
 * 1. **Da chiusa la colonna non è un menu muto**: il marchio (che è il tasto indietro) più i
 *    comandi che hanno senso senza lista, ognuno col nome in un popup.
 * 2. **Il marchio non è il collasso**: prima lo stesso bottone apriva/chiudeva la colonna, e chi
 *    voleva solo chiuderla usciva dall'app.
 * 3. **La testata è l'identità dell'app** (nome e descrizione): la top bar non c'è più, e senza
 *    questo la colonna non direbbe dove sei.
 */
let radice: Root | null = null;

function monta(nodo: React.ReactNode) {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() => radice!.render(<MemoryRouter>{nodo}</MemoryRouter>));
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

const base = {
  title: "Libri",
  subtitle: "Cronologia letture",
  chats: [],
  activeChatId: null,
  streamingChatId: null,
  onSelectChat: () => {},
  onNewChat: () => {},
  onOpenSettings: () => {},
};

describe("AppSidebar chiusa", () => {
  test("è la striscia: marchio (apre), nuova chat, casa, impostazioni — ognuno col suo popup", () => {
    const host = monta(<AppSidebar {...base} collapsed onCollapse={() => {}} onExpand={() => {}} />);
    const bottoni = [...host.querySelectorAll("aside button")];
    expect(bottoni.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Apri le conversazioni",
      "Nuova chat",
      "Torna al Launcher",
      "Impostazioni",
    ]);
    // Ogni icona apre il suo popup Radix (in Portal) sul focus: nessun simbolo muto.
    const popup = bottoni.map((b) => {
      act(() => {
        (b as HTMLElement).focus();
      });
      const testo = document.body.querySelector('[role="tooltip"]')?.textContent ?? null;
      act(() => {
        (b as HTMLElement).blur();
      });
      return testo;
    });
    expect(popup).toEqual([
      "Apri le conversazioni",
      "Nuova chat",
      "Torna al Launcher",
      "Impostazioni",
    ]);
  });

  test("il marchio è l'icona dell'app e apre la colonna; ci passi sopra e diventa «apri»", () => {
    const host = monta(<AppSidebar {...base} collapsed onCollapse={() => {}} onExpand={() => {}} />);
    const marchio = host.querySelector("aside button")!;
    expect(marchio.querySelector("img")?.getAttribute("src")).toBe("/icons/icon-192.png");
    expect(marchio.getAttribute("aria-label")).toBe("Apri le conversazioni");
    // L'icona «apri» c'è ed è nascosta: appare in hover, senza cambiare bottone né stato.
    expect(marchio.querySelector("svg")).not.toBeNull();
  });

  test("la casa sta **sopra** le impostazioni, in fondo", () => {
    const host = monta(<AppSidebar {...base} collapsed onCollapse={() => {}} onExpand={() => {}} />);
    const etichette = [...host.querySelectorAll("aside button")].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(etichette.indexOf("Torna al Launcher") < etichette.indexOf("Impostazioni")).toBe(true);
    expect(etichette.slice(-2)).toEqual(["Torna al Launcher", "Impostazioni"]);
  });

  test("cliccare il marchio riapre, e non fa altro", () => {
    let aperte = 0;
    let nuove = 0;
    const host = monta(
      <AppSidebar
        {...base}
        onNewChat={() => (nuove += 1)}
        collapsed
        onCollapse={() => {}}
        onExpand={() => (aperte += 1)}
      />,
    );
    clicca(host.querySelector("aside button")!);
    expect(aperte).toBe(1);
    expect(nuove).toBe(0);
  });
});

describe("azioni sulla chat", () => {
  const chat = {
    id: "c1",
    title: "Primo in coda",
    updatedAt: new Date().toISOString(),
    archived: false,
    pendingCount: 0,
    lastContextTokens: null,
    agentId: "librarian",
  } as unknown as Parameters<typeof AppSidebar>[0]["chats"][number];

  test("la riga ha due comandi fratelli: selezionare e il menu — nessun bottone annidato", () => {
    const host = monta(
      <AppSidebar
        {...base}
        chats={[chat]}
        onCollapse={() => {}}
        onExpand={() => {}}
        onRenameChat={async () => {}}
        onToggleArchiveChat={async () => {}}
        onDeleteChat={async () => {}}
      />,
    );
    const riga = host.querySelector("aside div.group\\/row")!;
    const comandi = [...riga.querySelectorAll("button")];
    expect(comandi.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Apri «Primo in coda»",
      "Azioni per «Primo in coda»",
    ]);
    // Un bottone dentro un bottone non è HTML valido e rompe la navigazione da tastiera.
    expect(host.querySelectorAll("button button")).toHaveLength(0);
  });

  test("senza azioni la riga non promette un menu che non c'è", () => {
    const host = monta(<AppSidebar {...base} chats={[chat]} onCollapse={() => {}} onExpand={() => {}} />);
    expect(host.querySelector('aside button[aria-label^="Azioni per"]')).toBeNull();
    expect(host.querySelectorAll("aside button[aria-label^=\"Apri «\"]")).toHaveLength(1);
  });
});

describe("AppSidebar aperta", () => {
  test("la testata è l'identità dell'app, e da aperta il marchio **non ha funzione**", () => {
    const host = monta(<AppSidebar {...base} onCollapse={() => {}} onExpand={() => {}} />);
    expect(host.textContent).toContain("Libri");
    // La tagline **non** sta in testata: con il mono andava a capo e faceva crescere la testata
    // di 15 px in un'app e non nell'altra (68,3 contro 53,1 misurati). Vive nel Launcher.
    expect(host.textContent).not.toContain("Cronologia letture");
    // Il marchio c'è, ma non è un bottone: il Launcher è la casa in fondo.
    const marchio = host.querySelector("aside img")!;
    expect(marchio.closest("button")).toBeNull();
  });

  test("col rail accanto la colonna non ripete il marchio", () => {
    const host = monta(
      <AppSidebar {...base} railMode onCollapse={() => {}} onExpand={() => {}} />,
    );
    expect(host.querySelector("aside img")).toBeNull();
    expect(host.textContent).toContain("Libri");
  });

  test("la cronologia ha due soli UnderlineTabs (Recenti | Archivio), senza il terzo segmento «Cerca»", () => {
    const host = monta(<AppSidebar {...base} onCollapse={() => {}} onExpand={() => {}} />);
    const tab = [...host.querySelectorAll('[role="tab"]')].map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(tab).toEqual(["Recenti", "Archivio"]);
    // Il vecchio comando in fondo alla lista non esiste più: era in una posizione che dipendeva
    // da quante chat avevi.
    expect(host.textContent).not.toContain("Archivio0");
    expect(host.querySelectorAll('[role="tablist"]')).toHaveLength(1);
  });

  test("il campo di ricerca è sempre visibile sopra i tab", () => {
    const host = monta(<AppSidebar {...base} onCollapse={() => {}} onExpand={() => {}} />);
    const search = host.querySelector('input[type="search"]');
    const tablist = host.querySelector('[role="tablist"]');
    expect(search).not.toBeNull();
    expect(tablist).not.toBeNull();
    // SearchField viene prima del tablist nell'ordine del DOM.
    expect(Boolean(search!.compareDocumentPosition(tablist!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  test("la riga chat non ripete l'icona fumetto e mostra l'ora in text-data", () => {
    const chat = {
      id: "c1",
      appId: "books",
      agentId: "librarian",
      title: "Primo in coda",
      updatedAt: new Date().toISOString(),
      archived: false,
      pendingCount: 0,
      lastContextTokens: null,
    };
    const host = monta(
      <AppSidebar {...base} chats={[chat]} onCollapse={() => {}} onExpand={() => {}} />,
    );
    const openButton = host.querySelector('button[aria-label="Apri «Primo in coda»"]')!;
    expect(openButton.querySelector("svg")).toBeNull();
    expect(openButton.querySelector(".text-data")).not.toBeNull();
  });

  test("la ricerca trova anche le chat archiviate e con zero risultati mostra «Nessun risultato per …»", () => {
    const now = new Date().toISOString();
    const chats = [
      {
        id: "c-act",
        appId: "books",
        agentId: "librarian",
        title: "Romanzi russi",
        archived: false,
        pendingCount: 0,
        lastContextTokens: null,
        updatedAt: now,
      },
      {
        id: "c-arc",
        appId: "books",
        agentId: "librarian",
        title: "Saggi di storia",
        archived: true,
        pendingCount: 0,
        lastContextTokens: null,
        updatedAt: now,
      },
    ];
    const host = monta(
      <AppSidebar {...base} chats={chats} onCollapse={() => {}} onExpand={() => {}} />,
    );

    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    const reactProps = Object.entries(input).find(([k]) => k.startsWith("__reactProps"))?.[1] as
      | { onChange?: (e: { target: { value: string } }) => void }
      | undefined;

    act(() => {
      reactProps?.onChange?.({ target: { value: "storia" } });
    });
    expect(host.textContent).toContain("Saggi di storia");
    expect(host.textContent).toContain("Archiviata");
    expect(host.textContent).not.toContain("Romanzi russi");

    act(() => {
      reactProps?.onChange?.({ target: { value: "inesistente" } });
    });
    expect(host.textContent).toContain("Nessun risultato per «inesistente»");
    expect(host.textContent).toContain("La ricerca guarda solo il titolo delle conversazioni.");
    expect(host.textContent).not.toContain("Nessuna conversazione.");
  });

  test("il menu della riga ha aria-label contestuali con il titolo della chat", () => {
    const chat = {
      id: "c1",
      appId: "books",
      agentId: "librarian",
      title: "Primo in coda",
      updatedAt: new Date().toISOString(),
      archived: false,
      pendingCount: 0,
      lastContextTokens: null,
    };
    const host = monta(
      <AppSidebar
        {...base}
        chats={[chat]}
        onCollapse={() => {}}
        onExpand={() => {}}
        onRenameChat={async () => {}}
        onToggleArchiveChat={async () => {}}
        onDeleteChat={async () => {}}
      />,
    );
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Azioni per «Primo in coda»"]')!;
    act(() => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const labels = [...document.body.querySelectorAll('[role="menuitem"]')].map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "Rinomina Primo in coda",
      "Archivia Primo in coda",
      "Elimina Primo in coda",
    ]);
  });
});

describe("AppSidebar su telefono", () => {
  const istanze = [
    { id: "i-1", name: "Cracovia", agents: [] },
    { id: "i-2", name: "Roma", agents: [] },
  ];

  test("le istanze sono una riga di avatar in cima, col «+» — niente rail a 56 px", () => {
    const chiamate: string[] = [];
    const host = monta(
      <AppSidebar
        {...base}
        title="Viaggi"
        variant="mobile"
        instances={istanze}
        activeInstanceId="i-2"
        onSelectInstance={(id) => chiamate.push(`istanza:${id}`)}
        onNewInstance={() => chiamate.push("nuova-istanza")}
        instanceName="Roma"
      />,
    );
    const bottoni = [...host.querySelectorAll("button")];
    const apri = bottoni.filter((b) =>
      (b.getAttribute("aria-label") ?? "").startsWith("Apri "),
    );
    expect(apri.map((b) => b.getAttribute("aria-label"))).toEqual(["Apri Cracovia", "Apri Roma"]);
    expect(apri[1]!.getAttribute("aria-pressed")).toBe("true");
    clicca(apri[0]!);
    clicca(host.querySelector('button[aria-label="Nuova istanza"]')!);
    expect(chiamate).toEqual(["istanza:i-1", "nuova-istanza"]);
    // Il nome dell'istanza attiva accanto a quello dell'app, nella testata.
    expect(host.textContent).toContain("Roma");
    // Il rail da 56 px non esiste sul telefono: nessun <nav> nella vista piena.
    expect(host.querySelector("nav")).toBeNull();
  });

  test("con una sola istanza nessuna riga di istanze: gli agenti restano come oggi", () => {
    const host = monta(<AppSidebar {...base} variant="mobile" />);
    expect(host.querySelector('button[aria-label="Nuova istanza"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Chiudi le conversazioni"]')).not.toBeNull();
  });

  test("su telefono mostra l'icona dell'agente se dichiarata e usa onHome nel footer", () => {
    let homeCalls = 0;
    const IconaAgente = ({ className }: { className?: string }) => (
      <svg data-testid="mobile-agent-icon" className={className} />
    );
    const host = monta(
      <AppSidebar
        {...base}
        variant="mobile"
        onHome={() => (homeCalls += 1)}
        agents={[
          { id: "a1", name: "Coach", icon: IconaAgente },
          { id: "a2", name: "Dieta" },
        ]}
        activeAgentId="a1"
        onSelectAgent={() => {}}
      />,
    );
    expect(host.querySelector('[data-testid="mobile-agent-icon"]')).not.toBeNull();
    clicca(host.querySelector('button[aria-label="Torna al Launcher"]')!);
    expect(homeCalls).toBe(1);
  });
});
