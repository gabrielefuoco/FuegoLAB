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
  readStoredAppearance,
  writeStoredAppearance,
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

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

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
  /** Ultimo stato committato: due setter nello stesso evento si compongono invece di
      sovrascriversi con la closure stantia del render precedente. */
  const appearanceRef = useRef<Appearance>(INITIAL_APPEARANCE);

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
    appearanceRef.current = appearance;
    applyAppearance(appearance, prefersDark);
  }, [appearance, prefersDark]);

  // Cleanup del debounce allo smontaggio: nessun PUT dopo.
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  const commit = useCallback(
    (patch: Partial<Appearance>) => {
      const next = { ...appearanceRef.current, ...patch };
      appearanceRef.current = next;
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
      setBgStop: (n) => commit({ bgStop: normalizeStop(n, 0) }),
      setHue: (hue) =>
        commit({
          hue: ((Math.round(hue) % 360) + 360) % 360,
        }),
      setMono: (mono) => commit({ mono }),
      setSystemOn: (systemOn) => commit({ systemOn }),
      setLightStop: (n) => commit({ lightStop: normalizeStop(n, 0) }),
      setDarkStop: (n) => commit({ darkStop: normalizeStop(n, 5) }),
      reset: () => commit({ ...DEFAULT_APPEARANCE }),
    };
  }, [appearance, prefersDark, commit]);

  return (
    <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
  );
}

/** L'aspetto (D9): stato e setters. È l'unica sorgente per chi disegna o cambia l'aspetto. */
export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (!ctx) throw new Error("useAppearance deve essere usato dentro ThemeProvider");
  return ctx;
}
