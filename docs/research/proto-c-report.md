# Report Prototipo C — «Strumento»

## 1. Cosa è stato fatto (`web/src/prototype/variantC/`)
- `VariantLauncher`: barra comandi da `36px`, striscia KPI (`Le tue app`, `Letti`, `Da leggere`, `Ø Voto`), indice tabellare delle app (`01`, `02` con telemetria mono) e tabella agenti (`AG-01`..`AG-03`), senza griglie di card.
- `VariantBooks`: split asimmetrico desktop (`44%` console chat+HITL / `56%` tabella libreria) e switch `Libreria | Chat` su mobile (`390×844` verificato senza overflow).
  - Barra superiore con conteggi live (`Letti`, `Da leggere`, `Ø Voto`), ricerca, ordinamento (`Recenti`/`Voto`) e chip di filtro voto sempre visibili con conteggio per fascia.
  - Tabella a righe compatte da `32px` (`h-8`), quadratino copertina `18×18px` con iniziale (2 titoli su 10 senza copertina a bordo tratteggiato), ispettore fisso in basso per titolo completo e note.
  - Console sinistra: log `USER`/`LIBRAIO`, `<Markdown>` (lista, tabella GFM, formula KaTeX `$$...$$`, codice inline) e card HITL interattiva (switch `Letto`/`Da leggere`, stepper `1–10`, data, nota, `Conferma`/`Scarta` con aggiornamento live dei conteggi e collasso a ricevuta).
- Stringhe esclusivamente da `web/src/core/i18n/strings.it.ts` (`t()`), dati da `web/src/prototype/fixtures.ts`, nessuna nuova dipendenza né animazione.

## 2. Scelte tipografiche
- Sans di sistema denso (`12px` corpo, `11px` metadati, `font-feature-settings` attivo) con raggi minimi (`2px`) e hairline `1px` da `tokens.css`.
- Monospace tabellare (`ui-monospace`, `font-variant-numeric: tabular-nums`) su tutti i numeri: indici riga, anni, voti (`9/10`), date ISO (`YYYY-MM-DD`), conteggi chip, KPI e cella anno nella tabella Markdown.

## 3. Deviazioni dalla direzione e motivazioni
- Aggiunto il tab `"Tutti"` (`10`) accanto a `"Letti"`/`"Da leggere"` (predefinito su `"Tutti"`) per mostrare subito tutte e 10 le righe (voti misti, senza voto, 2 senza copertina e titoli lunghi) invece di limitare la vista iniziale a 7 righe.
- Aggiunto un ispettore compatto a piè tabella per leggere note e titoli lunghi troncati senza rompere l'altezza fissa di `32px` per riga.
- Su mobile (`< lg`) Chat e Libreria usano tab dedicate anziché split verticale per preservare l'allineamento tabellare a `390px`.

## 4. Note per il master (integrazione e token)
- **Bug tema `tokens.css` / `PrototypeRoute.tsx`**: `web/index.html` imposta `data-theme="light"` su `<html>`, ma `tokens.css` definisce solo `:root` e `[data-theme="light"]` (manca `[data-theme="dark"]`), quindi `<div data-theme="dark">` in `PrototypeRoute` eredita il tema chiaro (visibile nella barra flottante in `proto-c-dark.png`). Ho aggiunto uno scope locale `.proto-c[data-theme="dark"]` in `instrument.css` per rendere corretto il prototipo C; per il prodotto reale conviene aggiungere `[data-theme="dark"]` in `tokens.css`.
- **Bundle**: in `variantC` `<Markdown>` è importato staticamente (niente lazy flash negli screenshot); in produzione mantenere `React.lazy` come in `ChatWorkspace.tsx`.
- **Verifiche**: `bun run typecheck` (exit 0), `bun run --cwd web build` (exit 0), Playwright `1280×800` e `390×844` (`0` overflow, `0` errori JS); screenshot in [proto-c-dark.png](proto-c-dark.png) e [proto-c-light.png](proto-c-light.png).

REPORT: proto-c — Direzione C «Strumento» completa (`VariantLauncher` + `VariantBooks` tabellare `32px` con mono numerico, `<Markdown>`, HITL interattiva), verificata con typecheck, build e screenshot Playwright chiaro/scuro.
