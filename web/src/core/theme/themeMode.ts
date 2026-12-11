import { ACCENT_COLORS, type AccentColor } from "@fuegolab/shared/apps";

export const THEME_MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export type ResolvedTheme = "light" | "dark";

export const ACCENT_STORAGE_KEY = "fuegolab:accent";
export const THEME_MODE_STORAGE_KEY = "fuegolab:theme-mode";
/** Chiavi del brand precedente: si leggono solo come fallback, non si scrivono più. */
export const LEGACY_ACCENT_STORAGE_KEY = "personal-os:accent";
export const LEGACY_THEME_MODE_STORAGE_KEY = "personal-os:theme-mode";

/** Accento di default per chi non ha mai scelto (allineato a `accentColor` in createAuth.ts). */
export const DEFAULT_ACCENT: AccentColor = "fuego";

/** Colore della barra di sistema = `--bg-canvas` del tema (tokens.css, index.html). */
export const THEME_COLOR_BY_RESOLVED: Record<ResolvedTheme, string> = {
  dark: "#141210",
  light: "#f6f3ec",
};

export function isValidAccent(val: unknown): val is AccentColor {
  return (
    typeof val === "string" &&
    (ACCENT_COLORS as readonly string[]).includes(val)
  );
}

export function isValidThemeMode(val: unknown): val is ThemeMode {
  return (
    typeof val === "string" &&
    (THEME_MODES as readonly string[]).includes(val)
  );
}

export function resolveThemeMode(
  mode: ThemeMode,
  prefersDark: boolean,
): ResolvedTheme {
  if (mode === "light") return "light";
  if (mode === "dark") return "dark";
  return prefersDark ? "dark" : "light";
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function readStoredAccent(
  storage?: Pick<Storage, "getItem"> | null,
): AccentColor {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof localStorage !== "undefined"
          ? localStorage
          : null;
    const saved = store?.getItem(ACCENT_STORAGE_KEY);
    if (isValidAccent(saved)) return saved;
    const legacy = store?.getItem(LEGACY_ACCENT_STORAGE_KEY);
    if (isValidAccent(legacy)) return legacy;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ACCENT;
}

export function readStoredThemeMode(
  storage?: Pick<Storage, "getItem"> | null,
): ThemeMode {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof localStorage !== "undefined"
          ? localStorage
          : null;
    const saved = store?.getItem(THEME_MODE_STORAGE_KEY);
    if (isValidThemeMode(saved)) return saved;
    const legacy = store?.getItem(LEGACY_THEME_MODE_STORAGE_KEY);
    if (isValidThemeMode(legacy)) return legacy;
  } catch {
    // ignore storage errors
  }
  return "system";
}

export function applyDocumentTheme(
  resolved: ResolvedTheme,
  accent: AccentColor,
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-accent", accent);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", THEME_COLOR_BY_RESOLVED[resolved]);
  }
}
