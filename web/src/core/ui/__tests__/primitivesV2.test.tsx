import { afterEach, describe, expect, test } from "bun:test";
import "./dom";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Bell, BookOpen, Plane } from "lucide-react";
import { ActionCard } from "../ActionCard";
import { AppRow } from "../AppRow";
import { AppTile } from "../AppTile";
import { Icon } from "../Icon";
import { IconButton } from "../IconButton";
import { UnderlineTabs } from "../UnderlineTabs";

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

const premi = (el: Element, key: string) => {
  act(() => {
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
};

describe("UnderlineTabs", () => {
  test("rende role=tablist/tab, aria-selected, conteggio text-data e altezza >= 44px", () => {
    function Esempio() {
      const [val, setVal] = useState("letti");
      return (
        <UnderlineTabs
          ariaLabel="Stato lettura"
          value={val}
          onChange={setVal}
          items={[
            { id: "letti", label: "Letti", count: 17 },
            { id: "da-leggere", label: "Da leggere", count: 21 },
            { id: "tutti", label: "Tutti" },
          ]}
        />
      );
    }

    const host = monta(<Esempio />);
    const tablist = host.querySelector('[role="tablist"]')!;
    expect(tablist).not.toBeNull();
    expect(tablist.getAttribute("aria-label")).toBe("Stato lettura");

    const tabs = [...host.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    expect(tabs.length).toBe(3);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]!.getAttribute("tabindex")).toBe("0");
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("false");
    expect(tabs[1]!.getAttribute("tabindex")).toBe("-1");
    expect(tabs[0]!.className).toContain("min-h-11");
    expect(tabs[0]!.className).not.toContain("rounded-pill");
    expect(tabs[0]!.innerHTML).toContain("text-data");
    expect(tabs[0]!.innerHTML).toContain("17");

    // Click cambia selezione
    clicca(tabs[1]!);
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("false");

    // Navigazione tastiera: ArrowRight, End, Home, ArrowLeft
    premi(tabs[1]!, "ArrowRight");
    expect(tabs[2]!.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[2]!);

    premi(tabs[2]!, "Home");
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");

    premi(tabs[0]!, "End");
    expect(tabs[2]!.getAttribute("aria-selected")).toBe("true");

    premi(tabs[2]!, "ArrowLeft");
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
  });

  test("semantics='toggle' usa role=group e aria-pressed", () => {
    const host = monta(
      <UnderlineTabs
        ariaLabel="Categorie"
        semantics="toggle"
        value="a"
        onChange={() => {}}
        items={[
          { id: "a", label: "Tutte" },
          { id: "b", label: "Bozze" },
        ]}
      />,
    );
    expect(host.querySelector('[role="group"]')).not.toBeNull();
    expect(host.querySelector('[role="tab"]')).toBeNull();
    const btns = [...host.querySelectorAll("button")];
    expect(btns[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(btns[1]!.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("IconButton bare e Icon", () => {
  test("variant='bare' non ha superficie né ombra ed è 44x44 di default", () => {
    const host = monta(
      <IconButton variant="bare" aria-label="Notifiche">
        <Icon icon={Bell} className="h-5 w-5" />
      </IconButton>,
    );
    const btn = host.querySelector("button")!;
    expect(btn.className).toContain("h-11");
    expect(btn.className).toContain("w-11");
    expect(btn.className).toContain("rounded-control");
    expect(btn.className).not.toContain("rounded-pill");
    const classes = btn.className.split(/\s+/);
    expect(classes).not.toContain("bg-elevated");
    expect(classes).not.toContain("bg-surface");
    expect(classes).toContain("hover:bg-elevated");
    expect(btn.className).not.toContain("shadow-soft");

    const svg = btn.querySelector("svg")!;
    expect(svg.getAttribute("stroke-width")).toBe("1.5");
  });
});

describe("ActionCard", () => {
  test("è un button con rounded-control, bordo accento 2px, ombra shadow-soft e risponde al click", () => {
    let clicked = 0;
    const host = monta(
      <ActionCard
        title="Aggiungi libro"
        meta="Solaris · Stanisław Lem"
        ctaLabel="Conferma"
        onClick={() => (clicked += 1)}
      />,
    );
    const btn = host.querySelector("button")!;
    expect(btn.className).toContain("rounded-control");
    expect(btn.className).toContain("border-accent-border");
    expect(btn.className).toContain("border-l-2");
    expect(btn.className).toContain("shadow-soft");
    expect(btn.className).not.toContain("rounded-pill");
    expect(btn.textContent).toContain("Aggiungi libro");
    expect(btn.textContent).toContain("Solaris");
    expect(btn.textContent).toContain("Conferma");

    clicca(btn);
    expect(clicked).toBe(1);
  });
});

describe("AppTile", () => {
  test("usa rounded-card, badge text-data, icona accent se live e pulsante unpin in editMode", () => {
    let opened = 0;
    let unpinned = 0;
    const host = monta(
      <AppTile
        name="Libri"
        status="3 da leggere"
        icon={<Icon icon={BookOpen} className="h-5 w-5" />}
        badge={3}
        live
        pinned
        onClick={() => (opened += 1)}
      />,
    );
    const card = host.firstElementChild!;
    expect(card.className).toContain("rounded-card");
    expect(card.className).toContain("bg-surface");
    expect(card.className).toContain("shadow-soft");
    expect(card.innerHTML).toContain("text-accent-ink");
    expect(card.innerHTML).toContain("text-data");
    expect(card.textContent).toContain("Libri");
    expect(card.textContent).toContain("3 da leggere");

    clicca(host.querySelector("button")!);
    expect(opened).toBe(1);

    act(() =>
      radice!.render(
        <AppTile
          name="Libri"
          icon={<Icon icon={BookOpen} className="h-5 w-5" />}
          pinned
          editMode
          onClick={() => (opened += 1)}
          onTogglePin={() => (unpinned += 1)}
        />,
      ),
    );
    const unpinBtn = host.querySelector(
      'button[aria-label="Togli Libri dai fissati"]',
    )!;
    expect(unpinBtn).not.toBeNull();
    clicca(unpinBtn);
    expect(unpinned).toBe(1);
    expect(opened).toBe(1);
  });
});

describe("AppRow", () => {
  test("è una riga piatta hairline con pulsante pin aria-pressed e area 44", () => {
    let opened = 0;
    let toggled = 0;
    const host = monta(
      <AppRow
        name="Viaggi"
        status="Vienna · 2 giorni"
        icon={<Icon icon={Plane} className="h-5 w-5" />}
        pinned
        onClick={() => (opened += 1)}
        onTogglePin={() => (toggled += 1)}
      />,
    );
    const row = host.firstElementChild!;
    expect(row.className).toContain("border-b");
    expect(row.className).not.toContain("shadow-soft");
    expect(row.textContent).toContain("Viaggi");
    expect(row.textContent).toContain("Vienna · 2 giorni");

    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.length).toBe(2);
    expect(buttons[0]!.className).toContain("min-h-11");
    expect(buttons[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1]!.className).toContain("h-11");
    expect(buttons[1]!.className).toContain("w-11");

    clicca(buttons[0]!);
    expect(opened).toBe(1);
    clicca(buttons[1]!);
    expect(toggled).toBe(1);
  });
});
