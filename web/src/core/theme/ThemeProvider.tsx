import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/core/auth/AuthContext";
import {
  appearanceMirror,
  bgStop,
  DEFAULT_APPEARANCE,
  normalizeStop,
  resolveStop,
  type Appearance,
  type BgStop,
} from "./appearance";
import {
  LEGACY_ACCENT_HUE,
  legacyAccentOf,
  readStoredAppearance,
  themeModeOf,
  writeStoredAppearance,
  type ResolvedTheme,
  type ThemeMode,
} from "./themeMode";

/** Il contratto nuovo (D9): stato dell'aspetto + i suoi setters. */
export interface AppearanceContextValue {
  appearance: Appearance;
  /** Lo stop effettivamente disegnato (con «Segui il sistema» lo decide l'OS). */
  stop: BgStop;
  setBgStop: (stop: number) => void;
  setHue: (hue: number) => void;
  setMono: (mono: boolean) => void;
  setSystemOn: (on: boolean) => void;
  setLightStop: (stop: number) => void;
  setDarkStop: (stop: number) => void;
  reset: () => void;
}

/**
 * Il contratto **storico** (`useTheme`), tenuto in piedi finché Launcher e superficie widget
 * non passano a `useAppearance()` (T05/T10). Non è una seconda fonte: è una proiezione di
 * `Appearance` sui tre modi e sui 6 id d'accento che quei due file ancora leggono.
 */
interface LegacyThemeContextValue {
  accent: string;
  setAccent: (accent: string) => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  resolvedTheme: ResolvedTheme;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);
const LegacyThemeContext = createContext<LegacyThemeContextValue | null>(null);

function prefersDarkNow(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Applica l'aspetto al documento: scrive **tutte** le variabili che il motore produce inline su
 * `<html>`, aggiorna `theme-color` (barra PWA = lato dello spettro in cui si sta) e riscrive lo
 * specchio locale (`fuegolab:appearance` + le variabili già risolte, per lo script inline).
 */
function applyAppearance(appearance: Appearance, prefersDark: boolean): void {
  const mirror = appearanceMirror(appearance);
  writeStoredAppearance(appearance, mirror);
  if (typeof document === "undefined") return;
  const vars = prefersDark ? mirror.dark : mirror.light;
  const root = document.documentElement;
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.removeAttribute("media");
    meta.setAttribute("content", vars["--bg-canvas"] ?? "");
  }
}

// Applica subito prima del primo render React: nessun flash fra bundle e primo paint.
const INITIAL_APPEARANCE = readStoredAppearance();
const INITIAL_PREFERS_DARK = prefersDarkNow();
applyAppearance(INITIAL_APPEARANCE, INITIAL_PREFERS_DARK);

/** Quanto si aspetta prima di mandare al server (ms): il drag del cursore non fa 60 PUT. */
const SERVER_SAVE_DEBOUNCE = 400;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, updateAppearancePreference } = useAuth();
  const [appearance, setAppearanceState] = useState<Appearance>(INITIAL_APPEARANCE);
  const [prefersDark, setPrefersDark] = useState<boolean>(INITIAL_PREFERS_DARK);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // L'OS cambia polarità: con «Segui il sistema» acceso lo stop segue, altrimenti nulla.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setPrefersDark(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Il server è la fonte (D9): quando arriva l'aspetto dell'utente, si adotta.
  useEffect(() => {
    if (!user?.appearance) return;
    setAppearanceState(user.appearance);
  }, [user?.id, user?.appearance]);

  // Ogni cambio riscrive le variabili (e lo specchio locale) subito.
  useEffect(() => {
    applyAppearance(appearance, prefersDark);
  }, [appearance, prefersDark]);

  // Cleanup del debounce allo smontaggio: nessun PUT dopo.
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  const commit = useCallback(
    (next: Appearance) => {
      setAppearanceState(next);
      applyAppearance(next, prefersDark);
      if (user) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          saveTimer.current = null;
          void updateAppearancePreference(next);
        }, SERVER_SAVE_DEBOUNCE);
      }
    },
    [prefersDark, user, updateAppearancePreference],
  );

  const value = useMemo<AppearanceContextValue>(() => {
    const stopIndex = resolveStop(appearance, prefersDark);
    return {
      appearance,
      stop: bgStop(stopIndex),
      setBgStop: (n) => commit({ ...appearance, bgStop: normalizeStop(n, 0) }),
      setHue: (hue) =>
        commit({
          ...appearance,
          hue: ((Math.round(hue) % 360) + 360) % 360,
        }),
      setMono: (mono) => commit({ ...appearance, mono }),
      setSystemOn: (systemOn) => commit({ ...appearance, systemOn }),
      setLightStop: (n) =>
        commit({ ...appearance, lightStop: normalizeStop(n, 0) }),
      setDarkStop: (n) =>
        commit({ ...appearance, darkStop: normalizeStop(n, 5) }),
      reset: () => commit({ ...DEFAULT_APPEARANCE }),
    };
  }, [appearance, prefersDark, commit]);

  const legacyValue = useMemo<LegacyThemeContextValue>(() => {
    const resolvedTheme: ResolvedTheme = prefersDark ? "dark" : "light";
    const isDark = bgStop(resolveStop(appearance, prefersDark)).isDark;
    return {
      accent: legacyAccentOf(appearance),
      setAccent: (accent) =>
        commit({
          ...appearance,
          hue: hueFromLegacyAccentSafe(accent),
          mono: false,
        }),
      themeMode: themeModeOf(appearance),
      setThemeMode: (mode) => {
        if (mode === "system") {
          commit({ ...appearance, systemOn: true });
          return;
        }
        if (mode === "light") {
          commit({
            ...appearance,
            systemOn: false,
            bgStop: appearance.lightStop < 5 ? appearance.lightStop : 0,
          });
          return;
        }
        commit({
          ...appearance,
          systemOn: false,
          bgStop: appearance.darkStop >= 5 ? appearance.darkStop : 5,
        });
      },
      resolvedTheme: isDark ? "dark" : resolvedTheme,
    };
  }, [appearance, prefersDark, commit]);

  return (
    <LegacyThemeContext.Provider value={legacyValue}>
      <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
    </LegacyThemeContext.Provider>
  );
}

/** Tinta di un id storico d'accento: la mappa vive in `themeMode.ts` (migrazione una tantum). */
function hueFromLegacyAccentSafe(accent: string): number {
  return LEGACY_ACCENT_HUE[accent] ?? DEFAULT_APPEARANCE.hue;
}

/** L'aspetto (D9): è questo che il pannello Aspetto (T05) e il Launcher (T10) consumeranno. */
export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (!ctx) throw new Error("useAppearance deve essere usato dentro ThemeProvider");
  return ctx;
}

/** @deprecated Usa `useAppearance()`. Resta per Launcher e widget fino a T05/T10. */
export function useTheme(): LegacyThemeContextValue {
  const ctx = useContext(LegacyThemeContext);
  if (!ctx) throw new Error("useTheme deve essere usato dentro ThemeProvider");
  return ctx;
}
