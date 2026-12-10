import { describe, expect, test } from "bun:test";
import {
  isValidAccent,
  isValidThemeMode,
  readStoredAccent,
  readStoredThemeMode,
  resolveThemeMode,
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

    expect(isValidAccent("green")).toBe(true);
    expect(isValidAccent("blue")).toBe(true);
    expect(isValidAccent("orange")).toBe(false);
  });

  test("readStoredThemeMode e readStoredAccent fanno fallback sicuro su valori mancanti o invalidi", () => {
    const emptyStorage = { getItem: () => null };
    expect(readStoredThemeMode(emptyStorage)).toBe("system");
    expect(readStoredAccent(emptyStorage)).toBe("green");

    const invalidStorage = { getItem: () => "invalid-value" };
    expect(readStoredThemeMode(invalidStorage)).toBe("system");
    expect(readStoredAccent(invalidStorage)).toBe("green");

    const throwingStorage = {
      getItem: () => {
        throw new Error("storage blocked");
      },
    };
    expect(readStoredThemeMode(throwingStorage)).toBe("system");
    expect(readStoredAccent(throwingStorage)).toBe("green");

    const validStorage = {
      getItem: (key: string) =>
        key === "personal-os:theme-mode" ? "light" : "purple",
    };
    expect(readStoredThemeMode(validStorage)).toBe("light");
    expect(readStoredAccent(validStorage)).toBe("purple");
  });
});
