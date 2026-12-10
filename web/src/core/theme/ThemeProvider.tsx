import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { AccentColor } from "@personal-os/shared/apps";
import { useAuth } from "@/core/auth/AuthContext";
import {
  ACCENT_STORAGE_KEY,
  applyDocumentTheme,
  getSystemPrefersDark,
  isValidAccent,
  readStoredAccent,
  readStoredThemeMode,
  resolveThemeMode,
  THEME_MODE_STORAGE_KEY,
  type ResolvedTheme,
  type ThemeMode,
} from "./themeMode";

interface ThemeContextValue {
  accent: AccentColor;
  setAccent: (accent: AccentColor) => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  resolvedTheme: ResolvedTheme;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function initThemeBeforeRender(): {
  accent: AccentColor;
  themeMode: ThemeMode;
  prefersDark: boolean;
} {
  const accent = readStoredAccent();
  const themeMode = readStoredThemeMode();
  const prefersDark = getSystemPrefersDark();
  applyDocumentTheme(resolveThemeMode(themeMode, prefersDark), accent);
  return { accent, themeMode, prefersDark };
}

// Applica subito prima del primo render React per evitare flash
const INITIAL = initThemeBeforeRender();

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, updateAccentPreference } = useAuth();
  const [accent, setAccentState] = useState<AccentColor>(INITIAL.accent);
  const [themeMode, setThemeModeState] = useState<ThemeMode>(INITIAL.themeMode);
  const [prefersDark, setPrefersDark] = useState<boolean>(INITIAL.prefersDark);

  const resolvedTheme = resolveThemeMode(themeMode, prefersDark);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setPrefersDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (user?.accentColor && isValidAccent(user.accentColor)) {
      setAccentState(user.accentColor);
      try {
        localStorage.setItem(ACCENT_STORAGE_KEY, user.accentColor);
      } catch {
        // ignore storage errors
      }
    }
  }, [user?.id, user?.accentColor]);

  useEffect(() => {
    applyDocumentTheme(resolvedTheme, accent);
  }, [resolvedTheme, accent]);

  const setAccent = useCallback(
    (next: AccentColor) => {
      setAccentState(next);
      applyDocumentTheme(resolveThemeMode(themeMode, prefersDark), next);
      try {
        localStorage.setItem(ACCENT_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      if (user) {
        void updateAccentPreference(next);
      }
    },
    [user, updateAccentPreference, themeMode, prefersDark],
  );

  const setThemeMode = useCallback(
    (next: ThemeMode) => {
      setThemeModeState(next);
      applyDocumentTheme(resolveThemeMode(next, prefersDark), accent);
      try {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
    },
    [prefersDark, accent],
  );

  return (
    <ThemeContext.Provider
      value={{ accent, setAccent, themeMode, setThemeMode, resolvedTheme }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
