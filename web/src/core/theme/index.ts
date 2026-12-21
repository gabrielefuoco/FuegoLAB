/**
 * Superficie pubblica del tema: il motore puro (`appearance.ts`), lo stato e la persistenza
 * (`themeMode.ts`), i provider e gli hook (`ThemeProvider.tsx`).
 *
 * Chi disegna legge i **token CSS**; chi cambia l'aspetto usa `useAppearance()`.
 */
export * from "./appearance";
export * from "./themeMode";
export { ThemeProvider, useAppearance, useTheme } from "./ThemeProvider";
export type { AppearanceContextValue } from "./ThemeProvider";
