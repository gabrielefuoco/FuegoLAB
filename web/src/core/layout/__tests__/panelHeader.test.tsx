import { afterEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BookOpen, FolderOpen, MessageSquare } from "lucide-react";
import { SegmentedControl } from "@/core/ui";
import { PanelHeader } from "../AppWorkspace";

/**
 * Invariante della pillola nella testata del pannello.
 *
 * Col pannello aperto su desktop (non a tutto schermo) la pillola sta a destra (`ml-auto`,
 * `px-4`, `h-12`) esattamente come nella fascia, con i comandi del pannello alla sua sinistra e
 * senza ripetere icona né titolo del pannello.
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

const IconaLibro = ({ className }: { className?: string }) => (
  <BookOpen data-testid="brand-icon" className={className} />
);

const pillola = (
  <SegmentedControl
    ariaLabel="Superficie"
    semantics="tabs"
    collapseInactive
    size="sm"
    value="panel"
    onChange={() => {}}
    options={[
      { value: "chat", label: "Chat", icon: MessageSquare },
      { value: "panel", label: "Libreria", icon: BookOpen },
      { value: "file", label: "File", icon: FolderOpen },
    ]}
  />
);

describe("PanelHeader", () => {
  test("desktop split: comandi a sinistra, pillola allineata a destra senza ripetere titolo o icona", () => {
    const host = monta(
      <PanelHeader
        label="Libreria"
        brandIcon={IconaLibro}
        isDesktop
        fullscreen={false}
        onToggleFullscreen={() => {}}
        onClose={() => {}}
        pillola={pillola}
      />,
    );

    const header = host.firstElementChild as HTMLElement;
    expect(header.className).toContain("h-12");
    expect(header.className).toContain("px-4");

    // Nessuna ripetizione di titolo o icona di marca.
    expect(host.querySelector("h2")).toBeNull();
    expect(host.querySelector('[data-testid="brand-icon"]')).toBeNull();

    // La pillola è l'ultimo figlio e porta `ml-auto` + i token della fascia.
    const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]')!;
    expect(tablist).not.toBeNull();
    const wrapperPillola = tablist.parentElement!;
    expect(wrapperPillola.className).toContain("ml-auto");
    expect(wrapperPillola.className).toContain("inline-flex");
    expect(wrapperPillola.className).toContain("rounded-control");
    expect(header.lastElementChild).toBe(wrapperPillola);

    // I comandi (tutto schermo, chiudi) precedono la pillola nell'ordine DOM.
    const espandi = host.querySelector('button[aria-label="Tutto schermo"]')!;
    const chiudi = host.querySelector('button[aria-label="Chiudi Libreria"]')!;
    expect(espandi).not.toBeNull();
    expect(chiudi).not.toBeNull();
    expect(
      (espandi.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);
    expect(
      (chiudi.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);

    // Nessun bottone annidato e nessun `rounded-full`.
    expect(host.querySelectorAll("button button")).toHaveLength(0);
    expect(host.innerHTML).not.toContain("rounded-full");
  });

  test("tutto schermo: riprende icona e titolo, niente pillola", () => {
    const host = monta(
      <PanelHeader
        label="Libreria"
        brandIcon={IconaLibro}
        isDesktop
        fullscreen
        onToggleFullscreen={() => {}}
        onClose={() => {}}
        pillola={pillola}
      />,
    );

    const header = host.firstElementChild as HTMLElement;
    expect(header.className).toContain("h-14");
    expect(host.querySelector("h2")?.textContent).toBe("Libreria");
    expect(host.querySelector('[data-testid="brand-icon"]')).not.toBeNull();
    expect(host.querySelector('[role="tablist"][aria-label="Superficie"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Riduci"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Chiudi Libreria"]')).not.toBeNull();
  });

  test("telefono: icona e titolo, nessun comando (il pannello è un tab della barra), niente pillola", () => {
    const host = monta(
      <PanelHeader
        label="Libreria"
        brandIcon={IconaLibro}
        isDesktop={false}
        fullscreen={false}
        onToggleFullscreen={() => {}}
        onClose={() => {}}
        pillola={pillola}
      />,
    );

    expect(host.querySelector("h2")?.textContent).toBe("Libreria");
    expect(host.querySelector('[data-testid="brand-icon"]')).not.toBeNull();
    expect(host.querySelector('[role="tablist"][aria-label="Superficie"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Tutto schermo"]')).toBeNull();
    // Su telefono il pannello si lascia dal tab «Chat» della barra in basso: nessuna X.
    expect(host.querySelector('button[aria-label="Chiudi Libreria"]')).toBeNull();
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });
});
