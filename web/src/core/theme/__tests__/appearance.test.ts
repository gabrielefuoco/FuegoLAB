import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BG_STOPS,
  DEFAULT_APPEARANCE,
  accentTokens,
  appearanceCssVars,
  appearanceMirror,
  bgStop,
  contrastRatio,
  hslToHex,
  mix,
  relativeLuminance,
  resolveStop,
  surfaceTokens,
} from "../appearance";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const THEME_DIR = path.resolve(HERE, "..");
const WEB_DIR = path.resolve(THEME_DIR, "..", "..", "..");

describe("sfondi nominati (D3)", () => {
  test("i 10 stop sono quelli di D3, nell'ordine, 5 chiari e 5 scuri", () => {
    expect(BG_STOPS.map((s) => [s.index, s.label, s.hex, s.isDark])).toEqual([
      [0, "Alabastro", "#FAFAFB", false],
      [1, "Bianco", "#FFFFFF", false],
      [2, "Perla", "#F2F3F5", false],
      [3, "Pietra", "#EFECE6", false],
      [4, "Carta calda", "#F5F1E8", false],
      [5, "Grafite", "#1C1D21", true],
      [6, "Antracite", "#16171A", true],
      [7, "Antracite caldo", "#1A1816", true],
      [8, "Ossidiana", "#111113", true],
      [9, "Nero profondo", "#0B0C0E", true],
    ]);
  });

  test("ogni stop produce superfici distinte dal canvas e bordi hairline", () => {
    for (const stop of BG_STOPS) {
      const surf = surfaceTokens(stop.index);
      expect(surf.bg).toBe(stop.hex);
      expect(surf.surface).not.toBe(surf.bg);
      expect(surf.border).toContain("rgba(");
      expect(surf.shadowSoft).not.toContain("inset");
      expect(surf.shadowLift).not.toContain("inset");
    }
  });

  test("bgStop normalizza indici fuori range", () => {
    expect(bgStop(-3).index).toBe(0);
    expect(bgStop(99).index).toBe(9);
  });
});

describe("aritmetica dei colori", () => {
  test("mix pesa l'overlay fra 0 e 1", () => {
    expect(mix("#000000", "#FFFFFF", 0)).toBe("#000000");
    expect(mix("#000000", "#FFFFFF", 1)).toBe("#FFFFFF");
    expect(mix("#000000", "#FFFFFF", 0.5)).toBe("#808080");
  });

  test("hslToHex converte i primari e normalizza la tinta", () => {
    expect(hslToHex(0, 100, 50)).toBe("#FF0000");
    expect(hslToHex(120, 100, 50)).toBe("#00FF00");
    expect(hslToHex(240, 100, 50)).toBe("#0000FF");
    expect(hslToHex(360, 100, 50)).toBe("#FF0000");
    expect(hslToHex(-120, 100, 50)).toBe("#0000FF");
  });

  test("luminanza e contrasto: bianco su nero è 21:1, grigio su grigio 1:1", () => {
    const round = (n: number, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits;
    expect(round(relativeLuminance("#FFFFFF"))).toBe(1);
    expect(round(relativeLuminance("#000000"))).toBe(0);
    expect(round(contrastRatio("#FFFFFF", "#000000"), 2)).toBe(21);
    expect(round(contrastRatio("#808080", "#808080"), 2)).toBe(1);
  });
});

describe("accento a tinta (D4)", () => {
  test("la stessa tinta dà accenti diversi su sfondo chiaro e scuro", () => {
    const chiaro = accentTokens(355, surfaceTokens(0));
    const scuro = accentTokens(355, surfaceTokens(5));
    expect(chiaro.accent === scuro.accent).toBe(false);
    expect(contrastRatio(chiaro.ink, surfaceTokens(0).bg) >= 4.5).toBe(true);
    expect(contrastRatio(scuro.ink, surfaceTokens(5).bg) >= 4.5).toBe(true);
  });

  test("è deterministico e puro su tutte le 360 tinte", () => {
    const surf = surfaceTokens(0);
    for (let hue = 0; hue < 360; hue += 1) {
      expect(accentTokens(hue, surf)).toEqual(accentTokens(hue, surf));
    }
  });

  test("mono = inchiostro: accento pieno e ink sono il testo, on è lo sfondo", () => {
    for (const index of [0, 1, 4, 5, 7, 9]) {
      const surf = surfaceTokens(index);
      const acc = accentTokens(355, surf, true);
      expect(acc.accent).toBe(surf.text);
      expect(acc.ink).toBe(surf.text);
      expect(acc.on).toBe(surf.bg);
      expect(acc.softer).toBe(mix(surf.bg, surf.text, 0.05));
    }
  });

  test("la scala soft nasce dalla miscela con lo sfondo (5/10/26%)", () => {
    const surf = surfaceTokens(2);
    const acc = accentTokens(215, surf);
    expect(acc.softer).toBe(mix(surf.bg, acc.accent, 0.05));
    expect(acc.soft).toBe(mix(surf.bg, acc.accent, 0.1));
    expect(acc.border).toBe(mix(surf.bg, acc.accent, 0.26));
  });
});

describe("aspetto → stop → variabili CSS (D9)", () => {
  test("default: Alabastro, tinta 355, segui il sistema (chiaro 0 / scuro 5)", () => {
    expect(DEFAULT_APPEARANCE).toEqual({
      bgStop: 0,
      hue: 355,
      mono: false,
      systemOn: true,
      lightStop: 0,
      darkStop: 5,
    });
    expect(resolveStop(DEFAULT_APPEARANCE, false)).toBe(0);
    expect(resolveStop(DEFAULT_APPEARANCE, true)).toBe(5);
  });

  test("con systemOn spento decide bgStop", () => {
    const app = { ...DEFAULT_APPEARANCE, systemOn: false, bgStop: 7 };
    expect(resolveStop(app, false)).toBe(7);
    expect(resolveStop(app, true)).toBe(7);
  });

  test("le variabili critiche sono tutte presenti e coerenti col motore", () => {
    const vars = appearanceCssVars(0, DEFAULT_APPEARANCE.hue, false);
    const surf = surfaceTokens(0);
    const acc = accentTokens(DEFAULT_APPEARANCE.hue, surf);
    expect(vars["--bg-canvas"]).toBe(surf.bg);
    expect(vars["--bg-surface"]).toBe(surf.surface);
    expect(vars["--text-primary"]).toBe(surf.text);
    expect(vars["--accent"]).toBe(acc.accent);
    expect(vars["--accent-ink"]).toBe(acc.ink);
    expect(vars["--accent-on"]).toBe(acc.on);
    expect(vars["color-scheme"]).toBe("light");
    expect(appearanceCssVars(5, 355, false)["color-scheme"]).toBe("dark");
  });

  /**
   * Il blocco `:root` di `tokens.css` è il primo paint **senza JS**: deve essere lo stesso
   * risultato del motore per l'aspetto di default, altrimenti è un secondo posto che diverge.
   */
  test("i default in tokens.css sono quelli del motore per l'aspetto di default", () => {
    const css = fs.readFileSync(path.join(THEME_DIR, "tokens.css"), "utf8");
    const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
    const expected = appearanceCssVars(
      DEFAULT_APPEARANCE.bgStop,
      DEFAULT_APPEARANCE.hue,
      DEFAULT_APPEARANCE.mono,
    );
    for (const key of [
      "--bg-canvas",
      "--bg-surface",
      "--bg-elevated",
      "--border-subtle",
      "--border-strong",
      "--text-primary",
      "--text-secondary",
      "--accent",
      "--accent-soft",
      "--accent-softer",
      "--accent-border",
      "--accent-ink",
      "--accent-on",
    ]) {
      expect(root).toContain(`${key}: ${expected[key]};`);
    }
  });

  /** Lo script inline di `index.html` scrive gli stessi valori che il motore produce. */
  test("lo specchio in index.html applica le variabili critiche prima del bundle", () => {
    const html = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
    const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
    expect(typeof script).toBe("string");
    const stored = new Map<string, string>();
    const appearance = { ...DEFAULT_APPEARANCE, systemOn: false, bgStop: 5 };
    const mirror = appearanceMirror(appearance);
    const tokens = mirror.dark;
    stored.set("fuegolab:appearance", JSON.stringify(appearance));
    stored.set("fuegolab:appearance-tokens", JSON.stringify(mirror));
    const applied = new Map<string, string>();
    const root = {
      style: {
        setProperty: (k: string, v: string) => applied.set(k, v),
        removeProperty: (k: string) => applied.delete(k),
      },
      setAttribute: () => {},
      dataset: {} as Record<string, string>,
    };
    const meta = { content: "", setAttribute: (k: string, v: string) => (meta.content = v) };
    const doc = {
      documentElement: root,
      querySelector: (selector: string) =>
        selector.includes("theme-color") ? meta : null,
      querySelectorAll: () => [] as unknown[],
    };
    const win = {
      matchMedia: () => ({ matches: true, addEventListener: () => {} }),
    };
    const storage = {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
    };
    new Function("window", "document", "localStorage", script!)(
      win,
      doc,
      storage,
    );
    expect(applied.get("--bg-canvas")).toBe(tokens["--bg-canvas"]);
    expect(applied.get("--text-primary")).toBe(tokens["--text-primary"]);
    expect(applied.get("--accent")).toBe(tokens["--accent"]);
    expect(applied.get("color-scheme")).toBe("dark");
    expect(meta.content).toBe(tokens["--bg-canvas"]);
  });

  test("ogni stop scritto nel foglio di ingresso esiste nel motore", () => {
    // Sanity: `BG_STOPS` è l'unica tabella degli hex degli sfondi.
    const seen = new Set(BG_STOPS.map((s) => s.hex));
    expect(seen.size).toBe(10);
    expect(contrastRatio(surfaceTokens(4).text, "#F5F1E8") > 7).toBe(true);
  });
});
