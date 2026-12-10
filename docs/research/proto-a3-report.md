# Report Prototipo A3 — «Capsule»

## Scelte visive (profondità, rotondezza, separazione, tinte)
- **Profondità**: piatta (`box-shadow: none`) su tutta la UI; unica eccezione la card HITL (`0 8px 28px -8px rgb(9 9 11 / 0.09)` in chiaro, `0 12px 32px -8px rgb(0 0 0 / 0.65)` in scuro).
- **Rotondezza**: `9999px` per chip, pulsanti, input (ricerca, composer, data), stepper voto, cerchi voto (`44×44 px`) e tab mobili; `28px` per card HITL e tile Launcher; `24px` per capsule libreria, bolla utente e pannello aspetto; `20px` per copertina HITL `lg`, textarea nota e tabelle/codice Markdown; `16px` per copertine libreria `md`.
- **Separazione**: zero bordi e zero filetti (`border: 0`), `8 px` di spazio tra le capsule (`space-y-2` / `gap-2`) e alternanza di tinta pari/dispari (`Sabbia` / `Salvia`) nella libreria.
- **Tinte pastello desaturate** (solo sfondi; testo `#09090b`/`#52525b` in chiaro, `#f4f4f5`/`#b4b4bd`/`#8f8f99` in scuro):
  - **Chiaro**: Sabbia `#f5f2eb` (badge `#e7e2d6`), Salvia `#edf3ee` (`#d3e6d7`), Lavanda `#f0eef7` (`#ddd8f0`), Pesca `#faf0e9` (`#f5dcd0`), HITL `#fcfbfd`.
  - **Scuro**: Sabbia `#191815` (`#26241f`), Salvia `#141c16` (`#223427`), Lavanda `#181622` (`#28243d`), Pesca `#201814` (`#38251c`), HITL `#14131a`.

## Responsività e breakpoint (`scrollWidth === innerWidth` verificato)
| Larghezza | Libri (`VariantBooks`) | Launcher (`VariantLauncher`) |
| --- | --- | --- |
| `< 768 px` (390 px) | 1 colonna (`chat` o `libreria`), capsula tab fissa in basso | 1 colonna piena (`350 px` per tile) |
| `768–1023 px` (768 px) | Scelta: 1 colonna centrata (`672 px`) + tab in basso per preservare tabelle/formule | Griglia 2 colonne (`342 px × 2`) |
| `≥ 1024 px` (1024 / 1280 px) | Split view `45% / 55%` (`418 / 510 px` a 1024 px; `max-w-[1440px]` a 1280 px) | Griglia 2 colonne centrata in `max-w-[1100px]` (`500 px × 2` a 1280 px) |

## Verifiche e screenshot
- `bun run typecheck` (`shared`, `server`, `web`, `cli`): exit `0`; `bun run --cwd web build`: exit `0`.
- Playwright (Chromium headless, 0 `pageerror`, 0 overflow a `390`, `768`, `1024`, `1280` px; barra prototipo chiusa via `✕`):
  - [proto-a3-mobile-light.png](proto-a3-mobile-light.png) · [proto-a3-desktop-light.png](proto-a3-desktop-light.png)
  - [proto-a3-mobile-dark.png](proto-a3-mobile-dark.png) · [proto-a3-desktop-dark.png](proto-a3-desktop-dark.png)

## Note per il master
1. **Token tema scuro**: `web/src/core/theme/tokens.css` manca di `[data-theme="dark"]`, quindi in `PrototypeRoute` il toggle scuro eredita `--bg-canvas: #ffffff` da `<html>`. `variantA3/tokens.css` risolve localmente con `[data-a3-theme="dark"]`; per produzione aggiungere `[data-theme="dark"]` in `tokens.css`.
2. **Markdown senza bordi**: `.a3-prose` rimuove i bordi di `markdown.css` su tabelle/codice e imposta `overflow-wrap: normal` nelle celle per evitare parole spezzate a `390 px`.
3. **Solo `variantA3/` modificata**: perimetro rispettato (nessuna modifica a `PrototypeRoute.tsx`, `fixtures.ts`, app vere o altre varianti).

REPORT: proto-a3 — Direzione A3 («Capsule») completata in `variantA3/` con split view desktop 45/55, tab mobile in basso, capsule pastello chiaro/scuro senza bordi, typecheck/build verdi e 4 screenshot verificati.
