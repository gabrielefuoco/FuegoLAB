import { describe, expect, test } from "bun:test";
import { DEFAULT_APPEARANCE, type Appearance } from "../appearance";
import {
  APPEARANCE_STORAGE_KEY,
  APPEARANCE_TOKENS_STORAGE_KEY,
  LEGACY_ACCENT_STORAGE_KEY,
  LEGACY_BRAND_ACCENT_STORAGE_KEY,
  LEGACY_BRAND_THEME_MODE_STORAGE_KEY,
  LEGACY_THEME_MODE_STORAGE_KEY,
  hueFromLegacyAccent,
  isValidAppearance,
  legacyAccentOf,
  parseAppearance,
  readStoredAppearance,
  serializeAppearance,
  themeModeOf,
  writeStoredAppearance,
} from "../themeMode";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("Appearance: forma e validazione", () => {
  test("il default è Alabastro, tinta 355, segui il sistema (0 chiaro / 5 scuro)", () => {
    expect(DEFAULT_APPEARANCE).toEqual({
      bgStop: 0,
      hue: 355,
      mono: false,
      systemOn: true,
      lightStop: 0,
      darkStop: 5,
    });
    expect(isValidAppearance(DEFAULT_APPEARANCE)).toBe(true);
  });

  test("valori fuori range o incompleti vengono rifiutati", () => {
    expect(isValidAppearance(null)).toBe(false);
    expect(isValidAppearance({})).toBe(false);
    expect(isValidAppearance({ ...DEFAULT_APPEARANCE, bgStop: 10 })).toBe(false);
    expect(isValidAppearance({ ...DEFAULT_APPEARANCE, bgStop: 1.5 })).toBe(false);
    expect(isValidAppearance({ ...DEFAULT_APPEARANCE, hue: 360 })).toBe(false);
    expect(isValidAppearance({ ...DEFAULT_APPEARANCE, mono: "no" })).toBe(false);
  });

  test("parseAppearance accetta oggetto o stringa JSON e normalizza", () => {
    const app: Appearance = { bgStop: 3, hue: 42, mono: true, systemOn: false, lightStop: 4, darkStop: 8 };
    expect(parseAppearance(app)).toEqual(app);
    expect(parseAppearance(serializeAppearance(app))).toEqual(app);
    expect(parseAppearance("{non json")).toBeNull();
    expect(parseAppearance("null")).toBeNull();
  });
});

describe("migrazione dalle chiavi storiche (D3, D4)", () => {
  test("gli id storici degli accenti diventano tinte", () => {
    expect(hueFromLegacyAccent("fuego")).toBe(355);
    expect(hueFromLegacyAccent("green")).toBe(150);
    expect(hueFromLegacyAccent("yellow")).toBe(45);
    expect(hueFromLegacyAccent("blue")).toBe(215);
    expect(hueFromLegacyAccent("purple")).toBe(272);
    expect(hueFromLegacyAccent("red")).toBe(355);
    expect(hueFromLegacyAccent("sconosciuto")).toBe(355);
  });

  test("theme-mode light → Alabastro, dark → Grafite, system → segui il sistema", () => {
    const light = readStoredAppearance(
      memoryStorage({ [LEGACY_THEME_MODE_STORAGE_KEY]: "light", [LEGACY_ACCENT_STORAGE_KEY]: "blue" }),
    );
    expect(light).toEqual({ ...DEFAULT_APPEARANCE, hue: 215, bgStop: 0, systemOn: false });

    const dark = readStoredAppearance(
      memoryStorage({ [LEGACY_THEME_MODE_STORAGE_KEY]: "dark", [LEGACY_ACCENT_STORAGE_KEY]: "green" }),
    );
    expect(dark).toEqual({ ...DEFAULT_APPEARANCE, hue: 150, bgStop: 5, systemOn: false });

    const system = readStoredAppearance(
      memoryStorage({ [LEGACY_THEME_MODE_STORAGE_KEY]: "system" }),
    );
    expect(system).toEqual(DEFAULT_APPEARANCE);
  });

  test("le chiavi del brand precedente (personal-os:*) restano leggibili", () => {
    const app = readStoredAppearance(
      memoryStorage({
        [LEGACY_BRAND_THEME_MODE_STORAGE_KEY]: "dark",
        [LEGACY_BRAND_ACCENT_STORAGE_KEY]: "purple",
      }),
    );
    expect(app.hue).toBe(272);
    expect(app.bgStop).toBe(5);
    expect(app.systemOn).toBe(false);
  });

  test("la chiave nuova vince sulle storiche e viene riscritta in formato nuovo", () => {
    const app: Appearance = { ...DEFAULT_APPEARANCE, hue: 12, mono: true };
    const storage = memoryStorage({
      [APPEARANCE_STORAGE_KEY]: serializeAppearance(app),
      [LEGACY_THEME_MODE_STORAGE_KEY]: "dark",
      [LEGACY_ACCENT_STORAGE_KEY]: "green",
    });
    expect(readStoredAppearance(storage)).toEqual(app);

    const legacyOnly = memoryStorage({ [LEGACY_THEME_MODE_STORAGE_KEY]: "dark" });
    readStoredAppearance(legacyOnly);
    expect(legacyOnly.data.has(APPEARANCE_STORAGE_KEY)).toBe(true);
  });

  test("storage vuoto, corrotto o bloccato → default", () => {
    expect(readStoredAppearance(memoryStorage())).toEqual(DEFAULT_APPEARANCE);
    expect(readStoredAppearance(memoryStorage({ [APPEARANCE_STORAGE_KEY]: "{rotto" }))).toEqual(
      DEFAULT_APPEARANCE,
    );
    const throwing = {
      getItem: () => {
        throw new Error("storage blocked");
      },
      setItem: () => {
        throw new Error("storage blocked");
      },
    };
    expect(readStoredAppearance(throwing)).toEqual(DEFAULT_APPEARANCE);
  });
});

describe("specchio locale", () => {
  test("writeStoredAppearance scrive aspetto e variabili già risolte", () => {
    const storage = memoryStorage();
    const app: Appearance = { ...DEFAULT_APPEARANCE, bgStop: 5, systemOn: false };
    writeStoredAppearance(app, { light: { "--bg-canvas": "#x" }, dark: { "--bg-canvas": "#y" } }, storage);
    expect(storage.data.get(APPEARANCE_STORAGE_KEY)).toBe(serializeAppearance(app));
    expect(JSON.parse(storage.data.get(APPEARANCE_TOKENS_STORAGE_KEY)!)).toEqual({
      light: { "--bg-canvas": "#x" },
      dark: { "--bg-canvas": "#y" },
    });
  });
});

describe("proiezione legacy per il Launcher (T10 la rimuove)", () => {
  test("themeModeOf e legacyAccentOf derivano dai tre modi e dai 6 id", () => {
    expect(themeModeOf({ ...DEFAULT_APPEARANCE, systemOn: true })).toBe("system");
    expect(themeModeOf({ ...DEFAULT_APPEARANCE, systemOn: false, bgStop: 2 })).toBe("light");
    expect(themeModeOf({ ...DEFAULT_APPEARANCE, systemOn: false, bgStop: 7 })).toBe("dark");

    expect(legacyAccentOf({ ...DEFAULT_APPEARANCE, hue: 355 })).toBe("fuego");
    expect(legacyAccentOf({ ...DEFAULT_APPEARANCE, hue: 150 })).toBe("green");
    expect(legacyAccentOf({ ...DEFAULT_APPEARANCE, hue: 0 })).toBe("fuego");
    expect(legacyAccentOf({ ...DEFAULT_APPEARANCE, hue: 180 })).toBe("green");
    expect(legacyAccentOf({ ...DEFAULT_APPEARANCE, hue: 230 })).toBe("blue");
  });
});
