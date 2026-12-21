/**
 * Persistenza e migrazione dell'aspetto (D9).
 *
 * Lo stato è uno solo: `Appearance` (vedi `appearance.ts`). Vive **sul server**
 * (`user.appearance`, JSON) ed è specchiato in `localStorage` alla chiave `fuegolab:appearance`
 * — lo specchio lo legge anche lo script inline di `index.html`, prima del bundle, così non
 * c'è flash fra il primo paint e il tema dell'utente.
 *
 * Le chiavi storiche (`fuegolab:theme-mode`, `fuegolab:accent`, `personal-os:*`) si leggono
 * **una volta** per migrare; da qui in poi non si scrivono più. Il file tiene il nome
 * `themeMode.ts` perché è il modulo di stato del tema: i *tre modi* non esistono più (D3).
 */
import {
  DEFAULT_APPEARANCE,
  normalizeStop,
  type Appearance,
  type AppearanceMirror,
} from "./appearance";

/** Specchio locale dell'aspetto + lo stesso specchio già risolto in variabili CSS. */
export const APPEARANCE_STORAGE_KEY = "fuegolab:appearance";
export const APPEARANCE_TOKENS_STORAGE_KEY = "fuegolab:appearance-tokens";
/** Chiavi storiche: si leggono solo per migrare (D3, D4). */
export const LEGACY_THEME_MODE_STORAGE_KEY = "fuegolab:theme-mode";
export const LEGACY_ACCENT_STORAGE_KEY = "fuegolab:accent";
/** Chiavi del brand precedente: stesso ruolo, ancora più vecchie. */
export const LEGACY_BRAND_THEME_MODE_STORAGE_KEY = "personal-os:theme-mode";
export const LEGACY_BRAND_ACCENT_STORAGE_KEY = "personal-os:accent";

/**
 * Gli id dei 6 accenti storici → tinta in gradi (D4): è la **migrazione una tantum**, non
 * un'enumerazione viva. `fuego` e `red` erano due rossi dello stesso marchio: stessa tinta.
 */
export const LEGACY_ACCENT_HUE: Readonly<Record<string, number>> = {
  fuego: 355,
  red: 355,
  green: 150,
  yellow: 45,
  blue: 215,
  purple: 272,
};

/** I sei id storici con la loro tinta, per il selettore legacy del Launcher (T10 lo rimuove). */
export const LEGACY_ACCENTS: ReadonlyArray<{ id: string; hue: number }> = [
  { id: "fuego", hue: 355 },
  { id: "red", hue: 355 },
  { id: "yellow", hue: 45 },
  { id: "green", hue: 150 },
  { id: "blue", hue: 215 },
  { id: "purple", hue: 272 },
];

export type ResolvedTheme = "light" | "dark";
/** I tre modi non esistono più: vive solo come derivazione per il selettore legacy. */
export type ThemeMode = "system" | "light" | "dark";

/** `true` se il valore è un aspetto ben formato (tutti i campi presenti e nei range). */
export function isValidAppearance(value: unknown): value is Appearance {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const stop = (n: unknown) =>
    typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 9;
  return (
    stop(v.bgStop) &&
    stop(v.lightStop) &&
    stop(v.darkStop) &&
    typeof v.hue === "number" &&
    Number.isFinite(v.hue) &&
    v.hue >= 0 &&
    v.hue < 360 &&
    typeof v.mono === "boolean" &&
    typeof v.systemOn === "boolean"
  );
}

/** Normalizza un oggetto qualunque in un `Appearance` valido, o `null` se non lo è. */
export function parseAppearance(raw: unknown): Appearance | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isValidAppearance(value)) return null;
  return {
    bgStop: normalizeStop(value.bgStop, DEFAULT_APPEARANCE.bgStop),
    hue: Math.round(value.hue) % 360,
    mono: value.mono,
    systemOn: value.systemOn,
    lightStop: normalizeStop(value.lightStop, DEFAULT_APPEARANCE.lightStop),
    darkStop: normalizeStop(value.darkStop, DEFAULT_APPEARANCE.darkStop),
  };
}

export function serializeAppearance(appearance: Appearance): string {
  return JSON.stringify(appearance);
}

/** Tinta di un id storico d'accento (`fuego` → 355); default 355 se sconosciuto. */
export function hueFromLegacyAccent(accent: unknown): number {
  if (typeof accent !== "string") return DEFAULT_APPEARANCE.hue;
  return LEGACY_ACCENT_HUE[accent] ?? DEFAULT_APPEARANCE.hue;
}

/**
 * L'aspetto ricostruito dalle chiavi storiche (D3/D4): `theme-mode` diceva chiaro/scuro/sistema,
 * `accent` diceva l'id di uno dei 6 accenti. `light` → Alabastro (0), `dark` → Grafite (5),
 * `system` → «Segui il sistema» acceso.
 */
export function appearanceFromLegacy(
  mode: unknown,
  accent: unknown,
): Appearance {
  const hue = hueFromLegacyAccent(accent);
  if (mode === "light") {
    return { ...DEFAULT_APPEARANCE, hue, bgStop: 0, systemOn: false, lightStop: 0 };
  }
  if (mode === "dark") {
    return { ...DEFAULT_APPEARANCE, hue, bgStop: 5, systemOn: false, darkStop: 5 };
  }
  return { ...DEFAULT_APPEARANCE, hue, systemOn: true };
}

function getItem(store: Pick<Storage, "getItem"> | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/**
 * Legge lo specchio locale; se manca (o è corrotto) prova le chiavi storiche e **riscrive** lo
 * specchio nel formato nuovo. Non lancia mai: storage bloccato = default.
 */
export function readStoredAppearance(
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): Appearance {
  const store =
    storage !== undefined
      ? storage
      : typeof localStorage !== "undefined"
        ? localStorage
        : null;

  const direct = parseAppearance(getItem(store, APPEARANCE_STORAGE_KEY));
  if (direct) return direct;

  const mode =
    getItem(store, LEGACY_THEME_MODE_STORAGE_KEY) ??
    getItem(store, LEGACY_BRAND_THEME_MODE_STORAGE_KEY);
  const accent =
    getItem(store, LEGACY_ACCENT_STORAGE_KEY) ??
    getItem(store, LEGACY_BRAND_ACCENT_STORAGE_KEY);
  if (mode !== null || accent !== null) {
    const migrated = appearanceFromLegacy(mode, accent);
    try {
      store?.setItem(APPEARANCE_STORAGE_KEY, serializeAppearance(migrated));
    } catch {
      // storage bloccato: la migrazione resta in memoria
    }
    return migrated;
  }
  return DEFAULT_APPEARANCE;
}

/**
 * Scrive lo specchio locale: l'aspetto **e** le variabili CSS già risolte (per entrambe le
 * polarità). Lo script inline di `index.html` riapplica quelle variabili prima del bundle,
 * senza duplicare il motore.
 */
export function writeStoredAppearance(
  appearance: Appearance,
  mirror?: AppearanceMirror,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const store =
    storage !== undefined
      ? storage
      : typeof localStorage !== "undefined"
        ? localStorage
        : null;
  try {
    store?.setItem(APPEARANCE_STORAGE_KEY, serializeAppearance(appearance));
    if (mirror) {
      store?.setItem(APPEARANCE_TOKENS_STORAGE_KEY, JSON.stringify(mirror));
    }
  } catch {
    // storage pieno/bloccato: lo stato in memoria resta valido
  }
}

/** Il contrario di `resolveStop` — solo per il selettore legacy del Launcher (T10). */
export function themeModeOf(appearance: Appearance): ThemeMode {
  if (appearance.systemOn) return "system";
  return appearance.bgStop >= 5 ? "dark" : "light";
}

/** L'id storico con la tinta più vicina (usato solo dal selettore legacy del Launcher). */
export function legacyAccentOf(appearance: Appearance): string {
  let best = LEGACY_ACCENTS[0]!;
  let bestDistance = Infinity;
  for (const candidate of LEGACY_ACCENTS) {
    const raw = Math.abs(candidate.hue - appearance.hue);
    const distance = Math.min(raw, 360 - raw);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best.id;
}
