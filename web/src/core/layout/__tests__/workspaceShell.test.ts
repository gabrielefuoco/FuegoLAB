import { describe, expect, test } from "bun:test";
import {
  clampPanelWidth,
  collapseThreshold,
  nextCollapsed,
  PANEL_DEFAULT,
  PANEL_MAX,
  PANEL_MIN,
} from "../WorkspaceShell";

describe("WorkspaceShell — geometria del pannello", () => {
  test("la larghezza è sempre dentro i limiti (360–960)", () => {
    expect(clampPanelWidth(10)).toBe(PANEL_MIN);
    expect(clampPanelWidth(5000)).toBe(PANEL_MAX);
    expect(clampPanelWidth(560)).toBe(560);
    expect(clampPanelWidth(880)).toBe(880);
    expect(clampPanelWidth(Number.NaN)).toBe(PANEL_DEFAULT);
  });

  test("la soglia è il minore fra 900 px e il 65% dello spazio", () => {
    // schermo largo: comanda il tetto assoluto
    expect(collapseThreshold(1600)).toBe(900);
    // schermo medio: comanda la frazione
    expect(collapseThreshold(1000)).toBe(650);
    expect(collapseThreshold(1024)).toBe(666);
    expect(collapseThreshold(1280)).toBe(832);
  });
});

describe("WorkspaceShell — collasso della chat", () => {
  const base = { threshold: 900, open: true, layout: "focus" as const, overlay: false };

  test("oltre la soglia la chat sparisce", () => {
    expect(nextCollapsed({ ...base, collapsed: false, width: 900 })).toBe(true);
    expect(nextCollapsed({ ...base, collapsed: false, width: 940 })).toBe(true);
  });

  test("sotto la soglia la chat resta (anche a 880 px)", () => {
    expect(nextCollapsed({ ...base, collapsed: false, width: 880 })).toBe(false);
    expect(nextCollapsed({ ...base, collapsed: false, width: 899 })).toBe(false);
  });

  test("isteresi: non si torna indietro appena si scende sotto la soglia", () => {
    // appena sotto la soglia si resta collassati (margine di 40 px)
    expect(nextCollapsed({ ...base, collapsed: true, width: 899 })).toBe(true);
    expect(nextCollapsed({ ...base, collapsed: true, width: 870 })).toBe(true);
    // sotto 860 (soglia − 40) si torna alla chat
    expect(nextCollapsed({ ...base, collapsed: true, width: 859 })).toBe(false);
  });

  test("senza pannello aperto, in altri layout o in overlay non si collassa mai", () => {
    expect(nextCollapsed({ ...base, open: false, collapsed: false, width: 820 })).toBe(false);
    expect(nextCollapsed({ ...base, layout: "split", collapsed: false, width: 820 })).toBe(false);
    expect(nextCollapsed({ ...base, overlay: true, collapsed: false, width: 820 })).toBe(false);
  });
});
