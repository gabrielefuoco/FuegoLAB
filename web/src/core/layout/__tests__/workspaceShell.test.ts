import { describe, expect, test } from "bun:test";
import {
  clampPanelWidth,
  collapseThreshold,
  nextCollapsed,
  panelMaxWidth,
  workspaceMode,
  PANEL_DEFAULT,
  PANEL_MIN,
} from "../WorkspaceShell";

describe("WorkspaceShell — modalità per larghezza", () => {
  test("telefono, tablet e desktop hanno soglie distinte", () => {
    expect(workspaceMode(390)).toBe("exclusive");
    expect(workspaceMode(767)).toBe("exclusive");
    expect(workspaceMode(768)).toBe("tablet");
    expect(workspaceMode(1024)).toBe("tablet");
    expect(workspaceMode(1199)).toBe("tablet");
    expect(workspaceMode(1200)).toBe("desktop");
    expect(workspaceMode(1900)).toBe("desktop");
  });

  test("il pannello può arrivare all'80% su desktop, al 50% su tablet", () => {
    // desktop 1600: 80% = 1280, ma deve restare 320 px di chat => 1280 è ok
    expect(panelMaxWidth(1600)).toBe(1280);
    // desktop 1200: 80% = 960, chat minima garantita
    expect(panelMaxWidth(1200)).toBe(880);
    // tablet 1000: 50%
    expect(panelMaxWidth(1000)).toBe(500);
    // telefono: il pannello è la pagina, quindi occupa tutto
    expect(panelMaxWidth(390)).toBe(390);
  });

  test("la larghezza è sempre dentro i limiti del contenitore", () => {
    expect(clampPanelWidth(10, 1600)).toBe(PANEL_MIN);
    expect(clampPanelWidth(9999, 1600)).toBe(1280);
    expect(clampPanelWidth(560, 1000)).toBe(500);
    expect(clampPanelWidth(Number.NaN, 1600)).toBe(PANEL_DEFAULT);
  });

  test("la soglia di tutto schermo è l'85%, mai sotto 900 px", () => {
    expect(collapseThreshold(1200)).toBe(1020);
    expect(collapseThreshold(1900)).toBe(1615);
    expect(collapseThreshold(900)).toBe(900);
  });
});

describe("WorkspaceShell — collasso della chat", () => {
  const base = {
    threshold: 1020,
    open: true,
    layout: "focus" as const,
    exclusive: false,
    collapsed: false,
  };

  test("oltre la soglia la chat sparisce", () => {
    expect(nextCollapsed({ ...base, width: 1020 })).toBe(true);
    expect(nextCollapsed({ ...base, width: 1100 })).toBe(true);
  });

  test("sotto la soglia la chat resta", () => {
    expect(nextCollapsed({ ...base, width: 1019 })).toBe(false);
  });

  test("isteresi: non si torna indietro appena si scende sotto la soglia", () => {
    expect(nextCollapsed({ ...base, collapsed: true, width: 1019 })).toBe(true);
    expect(nextCollapsed({ ...base, collapsed: true, width: 990 })).toBe(true);
    expect(nextCollapsed({ ...base, collapsed: true, width: 979 })).toBe(false);
  });

  test("su telefono, senza pannello, o in altri layout non si collassa mai", () => {
    expect(nextCollapsed({ ...base, exclusive: true, width: 1900 })).toBe(false);
    expect(nextCollapsed({ ...base, open: false, width: 1900 })).toBe(false);
    expect(nextCollapsed({ ...base, layout: "split", width: 1900 })).toBe(false);
  });
});
