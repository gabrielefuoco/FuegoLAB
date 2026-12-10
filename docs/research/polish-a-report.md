# polish-a — composer e pannello Libreria

Screenshot: `polish-a-{composer,panel}-{light,dark}.png` (prima | dopo),
`polish-a-mobile.png` (prima | dopo). Solo grafica: nessun cambio di layout, backend o dipendenze.

## Composer (`core/chat/ChatWorkspace.tsx`)
- La striscia bianca a tutta larghezza sparisce: la `form` passa da `bg-surface` a `bg-canvas`
  e la capsula prende la superficie. La barra non è più un blocco separato dal foglio.
- Capsula: `bg-surface`, `ring-1 ring-border-subtle`, `shadow-soft`, raggio `26px`
  (`--radius-composer`). Zero bordi interni: il campo è trasparente.
- Il rettangolo netto era `:focus-visible` globale (unlayered, quindi batteva le utility):
  ora `focus-visible:outline-none!` sul `textarea`; il focus è un alone sul contenitore,
  `ring-2` + glow esterno `0 0 0 4px` (tinte `color-mix(in oklab, var(--accent) 36%/15%)`,
  in chiaro 26%/11%): deriva dall'accento, quindi regge tutti e cinque.
- Ombra: `shadow-soft` a riposo → `shadow-lift` + glow al focus (solo `transition-shadow`).
- Invio: bottone pieno `bg-accent text-accent-fg` (h-9), spento = `bg-elevated`/`text-muted`
  invece di `opacity-40`: leggibile anche vuoto.

## Pannello (`core/layout/WorkspaceShell.tsx`, `apps/books/BooksApp.tsx`)
- Via la riga secca `border-l`: il pannello è una cornice `rounded-[22px]` (`--radius-panel`),
  `m-2` (overlay `inset-y-2 right-2`), ombra `--panel-shadow`, anello `--panel-ring`.
- Testata dentro la cornice con margine `px-5 pt-4`: «Libreria» + conteggio come pillola
  (`bg-elevated`) e X ghost che si accende all'hover — niente più «0» che galleggia.
- Contenuto con margine coerente: `px-2 pb-2` e card interna arrotondata (`radius-control 14px`,
  `shadow-soft`, `ring --panel-ring`), così controlli ed elenco si leggono come un blocco solo.

## Token aggiunti (solo additivi, in `core/theme/tokens.css`)
`--radius-panel: 22px`, `--radius-composer: 26px`, `--composer-focus-ring`,
`--composer-focus-glow`, `--panel-shadow`, `--panel-ring` (valori diversi per tema).

## Note per il merge
- Nessuna modifica a `LibraryView.tsx` (fuori perimetro): la gerarchia dei controlli interni
  arriva dal contenitore delle card; chi lavora su LibraryView può togliere `bg-canvas`/`border-b`
  della sua testata, ora ridondanti.
- `tokens.css` è l'unico file condiviso con l'altro worker: le aggiunte sono in coda a `@theme`,
  `:root` e `[data-theme="light"]`, nessuna variabile esistente riscritta.
- Regge i due temi e i cinque accenti (verificato a schermo su tutti); <768 px una colonna,
  ≥1024 px chat + pannello. `typecheck` 0, build ok, 146 test verdi.

REPORT: polish-a — il messaggio è un composer senza bordi interni (alone d'accento al focus, invio pieno) e la Libreria è una cornice con ombra, testata dentro il bordo e contenuto in card.
