# Report Prototipo B — «Editoriale»

## Cosa è stato fatto
- Implementati `VariantLauncher` e `VariantBooks` in `web/src/prototype/variantB/` (`index.tsx`, `EditorialCover.tsx`, `EditorialHitlCard.tsx`, `editorial.css`) rispettando `VariantProps` e l'isolamento della cartella.
- Usati esclusivamente `../fixtures.ts` (`PROTO_BOOKS`, `PROTO_USER_MESSAGE`, `PROTO_ASSISTANT_MESSAGE`, `PROTO_CARD`, `PROTO_APPS`), stringhe da `strings.it.ts` (`t()`), helper da `bookUtils.ts`, token CSS di `tokens.css` e `<Markdown>` (`web/src/core/markdown/Markdown.tsx`).

## Scelte tipografiche e visive
- **Colonna stretta**: contenitore centrato `max-w-[62ch]` sia su desktop sia su mobile; su schermi larghi il resto resta margine libero.
- **Tipografia**: serif (`Georgia / Palatino / ui-serif`) per testata, titoli libro, titoli app, intestazioni Markdown e cifre; sans (`15px`, `line-height: 1.7`) per corpo, metadati e tabelle.
- **Filetti, non riquadri**: separatori orizzontali (`1px` / `2px`) per righe libro, elenco app, filtri e tabelle Markdown (`.b-editorial-prose`); messaggio utente a filetto laterale senza bolla; scheda HITL tra due filetti marcati.
- **Cifre di rivista e copertine**: voti (`9/10`, `10/10`, `—`) e indici (`01`, `02`) isolati a destra in serif `28px` con unità `/10` a `10px`; copertine piccole (`36×52px`) con velatura monocroma (`grayscale` al 20% su `coverTone`) e iniziale serif.

## Deviazioni dalla direzione e perché
- **Flusso continuo `Chat + Libreria`**: invece di due pannelli affiancati (incompatibile con `62ch`) o tab che nascondono metà pagina, `VariantBooks` impila Chat+HITL e Libreria nella stessa colonna con ancore `Chat` / `Libreria` in testata, così la densità complessiva è visibile subito.
- **Due libri senza copertina**: `fixtures.ts` assegna `coverTone` a tutti i 10 libri; in `variantB` gli ID `4` (*Il nome della rosa*) e `9` (*L'uomo senza qualità*) vengono resi con telaio tratteggiato vuoto per testare il caso mancante in entrambi i tab.

## Note per il master (montaggio)
- **Fix in `tokens.css`**: `tokens.css` definisce il dark su `:root` e ha `[data-theme="light"]`, ma manca `[data-theme="dark"]`. Quando `ThemeProvider` imposta `<html data-theme="light">`, `<div data-theme="dark">` in `PrototypeRoute` eredita il chiaro. Qui è stato aggirato localmente con `[data-b-theme="dark"]` in `editorial.css`; per il montaggio reale conviene aggiungere `[data-theme="dark"]` in `tokens.css`.
- In produzione le ancore `Chat`/`Libreria` possono restare tab su mobile (`< lg`) e aprire `BookDetailSheet` al click sulla riga libro.

## Verifiche
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`).
- `bun run --cwd web build`: exit 0 (`vite build` + PWA).
- Playwright (`vite preview`, 1280×800 e check overflow 390×844): 0 overflow orizzontale, KaTeX reso (`katex=1`, `katex_err=0`), interazioni HITL e filtri OK; screenshot salvati in `docs/research/proto-b-light.png` e `docs/research/proto-b-dark.png`.

REPORT: proto-b — Colonna stretta 62ch da supplemento letterario con serif nei titoli, cifre di rivista, filetti orizzontali, copertine monocrome e temi chiaro/scuro verificati con build e Playwright.
