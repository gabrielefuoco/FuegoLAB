# Report Ticket 101–102 — Tema, Stringhe e Markdown

## 1. Token dei due temi (`web/src/core/theme/tokens.css`, `themeMode.ts`, `ThemeProvider.tsx`)
- `:root` (dark): `--bg-canvas: #09090b`, `--bg-surface: #111114`, `--bg-elevated: #18181c`, `--bg-backdrop: rgb(0 0 0 / 0.72)`, `--border-subtle: #1f1f24`, `--border-strong: #2e2e36`, `--text-primary: #f4f4f5`, `--text-secondary: #a1a1aa`, `--text-muted: #71717a`, `--danger: #dc2626`. Accenti: `green #22c55e`, `purple #a855f7`, `red #ef4444`, `yellow #eab308`, `blue #3b82f6`.
- `[data-theme="light"]`: `--bg-canvas: #ffffff`, `--bg-surface: #f7f7f8`, `--bg-elevated: #ededf0`, `--bg-backdrop: rgb(9 9 11 / 0.35)`, `--border-subtle: #e4e4e7`, `--border-strong: #d4d4d8`, `--text-primary: #09090b`, `--text-secondary: #52525b`, `--text-muted: #63636e`, `--danger: #b91c1c`. Accenti su bianco (`--accent-fg: #ffffff`): `green #15803d`, `purple #7e22ce`, `red #c81e1e`, `yellow #a16207`, `blue #1d4ed8`.
- `ThemeProvider`: modalità `system | light | dark` persistita (`personal-os:theme-mode`), fallback `prefers-color-scheme`, applicata su `<html data-theme data-accent>` + `<meta name="theme-color">` prima del primo render (inline script in `web/index.html` + modulo `themeMode.ts`). Toggle in `LauncherPage` (icona rapida sole/luna + `Sistema | Chiaro | Scuro` accanto ai 5 swatch accento). Zero colori hardcoded fuori da `tokens.css`/`themeMode.ts`.

## 2. Contrasto WCAG 2.1 misurato (testo normale >= 4.5:1)
| Coppia | Dark (`#09090b`) | Light (`#ffffff`) |
| --- | ---: | ---: |
| `text-primary` / `canvas` | `18.10:1` (`#f4f4f5`) | `19.90:1` (`#09090b`) |
| `text-secondary` / `canvas` | `7.76:1` (`#a1a1aa`) | `7.73:1` (`#52525b`) |
| `text-muted` / `canvas` | `4.12:1` (`#71717a`, invariato) | `5.93:1` (`#63636e`) |
| `accent` green / `canvas` | `8.73:1` (`#22c55e`) | `5.02:1` (`#15803d`, `fg: 5.02:1`) |
| `accent` purple / `canvas` | `5.03:1` (`#a855f7`) | `6.98:1` (`#7e22ce`, `fg: 6.98:1`) |
| `accent` red / `canvas` | `5.29:1` (`#ef4444`) | `5.74:1` (`#c81e1e`, `fg: 5.74:1`) |
| `accent` yellow / `canvas` | `10.37:1` (`#eab308`) | `4.92:1` (`#a16207`, `fg: 4.92:1`) |
| `accent` blue / `canvas` | `5.41:1` (`#3b82f6`) | `6.70:1` (`#1d4ed8`, `fg: 6.70:1`) |

## 3. Catalogo stringhe (`web/src/core/i18n/strings.it.ts`)
- Oggetto tipizzato `STRINGS_IT` con chiavi a 2 livelli (`namespace.key`) ed helper `t(key, params?)` + `lookupString` (chiave mancante → `"[chiave]"`).
- Namespace migrati: `common` (14), `auth` (14), `launcher` (16), `chat` (38), `hitl` (13), `books` (44), `fitness` (53), `fitnessLive` (58), `fitnessDiet` (71), `fitnessHistory` (24), `fitnessMetrics` (15), `fitnessHitl` (51) — tutte le stringhe di Auth/Login, Launcher, Chat/HistoryDrawer, HitlCarousel, Libri (LibraryView, BookDetailSheet, renderer HITL) e Fitness (Live, Dieta, Storico, Metriche, 6 renderer HITL).
- `rg` finale su `web/src/**/*.tsx` per stringhe UI italiane: 0 occorrenze di UI fuori catalogo (solo 3 commenti in `FitnessApp.tsx`, `BooksApp.tsx`, `ChatWorkspace.tsx`).

## 4. Markdown e KaTeX (`web/src/core/markdown/Markdown.tsx` + `markdown.css`)
- `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `katex/dist/katex.min.css`, senza `rehype-raw` (HTML raw escapato e URL `javascript:` neutralizzati via `defaultUrlTransform`); link `http(s)://` con `target="_blank" rel="noopener noreferrer"`.
- Stilizzato solo con token (`md-prose` per titoli scalati, liste, `blockquote`, `pre` scrollabile, `.md-table-wrap` e `.katex-display` con `overflow-x: auto`). Caricato via `React.lazy` in `ChatWorkspace.tsx` (`Markdown-*.js` 445.41 kB + `Markdown-*.css` 32.78 kB separati dal bundle iniziale `index-*.css` 29.31 kB).
- **Scelta streaming**: testo semplice (`whitespace-pre-wrap`) durante `text_delta` e `<Markdown>` completo al `turn_end`, evitando ri-parsing a ogni token, salti di layout e flash rossi KaTeX su formule `$$...$$` o blocchi non ancora chiusi. Messaggi utente restano testo semplice.

## 5. Esiti verifiche e screenshot
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`).
- `bun test`: `140 pass, 0 fail` su 19 file (132 esistenti + 8 nuovi test in `themeMode.test.ts`, `strings.test.ts`, `markdown.test.ts`).
- `bun run --cwd web build`: exit 0 (`PWA v2.0.0`, `index-*.js` 366.86 kB, chunk async `Markdown-*`).
- Playwright (Chromium headless 1280×800 + check overflow mobile 390×844 su server locale con `FakeAgentSession`): 0 errori console/HTTP su `/`, `/books`, `/fitness` in chiaro e scuro, persistenza tema al reload, rendering lista + tabella + codice + formule `$...$` / `$$...$$`:
  - [launcher-light.png](screenshots/launcher-light.png) · [launcher-dark.png](screenshots/launcher-dark.png)
  - [books-light.png](screenshots/books-light.png) · [books-dark.png](screenshots/books-dark.png)
  - [fitness-light.png](screenshots/fitness-light.png) · [fitness-dark.png](screenshots/fitness-dark.png)

## 6. Assunzioni pronte per i prototipi (ticket 103)
1. **Temi e colori**: tutti i componenti usano i token CSS (`bg-canvas`, `bg-surface`, `bg-elevated`, `border-subtle/strong`, `text-primary/secondary/muted`, `accent*`, `danger*`) già calibrati con contrasto AA su `data-theme="light"` e `"dark"` e pre-applicati senza flash.
2. **Testi e bolle chat**: tutte le stringhe di UI risiedono in `strings.it.ts` (`t()`), e le risposte assistente renderizzano già Markdown GFM + KaTeX responsive ai token del tema.

REPORT: readability — Temi chiaro/scuro con contrasto AA, catalogo stringhe `strings.it.ts` (0 stringhe nei `.tsx`), `<Markdown>` GFM+KaTeX lazy in `ChatWorkspace` e 140/140 test + build + Playwright chiaro/scuro verdi.
