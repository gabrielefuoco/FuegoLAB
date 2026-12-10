# Report Prototipo Direzione A — «Chiaro e arioso»

## Cosa è stato costruito (`web/src/prototype/variantA/`)
- [index.tsx](../../web/src/prototype/variantA/index.tsx): esporta `VariantProps`, `VariantLauncher` e `VariantBooks` con l'interfaccia richiesta da `PrototypeRoute`.
- [VariantLauncher.tsx](../../web/src/prototype/variantA/VariantLauncher.tsx): header minimale senza sfondo né bordi, pannello aspetto aperto a testo semplice e colonna singola (`max-w-2xl`) con righe alte (`py-9 sm:py-11`) su `PROTO_APPS` senza griglia di card; cliccando `Libri` passa a `surface=books`.
- [VariantBooks.tsx](../../web/src/prototype/variantA/VariantBooks.tsx) e [BookCoverBlock.tsx](../../web/src/prototype/variantA/BookCoverBlock.tsx): conversazione con `PROTO_USER_MESSAGE` e `<Markdown>` su `PROTO_ASSISTANT_MESSAGE` (lista, tabella, formula KaTeX), card HITL interattiva (`PROTO_CARD`: switch Letto/Da leggere, stepper voto, data, nota, Conferma/Scarta) e libreria completa (`PROTO_BOOKS`) con ricerca, tab stato, filtri voto, ordinamento e 2 libri senza copertina (`id` `"4"` e `"9"`). Zero stringhe italiane hardcoded (`t()` da `strings.it.ts`), zero immagini remote, zero animazioni.

## Scelte tipografiche e di struttura
- **Tela unica senza scatole**: uso costante di `bg-canvas` (`--bg-canvas`), superficie utente appena accennata (`bg-surface/65` senza bordo) e separatori ridotti a hairline (`border-subtle/50`) o solo spazio verticale.
- **Gerarchia per scala**: titoli in `font-extralight` (`text-4xl/5xl` nel Launcher, `text-3xl/4xl` in Libri), prosa assistente ariosa (`text-[16px] leading-[1.75]`), voti in `text-2xl font-light tabular-nums` senza badge colorati, controlli a sottolineatura (`border-b-2 border-accent`).

## Deviazioni dalla direzione e motivi
- **Flusso verticale unico in `VariantBooks`**: invece di nascondere la libreria dietro un tab (o dividere in due colonne come la UI attuale), Chat+HITL e Libreria stanno in una sola colonna centrata (`max-w-2xl`) separati da ampio respiro (`mt-20 pt-16`); i link `Chat` e `Libreria` in alto fanno salto diretto. Così la prima schermata resta focalizzata su un blocco alla volta ma tutti i dati richiesti sono visibili e ispezionabili subito.
- **Copertine mancanti forzate (`NO_COVER_IDS`)**: `PROTO_BOOKS` in `web/src/prototype/fixtures.ts` valorizza `coverTone` su tutti i 10 record; `VariantBooks` omette la copertina su `"4"` e `"9"` con segnaposto tratteggiato per mostrare il caso reale.

## Note per il master (montaggio e temi)
1. **Bug tema scuro in `PrototypeRoute` + `tokens.css`**: `ThemeProvider` imposta `data-theme="light"` su `<html>` quando il sistema è in chiaro, mentre `PrototypeRoute` mette `data-theme="dark"` su un `<div>` interno. Poiché `tokens.css` definisce `:root` e `[data-theme="light"]` ma non `[data-theme="dark"]`, il toggle `?theme=dark` eredita comunque `--bg-canvas: #ffffff` da `<html>`. Aggiungere `[data-theme="dark"]` in `tokens.css` (o sincronizzare `<html>`) rende il toggle funzionante ovunque.
2. **Barra prototipo in screenshot full-page**: la barra `fixed bottom-0` di `PrototypeRoute` copre il centro pagina negli screenshot `full_page`; conviene chiuderla prima dello scatto.

## Verifiche
- `bun run typecheck` (`shared`, `server`, `web`, `cli`): exit 0.
- `bun run --cwd web build`: exit 0 (`vite v6.4.6`, chunk `dist/` generati).
- Playwright (Chromium headless su `vite preview`, 1280×800 e 390×844): 0 `pageerror`, 0 overflow orizzontale; screenshot salvati in [proto-a-light.png](proto-a-light.png) e [proto-a-dark.png](proto-a-dark.png) (il dark con `color_scheme="dark"` per aggirare il punto 1 sopra).

REPORT: proto-a — Direzione A («Chiaro e arioso») implementata in `variantA/`, verificata con typecheck, build e screenshot chiaro/scuro Playwright.
