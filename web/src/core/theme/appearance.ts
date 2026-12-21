/**
 * Motore dell'aspetto — identità editoriale v2 (docs/spec/13-identita-editoriale-v2.md, D3/D4/D8).
 *
 * È **puro**: nessun accesso al DOM, nessuna lettura di storage. Dato `{ bgStop, hue, mono }`
 * produce tutti i token semantici; il DOM li consuma in `ThemeProvider` (T04) e lo script
 * inline di `index.html` riapplica lo specchio di questi stessi valori prima del primo paint.
 *
 * Ogni numero qui sotto è **documentato**: o viene da una decisione (D3/D4/D8), o è una costante
 * dichiarata in questo file (mischiata con lo sfondo, mai un colore «a caso» in un componente).
 */

// ── Tipi ────────────────────────────────────────────────────────────────────

export type StopTemperature = "warm" | "cold" | "neutral";

export interface BgStop {
  index: number;
  label: string;
  hex: string;
  isDark: boolean;
  /**
   * Temperatura percepita dello sfondo: adatta l'accento (D4).
   * `warm` → tinta +3°, saturazione −6%; `cold` → tinta −2°, saturazione −2%; `neutral` → nulla.
   */
  temperature: StopTemperature;
}

export interface SurfaceTokens {
  /** Fondo esterno (html, fuori dalla shell): un filo più profondo del canvas. */
  bgOuter: string;
  /** Il canvas: è l'hex dello stop scelto (D3). */
  bg: string;
  /** Superfici (card, bolla, pannello): un gradino sopra il canvas. */
  surface: string;
  /** Barre, pillole, controlli appoggiati sulla superficie. */
  elevated: string;
  /** Velo dei modali/sheet. */
  backdrop: string;
  /** Bordi hairline traslucidi (D8): base, subtle, strong. */
  border: string;
  borderSubtle: string;
  borderStrong: string;
  /** Testo: primario ≥ 7:1 su `bg`, secondario ≥ 4.5:1 su `bg` (D10, test di contrasto). */
  text: string;
  textSecondary: string;
  /** Testo spento: solo per ciò che non è critico (≥ 3:1, non obbligatorio per AA). */
  textMuted: string;
  /** Tooltip: testo invertito, derivato (non un colore nuovo). */
  inkBg: string;
  inkFg: string;
  /** Semantici di stato: tinta piena + variante `-soft` mischiata con lo sfondo. */
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  /** Ombre ambientali, due livelli (D8): a riposo e sollevato; più il foglio. */
  shadowSoft: string;
  shadowLift: string;
  shadowSheet: string;
  isDark: boolean;
  label: string;
}

export interface AccentTokens {
  /** `mix(accent, bg)` al 5% — fondo di un'azione secondaria spenta. */
  softer: string;
  /** `mix(accent, bg)` al 10% — fondo degli stati attivi secondari (tab, filtri, badge). */
  soft: string;
  /** `mix(accent, bg)` al 26% — contorno degli elementi accentati. */
  border: string;
  /** L'accento pieno: un solo elemento per schermata (D4, regola d'oro). */
  accent: string;
  /** L'accento leggibile **come testo** sullo sfondo (≥ 4.5:1 su `bg`). */
  ink: string;
  /** Ciò che sta **sopra** un riempimento d'accento (bianco o inchiostro scuro, ≥ 4.5:1). */
  on: string;
  mono: boolean;
}

/** Lo stato dell'aspetto (D9): vive sul server in `user.appearance` e in `localStorage`. */
export interface Appearance {
  bgStop: number;
  hue: number;
  mono: boolean;
  systemOn: boolean;
  lightStop: number;
  darkStop: number;
}

/** Chi non ha mai scelto (D3/D4): Alabastro, tinta 355 (rosso FuegoLAB), segui il sistema. */
export const DEFAULT_APPEARANCE: Appearance = {
  bgStop: 0,
  hue: 355,
  mono: false,
  systemOn: true,
  lightStop: 0,
  darkStop: 5,
};

// ── Colori: aritmetica pura ─────────────────────────────────────────────────

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseHex(hex: string): Rgb {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const n = Number.parseInt(full, 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

function toHex({ r, g, b }: Rgb): string {
  const part = (v: number) =>
    Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0").toUpperCase();
  return `#${part(r)}${part(g)}${part(b)}`;
}

/**
 * Miscela due colori in sRGB: `amount` è il peso di `overlay` (0 = `base`, 1 = `overlay`).
 * È la stessa aritmetica dei vecchi `color-mix` del foglio, ma calcolata una volta sola in JS
 * così il risultato è un hex che i test possono misurare.
 */
export function mix(base: string, overlay: string, amount: number): string {
  const a = parseHex(base);
  const b = parseHex(overlay);
  const t = clamp(amount, 0, 1);
  return toHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

/** RGB → HSL (h in 0..360, s/l in 0..100). */
export function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return { h, s: s * 100, l: l * 100 };
}

/** HSL → hex (h in 0..360, s/l in 0..100). */
export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 100) / 100;
  const lum = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * lum - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lum - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return toHex({
    r: (r + m) * 255,
    g: (g + m) * 255,
    b: (b + m) * 255,
  });
}

/** Luminanza relativa WCAG 2.x di un colore hex. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Rapporto di contrasto WCAG fra due colori hex (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Sposta la luminosità di `hex` (mantenendo tinta e saturazione) finché il contrasto su `bg`
 * raggiunge `min`. `direction` dice da che parte tirare: `darken` per sfondi chiari, `lighten`
 * per sfondi scuri. Il punto di arrivo esiste sempre (nero su chiaro, bianco su scuro).
 */
function ensureContrast(
  hex: string,
  bg: string,
  min: number,
  direction: "darken" | "lighten",
): string {
  if (contrastRatio(hex, bg) >= min) return hex;
  const { h, s, l } = rgbToHsl(parseHex(hex));
  const step = direction === "darken" ? -1 : 1;
  for (let next = l + step; next >= 0 && next <= 100; next += step) {
    const candidate = hslToHex(h, s, next);
    if (contrastRatio(candidate, bg) >= min) return candidate;
  }
  return direction === "darken" ? "#000000" : "#FFFFFF";
}

// ── D3: i 10 sfondi nominati ────────────────────────────────────────────────

/**
 * Asse unico 0–100 con salto di polarità a 50: gli stop 0–4 sono chiari, 5–9 scuri.
 * L'indice `bgStop` è 0..9 (lo stop *n* sta sull'asse al punto n·100/9).
 * Gli hex sono quelli di D3, misurati; la temperatura è la lettura che serve a D4.
 */
export const BG_STOPS: readonly BgStop[] = [
  { index: 0, label: "Alabastro", hex: "#FAFAFB", isDark: false, temperature: "neutral" },
  { index: 1, label: "Bianco", hex: "#FFFFFF", isDark: false, temperature: "neutral" },
  { index: 2, label: "Perla", hex: "#F2F3F5", isDark: false, temperature: "cold" },
  { index: 3, label: "Pietra", hex: "#EFECE6", isDark: false, temperature: "warm" },
  { index: 4, label: "Carta calda", hex: "#F5F1E8", isDark: false, temperature: "warm" },
  { index: 5, label: "Grafite", hex: "#1C1D21", isDark: true, temperature: "cold" },
  { index: 6, label: "Antracite", hex: "#16171A", isDark: true, temperature: "cold" },
  { index: 7, label: "Antracite caldo", hex: "#1A1816", isDark: true, temperature: "warm" },
  { index: 8, label: "Ossidiana", hex: "#111113", isDark: true, temperature: "cold" },
  { index: 9, label: "Nero profondo", hex: "#0B0C0E", isDark: true, temperature: "cold" },
];

export function bgStop(index: number): BgStop {
  const found = BG_STOPS[clamp(Math.round(index), 0, BG_STOPS.length - 1)]!;
  return found;
}

// Costanti dei materiali (D8). Non sono «colori del prodotto»: sono i due inchiostri, il velo
// e le tinte di stato, gli stessi su tutti gli stop della stessa polarità.
const INK_LIGHT = "#12141A"; // inchiostro del lato chiaro: quasi nero, appena freddo
const INK_DARK = "#FFFFFF"; // inchiostro del lato scuro: bianco pieno
const WHITE = "#FFFFFF";
const BLACK = "#000000";

/** Bordi hairline traslucidi — D8 (identici per tutti gli stop della stessa polarità). */
const BORDERS = {
  light: {
    border: "rgba(18,20,26,0.075)",
    borderSubtle: "rgba(18,20,26,0.045)",
    borderStrong: "rgba(18,20,26,0.13)",
  },
  dark: {
    border: "rgba(255,255,255,0.08)",
    borderSubtle: "rgba(255,255,255,0.045)",
    borderStrong: "rgba(255,255,255,0.16)",
  },
} as const;

/**
 * Tinte di stato. Sono le stesse famiglie di prima (verde/rosso/ambra/blu), una coppia per
 * polarità: sul lato scuro sono schiarite, su quello chiaro scurite quanto basta per leggersi.
 * La variante `-soft` non è un colore in più: è `mix(tinta, bg, 14%)`.
 */
const SEMANTICS = {
  light: { success: "#197449", danger: "#B5383E", warning: "#8E6112", info: "#2D5C96" },
  dark: { success: "#5CC48B", danger: "#E88282", warning: "#DEB354", info: "#7AAEE8" },
} as const;

/** Quota di tinta nelle varianti `-soft` dei semantici (il resto è lo sfondo). */
const SEMANTIC_SOFT_MIX = 0.14;

/**
 * Ombre ambientali senza `inset` (D8): due livelli più il foglio. Tinte con il colore del
 * canvas, non nere in chiaro. Sul lato scuro l'opacità sale perché l'ombra si vede appena.
 */
const SHADOWS = {
  light: {
    soft: "0 1px 2px rgba(15,17,22,.03), 0 10px 28px -14px rgba(15,17,22,.10)",
    lift: "0 2px 4px rgba(15,17,22,.04), 0 14px 32px -12px rgba(15,17,22,.14)",
    sheet: "0 -10px 32px -8px rgba(15,17,22,.14)",
    edge: "rgba(15,17,22,.18)",
  },
  dark: {
    soft: "0 1px 2px rgba(0,0,0,.20), 0 10px 28px -14px rgba(0,0,0,.45)",
    lift: "0 2px 4px rgba(0,0,0,.25), 0 14px 32px -12px rgba(0,0,0,.55)",
    sheet: "0 -10px 32px -8px rgba(0,0,0,.55)",
    edge: "rgba(0,0,0,.75)",
  },
} as const;

const BACKDROP = {
  light: "rgba(18,20,26,0.32)",
  dark: "rgba(6,8,12,0.62)",
} as const;

/**
 * I token di superficie di uno stop (D3, D8).
 *
 * - `surface` = 75% bianco in chiaro (una superficie quasi bianca sul canvas), 5,5% in scuro;
 *   sul bianco pieno (stop 1), dove non esiste un «più bianco», 4% verso l'inchiostro;
 * - `elevated` = 4,5% inchiostro in chiaro (un gradino *sotto* la superficie ma sopra il canvas,
 *   come le pillole sul binario), 10% bianco in scuro;
 * - `bgOuter` = 5% inchiostro in chiaro, 35% nero in scuro: solo il fondo esterno della pagina;
 * - `text` = 93% inchiostro + 7% sfondo in chiaro, 92% bianco + 8% sfondo in scuro: l'inchiostro
 *   prende la temperatura dello sfondo invece di essere lo stesso nero ovunque;
 * - `textSecondary` = `text` mischiato al 36% con lo sfondo, poi garantito ≥ 4.5:1;
 * - `textMuted` = `text` mischiato al 55% con lo sfondo, poi garantito ≥ 3:1.
 */
export function surfaceTokens(stopIndex: number): SurfaceTokens {
  const stop = bgStop(stopIndex);
  const isDark = stop.isDark;
  const bg = stop.hex;
  const ink = isDark ? INK_DARK : INK_LIGHT;

  const rawSurface = isDark ? mix(bg, WHITE, 0.055) : mix(bg, WHITE, 0.75);
  // Sul bianco pieno (stop 1) non c'è un «più bianco»: la superficie scende di 4% verso
  // l'inchiostro, così resta un gradino misurabile invece di coincidere col canvas.
  const surface =
    rawSurface === bg ? mix(bg, isDark ? WHITE : INK_LIGHT, isDark ? 0.06 : 0.04) : rawSurface;
  const elevated = isDark ? mix(bg, WHITE, 0.1) : mix(bg, INK_LIGHT, 0.045);
  const bgOuter = isDark ? mix(bg, BLACK, 0.35) : mix(bg, INK_LIGHT, 0.05);

  const text = isDark ? mix(INK_DARK, bg, 0.08) : mix(INK_LIGHT, bg, 0.07);
  const textSecondary = ensureContrast(
    mix(text, bg, 0.36),
    bg,
    4.5,
    isDark ? "lighten" : "darken",
  );
  const textMuted = ensureContrast(
    mix(text, bg, 0.55),
    bg,
    3,
    isDark ? "lighten" : "darken",
  );

  const sem = isDark ? SEMANTICS.dark : SEMANTICS.light;
  const soft = (tint: string) => mix(bg, tint, SEMANTIC_SOFT_MIX);
  const shadows = isDark ? SHADOWS.dark : SHADOWS.light;
  const borders = isDark ? BORDERS.dark : BORDERS.light;

  return {
    bgOuter,
    bg,
    surface,
    elevated,
    backdrop: isDark ? BACKDROP.dark : BACKDROP.light,
    border: borders.border,
    borderSubtle: borders.borderSubtle,
    borderStrong: borders.borderStrong,
    text,
    textSecondary,
    textMuted,
    inkBg: text,
    inkFg: bg,
    success: sem.success,
    successSoft: soft(sem.success),
    danger: sem.danger,
    dangerSoft: soft(sem.danger),
    warning: sem.warning,
    warningSoft: soft(sem.warning),
    info: sem.info,
    infoSoft: soft(sem.info),
    shadowSoft: shadows.soft,
    shadowLift: shadows.lift,
    shadowSheet: shadows.sheet,
    isDark,
    label: stop.label,
  };
}

// ── D4: accento a tinta ─────────────────────────────────────────────────────

/**
 * Base dell'accento prima dell'adattamento: saturazione 58% in entrambe le polarità,
 * luminosità 44% in chiaro (l'accento pieno deve reggere il bianco sopra) e 58% in scuro.
 */
const ACCENT_BASE = {
  light: { s: 58, l: 44 },
  dark: { s: 58, l: 58 },
} as const;

/** Adattamento della base allo sfondo (D4), in punti di tinta/saturazione/luminosità. */
const ACCENT_ADAPT = {
  warm: { hue: 3, sat: -6 },
  cold: { hue: -2, sat: -2 },
  neutral: { hue: 0, sat: 0 },
  dark: { lum: 4, sat: 2 },
} as const;

/** Inchiostro scuro da mettere sopra un riempimento d'accento (l'alternativa al bianco). */
const ACCENT_ON_DARK = "#0B0C0E";

/** Quanto accento entra nelle tre varianti mischiate con lo sfondo (D4). */
const ACCENT_MIX = { softer: 0.05, soft: 0.1, border: 0.26 } as const;

/**
 * L'accento a tinta (D4): una tinta 0–360, adattata di poco allo sfondo, mischiata con lo
 * sfondo per la scala soft. Puro e totale su ogni tinta.
 *
 * - `accent` = `hsl(hue + Δtinta, s + Δsat, l + Δlum)` (Δ secondo temperatura e polarità);
 * - `ink` = la stessa tinta con la luminosità spostata finché il contrasto su `bg` è ≥ 4.5:1
 *   (è l'accento usato **come testo**: tab attivi, filtri, badge);
 * - `on` = bianco o inchiostro scuro, il più leggibile dei due, garantito ≥ 4.5:1 su `accent`;
 * - `mono` = l'accento è l'inchiostro dello sfondo (`text`), `on` è lo sfondo.
 */
export function accentTokens(hue: number, surf: SurfaceTokens, mono = false): AccentTokens {
  if (mono) {
    const ink = surf.text;
    return {
      softer: mix(surf.bg, ink, ACCENT_MIX.softer),
      soft: mix(surf.bg, ink, ACCENT_MIX.soft),
      border: mix(surf.bg, ink, ACCENT_MIX.border),
      accent: ink,
      ink,
      on: surf.bg,
      mono: true,
    };
  }

  const stop = BG_STOPS.find((s) => s.hex === surf.bg);
  const temperature = stop?.temperature ?? "neutral";
  const adapt = ACCENT_ADAPT[temperature];
  const base = surf.isDark ? ACCENT_BASE.dark : ACCENT_BASE.light;

  const h = ((hue + adapt.hue) % 360 + 360) % 360;
  const s = clamp(
    base.s + adapt.sat + (surf.isDark ? ACCENT_ADAPT.dark.sat : 0),
    0,
    100,
  );
  const l = clamp(base.l + (surf.isDark ? ACCENT_ADAPT.dark.lum : 0), 0, 100);

  const accent = hslToHex(h, s, l);
  const ink = ensureContrast(accent, surf.bg, 4.5, surf.isDark ? "lighten" : "darken");

  // Fra bianco e nero pieno uno dei due supera sempre 4.58:1 su qualunque tinta. L'inchiostro
  // scuro del prodotto è quasi nero (#0B0C0E) e si usa quando basta; vicino alla luminanza
  // critica (~0.18) si scende al nero pieno, altrimenti il caso limite resterebbe sotto 4.5.
  const candidates = [WHITE, ACCENT_ON_DARK, BLACK];
  let on = candidates[0]!;
  for (const candidate of candidates) {
    if (contrastRatio(candidate, accent) > contrastRatio(on, accent)) on = candidate;
  }

  return {
    softer: mix(surf.bg, accent, ACCENT_MIX.softer),
    soft: mix(surf.bg, accent, ACCENT_MIX.soft),
    border: mix(surf.bg, accent, ACCENT_MIX.border),
    accent,
    ink,
    on,
    mono: false,
  };
}

// ── D9: aspetto → stop → variabili CSS ──────────────────────────────────────

/** Normalizza un numero di stop; `NaN`/fuori range ricadono sul default. */
export function normalizeStop(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? Math.round(value) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return clamp(n, 0, BG_STOPS.length - 1);
}

/** Lo stop effettivo: con «Segui il sistema» decide l'OS fra `lightStop` e `darkStop`. */
export function resolveStop(appearance: Appearance, prefersDark: boolean): number {
  const light = normalizeStop(appearance.lightStop, DEFAULT_APPEARANCE.lightStop);
  const dark = normalizeStop(appearance.darkStop, DEFAULT_APPEARANCE.darkStop);
  if (appearance.systemOn) return prefersDark ? dark : light;
  return normalizeStop(appearance.bgStop, DEFAULT_APPEARANCE.bgStop);
}

/** Tutte le variabili CSS che il motore scrive inline su `<html>` (D9, T04). */
export function appearanceCssVars(
  stopIndex: number,
  hue: number,
  mono: boolean,
): Record<string, string> {
  const surf = surfaceTokens(stopIndex);
  const acc = accentTokens(hue, surf, mono);
  const shadows = surf.isDark ? SHADOWS.dark : SHADOWS.light;
  return {
    "--bg-outer": surf.bgOuter,
    "--bg-canvas": surf.bg,
    "--bg-surface": surf.surface,
    "--bg-elevated": surf.elevated,
    "--bg-backdrop": surf.backdrop,
    "--bg-sidebar": surf.surface,
    "--border": surf.border,
    "--border-subtle": surf.borderSubtle,
    "--border-strong": surf.borderStrong,
    "--text-primary": surf.text,
    "--text-secondary": surf.textSecondary,
    "--text-muted": surf.textMuted,
    "--bg-tooltip": surf.inkBg,
    "--text-tooltip": surf.inkFg,
    "--success": surf.success,
    "--success-soft": surf.successSoft,
    "--danger": surf.danger,
    "--danger-soft": surf.dangerSoft,
    "--warning": surf.warning,
    "--warning-soft": surf.warningSoft,
    "--info": surf.info,
    "--info-soft": surf.infoSoft,
    "--accent-softer": acc.softer,
    "--accent-soft": acc.soft,
    "--accent-border": acc.border,
    "--accent": acc.accent,
    "--accent-ink": acc.ink,
    "--accent-on": acc.on,
    "--shadow-soft": surf.shadowSoft,
    "--shadow-lift": surf.shadowLift,
    "--shadow-sheet": surf.shadowSheet,
    "--shadow-sidebar": `0 0 0 1px ${surf.borderSubtle}, 16px 0 34px -22px ${shadows.edge}`,
    "--shadow-panel": `0 0 0 1px ${surf.borderSubtle}, -16px 0 34px -22px ${shadows.edge}`,
    "--panel-shadow": surf.shadowSheet,
    "--panel-ring": surf.borderSubtle,
    "--ui-bar-shadow": surf.shadowSoft,
    "--ui-bottom-shadow": surf.shadowSheet,
    "color-scheme": surf.isDark ? "dark" : "light",
  };
}

/** Variabili CSS dell'aspetto risolto secondo l'OS. */
export function appearanceToCssVars(
  appearance: Appearance,
  prefersDark: boolean,
): Record<string, string> {
  const stop = resolveStop(appearance, prefersDark);
  return appearanceCssVars(stop, appearance.hue, appearance.mono);
}

/**
 * Le variabili CSS dell'aspetto per **entrambe** le polarità: è ciò che `ThemeProvider`
 * specchia in `localStorage` (`fuegolab:appearance-tokens`). Così lo script inline di
 * `index.html` sceglie il lato giusto con `prefers-color-scheme` senza duplicare il motore.
 */
export interface AppearanceMirror {
  light: Record<string, string>;
  dark: Record<string, string>;
}

export function appearanceMirror(appearance: Appearance): AppearanceMirror {
  return {
    light: appearanceToCssVars(appearance, false),
    dark: appearanceToCssVars(appearance, true),
  };
}
