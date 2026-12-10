# visual — coerenza grafica, soglia pannello, colonna chat e scroll-slim

Screenshot (`docs/research/`): `visual-topbar-{light,dark}.png`, `visual-panel-560-light.png`,
`visual-panel-880-light.png`, `visual-chat-wide-light.png`, `visual-panel-dark.png`,
`visual-drawer-light.png`, `visual-mobile-light.png`.

## Valori, raggi, ombre e tinte (additivi `--ui-*` in `tokens.css`)
- **Top bar** (`AppHeader.tsx`): `--bg-surface` (`#fffefb` chiaro / `#1d1a17` scuro), `relative z-10`,
  `shadow-[var(--ui-bar-shadow)]` (`0 1px 2px rgb(120 100 70/.05), 0 6px 16px -8px .../.14` chiaro;
  `rgb(6 4 2/.36/.56)` scuro), zero `border-b`. Segmenti attivi allineati con `shadow-soft`.
- **Barre e controlli** (`BooksApp`, `LibraryView`, `HistoryDrawer`, `core/ui/*`): ricerca in capsula
  `rounded-full` (`--bg-surface`, `ring-1 --border-subtle`, `shadow-soft`) con alone focus del composer
  (`--composer-focus-ring` / `--composer-focus-glow`, `focus-visible:outline-none!`); chip e ordinamento
  su `--bg-elevated` senza bordi; testata `HistoryDrawer` unificata senza `border-b`; `BottomTab` con
  pillola attiva `bg-accent-soft shadow-soft` e `<nav>` con `--ui-bottom-shadow`; `Stepper` a pillola;
  `ResponsiveSheet` con `--radius-sheet`/`--radius-panel` e `--panel-shadow`; `Toast` senza bordi duri.
- **Scrollbar** (`.scroll-slim` in `tokens.css`): `7px`, `border-radius: 9999px`, trasparente a riposo,
  visibile su hover/focus/drag con `--ui-scroll-thumb` (`color-mix(in oklab, var(--text-primary) 20%/24%, transparent)`).
  Applicata a pannello libreria (`LibraryView`), cassetto cronologia (`HistoryDrawer`) e `ResponsiveSheet`.

## Soglia pannello e larghezza chat (`WorkspaceShell.tsx`)
- **Soglia**: `COLLAPSE_FRACTION = 0.65`, `COLLAPSE_MAX_PX = 900`, `PANEL_MAX = 960`, `HYSTERESIS_PX = 40`.
  Fix su prima misura: il collasso attende `containerWidth > 0` prima di valutare la soglia (evita falsi
  collassi al mount a 880 px). A 1440 px il pannello a 880 px resta affiancato alla chat (552 px).
- **Colonna chat** (`focus`): pannello chiuso → `--ui-reading-wide: min(96ch, 1000px)` (828 px misurati
  su 1440 px, centrata); pannello aperto (anche piccolo) → `--reading-column: 72ch` (621 px, centrata).

## Lasciato all'altro worker
- `ChatWorkspace.tsx` e `useChatStream.ts` non toccati: applicare `className="scroll-slim"` al contenitore
  messaggi (`overflow-y-auto`) in `ChatWorkspace.tsx` (utility pronta e documentata in `tokens.css`).
- Verificato: `typecheck` exit 0, `bun test` 153/153 verdi, `bun run --cwd web build` ok, temi chiaro/scuro
  e accenti verde/blu verificati su Chromium.

REPORT: visual — top bar su surface sollevata, barre/ricerca/tab a capsula stile composer, soglia pannello al 65% (tetto 900 px), chat a 96ch/72ch e utility .scroll-slim pronta.
