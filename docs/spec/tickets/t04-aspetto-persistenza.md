# Ticket T04 · Aspetto: stato, persistenza, `useAppearance()`, via l'enum degli accenti

**Fase**: 1 · **Stato**: fatto — `d8220e7` · **Chi**: pi
**Dipende da**: T03 · **Decisioni**: D4, D9

## Obiettivo

Far vivere l'aspetto (D4, D9): `ThemeProvider` applica il motore di T03 al documento, lo stato vive
sul server (`user.appearance`) con specchio in `localStorage` letto prima del primo paint, l'enum dei
6 accenti sparisce da shared/plugin/server, e il client espone `useAppearance()` per il pannello (T05).

## Perimetro file

`shared/src/apps.ts` (`ACCENT_COLORS`, `AccentColor`), `shared/src/pluginValidation.ts`, i 7
`plugins/*/web/manifest.ts` (riga `accent:`), `plugins/*/capabilities.ts` se citano l'accento,
`server/src/core/auth/createAuth.ts` (+ schema DB) e i tipi utente, `web/src/core/auth/AuthContext.tsx`,
`web/src/core/theme/themeMode.ts`, `web/src/core/theme/ThemeProvider.tsx`,
`web/src/core/theme/__tests__/themeMode.test.ts`, `web/index.html` (script inline), `web/src/core/theme/index.ts`,
`web/src/core/i18n/strings.it.ts` solo per chiavi morte dei 6 nomi accento.

## Passi

1. **Enum via**: togli `ACCENT_COLORS`/`AccentColor` da shared; togli la validazione di `accent` in
   `pluginValidation.ts` e il campo `accent` dai 7 manifest web (`FrontendAppManifest` perde `accent`).
   Cerca tutti gli usi (`rg "ACCENT_COLORS|AccentColor|data-accent|accent:"`) e sistemali.
2. **Server**: aggiungi a better-auth `user.additionalFields` un campo `appearance` (string JSON o
   campi separati: decidi tu, ma il DTO utente espone `appearance: { bgStop, hue, mono, systemOn,
   lightStop, darkStop } | null`). `accentColor` resta in lettura (legacy): conversione
   `hue` ← `accentColor` (fuego 355, green 150, yellow 45, blue 215, purple 272, red 355) quando
   `appearance` è null. Migrazione dati: se preferisci, una migration una-tantum che scrive
   `appearance` derivato da `accentColor`; in ogni caso un utente senza nulla ha
   `{ bgStop: 0, hue: 355, mono: false, systemOn: true, lightStop: 0, darkStop: 5 }`.
3. **Client stato**: `useAppearance()` (in `ThemeProvider` o in `appearance.ts`), forma:
   ```ts
   { appearance: Appearance; setBgStop(n:number):void; setHue(n:number):void;
     setMono(b:boolean):void; setSystemOn(b:boolean):void; reset():void; }
   ```
   Applica i token dal motore (variabili CSS su `document.documentElement`), aggiorna
   `<meta name="theme-color">` e `color-scheme`, salva con debounce sul server
   (`authClient.updateUser({ appearance })`) e **subito** nello specchio `localStorage
   "fuegolab:appearance"`. Con `systemOn` e `matchMedia('(prefers-color-scheme: dark)')`: usa
   `lightStop`/`darkStop` secondo l'OS e reagisci al cambio.
4. **Primo paint**: script inline in `web/index.html` che legge lo specchio e scrive su
   `documentElement` solo le variabili critiche (`--bg-canvas`, `--bg-surface`, testo, accento) prima
   del bundle, così non c'è flash. Non duplicare il motore: lo script inline è minimale e ha un test
   che lo confronta con `surfaceTokens` per gli stop (o accetta un primo paint neutro documentato).
5. **Migrazione locale**: `readStoredThemeMode` (light/dark/system) e `fuegolab:accent` legacy →
   `appearance`; poi quelle chiavi si smettono di scrivere. `themeMode.test.ts` si riscrive su
   `appearance`.
6. **`ThemeProvider`**: niente più attributo `data-accent`/`data-theme`; espone il contesto con
   `useAppearance()`; `LauncherPage` (T10) e `SettingsDialog` (T05) lo consumeranno.

## Criterio di accettazione

- `bun run typecheck`, `bun test`, `bun run build:web` verdi.
- `rg "data-accent|ACCENT_COLORS|accentColor" web/src plugins/*/web shared/src` → solo la lettura
  legacy nel server e nella migrazione (nessun uso UI).
- Cambiando `appearance` da un secondo device e ricaricando, l'aspetto è lo stesso (server = fonte).
- Con `localStorage` svuotato e rete lenta, il primo paint non mostra il tema chiaro su un utente
  scuro (specchio letto inline).
- `theme-color` cambia col lato dello spettro.
