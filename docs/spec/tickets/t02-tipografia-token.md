# Ticket T02 · Tipografia — tre famiglie e 9 ruoli

**Fase**: 1 · **Stato**: fatto — `444a061` · **Chi**: pi
**Dipende da**: T01 (DESIGN.md) · **Decisioni**: D1, D2

## Obiettivo

Portare il prodotto da «una famiglia (JetBrains Mono) e 6 ruoli» a **tre famiglie self-hosted** e
**9 ruoli chiusi** (D1, D2), senza rompere nulla di ciò che oggi funziona (test, build, widget).

## Perimetro file

`web/package.json` (+ lockfile), `web/src/main.tsx` (o dove si importano i font), `web/index.html`,
`web/src/core/theme/tokens.css` (blocco `@theme`: famiglie e ruoli), `web/src/core/theme/openui-bridge.css`
solo se generato da T17 (non toccarlo qui: lo rigenera T17; ma se `--font-sans` cambia, i widget
ereditano la nuova variabile e va verificato il test di `unaSolaFamiglia` in T05), `scripts/gen-openui-theme.ts`
no. Non toccare componenti.

## Passi

1. Dipendenze: `@fontsource-variable/inter`, `@fontsource-variable/newsreader` (importa solo i subset
   necessari — `latin`, peso variabile — in un punto solo; self-hosted, nessuna CDN).
2. `tokens.css`, `@theme`:
   - `--font-serif: "Newsreader Variable", Georgia, serif;`
   - `--font-sans: "Inter Variable", system-ui, sans-serif;`
   - `--font-mono: "JetBrains Mono Variable", ui-monospace, monospace;`
3. Ruoli (registrati in `@theme`, quindi diventano `text-display`… con la famiglia incorporata):
   `--text-display` (serif 24/1.15), `--text-title` (serif 17/1.25), `--text-subtitle` (serif 19/1.3),
   `--text-reading` (serif 16.5/1.6), `--text-body` (sans 14/1.6), `--text-meta` (sans 12/1.45),
   `--text-micro` (sans 11/1.3), `--text-data` (mono 11/1.4), `--text-field` (sans 16/1.5).
   In Tailwind v4 il modo pulito è `--text-<ruolo>: <size>` + `--text-<ruolo>--font-family`,
   `--text-<ruolo>--line-height`; verifica che le utility `text-display` ecc. emettano anche
   `font-family`. Se Tailwind non lo emette, registra le famiglie come utility separate
   (`font-serif`, `font-sans`, `font-mono`) e aggiungi la coppia nei punti di uso — ma una sola via,
   documentata in `DESIGN.md` (T01).
4. `body` e il foglio base: sans per default (`var(--font-sans)`), non più mono. Aggiorna il
   commento ingannevole in testa a `@theme`.
5. `index.html`: preload/`font-display: swap` per i due nuovi woff2 se il build li emette come file
   (Vite li gestisce da solo con `@fontsource`); niente CDN.
6. Cerca i residui dove il mono era scelto a mano per «tutto» e nei prossimi ticket verranno
   spostati; qui **non** migrare le schermate: solo token e base.
7. Test unit `themeMode.test.ts` e altri che leggono i token vanno sistemati se citano le font.

## Criterio di accettazione

- `bun run typecheck`, `bun test`, `bun run build:web` verdi.
- Build: nessuna richiesta di rete verso fonts.googleapis.com (verifica sul bundle: nessun
  riferimento, due woff2 self-hosted presenti in `web/dist/assets`).
- Una schermata qualunque con `text-display` rende Newsreader, `text-body` Inter, `text-data` JetBrains
  Mono (verificabile in `bun run ui:check` una volta aggiornato in T05, o con ispezione manuale).
- `DESIGN.md` e `tokens.css` dicono la stessa cosa (nomi ruoli, famiglie).
