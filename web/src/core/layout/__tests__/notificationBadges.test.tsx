import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { EMPTY_UNREAD_BADGES, UnreadBadgesContext, type UnreadBadges } from "@/core/notifications";
import { AppSidebar } from "../AppSidebar";

/**
 * I pallini con il **numero** delle non lette (ticket 192): sul bottone dell'istanza nel
 * rail e sulla chat. Il contesto è iniettato dal test: `AppSidebar` da solo non ha un
 * `QueryClient` e mostra zero pallini, come deve.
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

const istanze = [
  { id: "i-1", name: "Palestra", agents: [] },
  { id: "i-2", name: "Casa", agents: [] },
];

const chat = {
  id: "c1",
  title: "Cracovia",
  updatedAt: new Date().toISOString(),
  archived: false,
  pendingCount: 0,
  lastContextTokens: null,
  agentId: "librarian",
} as unknown as Parameters<typeof AppSidebar>[0]["chats"][number];

function badges(over: Partial<UnreadBadges> = {}): UnreadBadges {
  return { ...EMPTY_UNREAD_BADGES, ...over };
}

describe("pallini delle notifiche", () => {
  test("l'istanza nel rail porta il numero delle non lette e lo dice nell'aria-label", () => {
    const host = monta(
      <UnreadBadgesContext.Provider
        value={badges({
          total: 3,
          byInstanceId: { "i-1": 2 },
          byChatId: {},
        })}
      >
        <AppSidebar
          strip
          chats={[]}
          activeChatId={null}
          streamingChatId={null}
          onSelectChat={() => {}}
          title="Fitness"
          instances={istanze}
          activeInstanceId="i-1"
          onSelectInstance={() => {}}
          onHome={() => {}}
          onOpenSettings={() => {}}
          onToggleHistory={() => {}}
          onNewChat={() => {}}
          historyOpen
        />
      </UnreadBadgesContext.Provider>,
    );

    const palestra = host.querySelector('button[aria-label^="Apri Palestra"]')!;
    expect(palestra.getAttribute("aria-label")).toContain("2 non lette");
    expect(palestra.textContent).toContain("2");
    // Casa non ha non lette: nessun numero.
    const casa = host.querySelector('button[aria-label="Apri Casa"]')!;
    expect(casa.textContent).not.toContain("2");
    // Il totale compare sulla casa (→ Launcher), così il rail lo dice anche senza istanze.
    const launcherBtn = host.querySelector('button[aria-label^="Torna al Launcher"]')!;
    expect(launcherBtn.getAttribute("aria-label")).toContain("3 non lette");
  });

  test("la riga della chat porta il numero delle non lette di quella chat", () => {
    const host = monta(
      <UnreadBadgesContext.Provider
        value={badges({ total: 1, byChatId: { c1: 1 } })}
      >
        <AppSidebar
          title="Libri"
          chats={[chat]}
          activeChatId={null}
          streamingChatId={null}
          onSelectChat={() => {}}
          onNewChat={() => {}}
          onOpenSettings={() => {}}
          onCollapse={() => {}}
        />
      </UnreadBadgesContext.Provider>,
    );

    const riga = host.querySelector('button[aria-label^="Apri «Cracovia»"]')!;
    expect(riga.getAttribute("aria-label")).toContain("1 non lette");
    expect(riga.textContent).toContain("1");
  });

  test("senza non lette nessun pallino, e l'aria-label resta quello di sempre", () => {
    const host = monta(
      <UnreadBadgesContext.Provider value={badges()}>
        <AppSidebar
          strip
          chats={[]}
          activeChatId={null}
          streamingChatId={null}
          onSelectChat={() => {}}
          title="Fitness"
          instances={istanze}
          activeInstanceId="i-1"
          onSelectInstance={() => {}}
          onHome={() => {}}
          onOpenSettings={() => {}}
          onToggleHistory={() => {}}
          onNewChat={() => {}}
          historyOpen
        />
      </UnreadBadgesContext.Provider>,
    );
    expect(host.querySelector('button[aria-label="Apri Palestra"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Torna al Launcher"]')).not.toBeNull();
    expect(host.textContent).not.toContain("non lett");
  });
});
