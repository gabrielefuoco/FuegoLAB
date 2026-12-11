import { describe, expect, test } from "bun:test";
import {
  ACCENT_STORAGE_KEY,
  isValidAccent,
  isValidThemeMode,
  LEGACY_ACCENT_STORAGE_KEY,
  LEGACY_THEME_MODE_STORAGE_KEY,
  readStoredAccent,
  readStoredThemeMode,
  resolveThemeMode,
  THEME_MODE_STORAGE_KEY,
} from "../themeMode";

describe("themeMode (pure)", () => {
  test("resolveThemeMode risolve system usando prefersDark e rispetta light/dark espliciti", () => {
    expect(resolveThemeMode("system", true)).toBe("dark");
    expect(resolveThemeMode("system", false)).toBe("light");
    expect(resolveThemeMode("light", true)).toBe("light");
    expect(resolveThemeMode("light", false)).toBe("light");
    expect(resolveThemeMode("dark", true)).toBe("dark");
    expect(resolveThemeMode("dark", false)).toBe("dark");
  });

  test("isValidThemeMode e isValidAccent validano i valori ammessi", () => {
    expect(isValidThemeMode("system")).toBe(true);
    expect(isValidThemeMode("light")).toBe(true);
    expect(isValidThemeMode("dark")).toBe(true);
    expect(isValidThemeMode("auto")).toBe(false);
    expect(isValidThemeMode(null)).toBe(false);

    expect(isValidAccent("fuego")).toBe(true);
    expect(isValidAccent("green")).toBe(true);
    expect(isValidAccent("blue")).toBe(true);
    expect(isValidAccent("orange")).toBe(false);
  });

  test("readStoredThemeMode e readStoredAccent fanno fallback sicuro su valori mancanti o invalidi", () => {
    const emptyStorage = { getItem: () => null };
    expect(readStoredThemeMode(emptyStorage)).toBe("system");
    expect(readStoredAccent(emptyStorage)).toBe("fuego");

    const invalidStorage = { getItem: () => "invalid-value" };
    expect(readStoredThemeMode(invalidStorage)).toBe("system");
    expect(readStoredAccent(invalidStorage)).toBe("fuego");

    const throwingStorage = {
      getItem: () => {
        throw new Error("storage blocked");
      },
    };
    expect(readStoredThemeMode(throwingStorage)).toBe("system");
    expect(readStoredAccent(throwingStorage)).toBe("fuego");

    const validStorage = {
      getItem: (key: string) =>
        key === ACCENT_STORAGE_KEY
          ? "purple"
          : key === THEME_MODE_STORAGE_KEY
            ? "light"
            : null,
    };
    expect(readStoredThemeMode(validStorage)).toBe("light");
    expect(readStoredAccent(validStorage)).toBe("purple");
  });

  test("le chiavi nuove vincono e le vecchie personal-os:* restano leggibili come migrazione", () => {
    const legacyOnly = {
      getItem: (key: string) =>
        key === LEGACY_THEME_MODE_STORAGE_KEY
          ? "dark"
          : key === LEGACY_ACCENT_STORAGE_KEY
            ? "red"
            : null,
    };
    expect(readStoredThemeMode(legacyOnly)).toBe("dark");
    expect(readStoredAccent(legacyOnly)).toBe("red");

    const both = {
      getItem: (key: string) =>
        key === ACCENT_STORAGE_KEY
          ? "blue"
          : key === THEME_MODE_STORAGE_KEY
            ? "light"
            : key === LEGACY_THEME_MODE_STORAGE_KEY
              ? "dark"
              : key === LEGACY_ACCENT_STORAGE_KEY
                ? "red"
                : null,
    };
    expect(readStoredThemeMode(both)).toBe("light");
    expect(readStoredAccent(both)).toBe("blue");
  });
});
