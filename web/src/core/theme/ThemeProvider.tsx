import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ACCENT_COLORS, type AccentColor } from "@personal-os/shared/apps";
import { useAuth } from "@/core/auth/AuthContext";

const STORAGE_KEY = "personal-os:accent";

interface ThemeContextValue {
  accent: AccentColor;
  setAccent: (accent: AccentColor) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isValidAccent(val: unknown): val is AccentColor {
  return (
    typeof val === "string" &&
    (ACCENT_COLORS as readonly string[]).includes(val)
  );
}

function readInitialAccent(): AccentColor {
  let accent: AccentColor = "green";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isValidAccent(saved)) accent = saved;
  } catch {
    // ignore storage errors
  }
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-accent", accent);
  }
  return accent;
}

// Applica subito prima del primo render React per evitare flash
const INITIAL_ACCENT = readInitialAccent();

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, updateAccentPreference } = useAuth();
  const [accent, setAccentState] = useState<AccentColor>(INITIAL_ACCENT);

  useEffect(() => {
    if (user?.accentColor && isValidAccent(user.accentColor)) {
      setAccentState(user.accentColor);
      try {
        localStorage.setItem(STORAGE_KEY, user.accentColor);
      } catch {
        // ignore storage errors
      }
    }
  }, [user?.id, user?.accentColor]);

  useEffect(() => {
    document.documentElement.setAttribute("data-accent", accent);
  }, [accent]);

  const setAccent = useCallback(
    (next: AccentColor) => {
      setAccentState(next);
      document.documentElement.setAttribute("data-accent", next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      if (user) {
        void updateAccentPreference(next);
      }
    },
    [user, updateAccentPreference],
  );

  return (
    <ThemeContext.Provider value={{ accent, setAccent }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme deve essere usato dentro ThemeProvider");
  return ctx;
}
