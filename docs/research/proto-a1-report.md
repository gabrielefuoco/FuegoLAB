# Report Prototipo A1 — «Tono su tono» (derivato da A)

## 1. Profondità, rotondezza, separazione (valori usati)
- **Profondità (zero ombre)**: 3 livelli tonali caldi + incavo per input/chip inattivi (più chiaro = più vicino, mai nero/grigio puro):
  - **Chiaro (sabbia/pergamena)**: incavo `#ebe5d8` · canvas `#f2eee5` · superficie `#f8f5ee` · elevato `#fffdf9` · testo `#1c1914` / `#575046` / `#6b6357`.
  - **Scuro (espresso caldo)**: incavo `#13110f` · canvas `#181512` · superficie `#211d19` · elevato `#2b2621` · testo `#f3eee6` / `#bfb6a8` / `#968c7e`.
  - **Accento soft**: `--a1-accent-soft` via `color-mix` (`11%` chiaro / `16%` scuro) su sfondo superficie.
- **Rotondezza**: `20px` fogli/pannelli/tile/card HITL, `18px` bolle utente/dock tab, `16px` card libro, `14px` composer/tabelle MD, `10–12px` input/bottoni/copertine, `9999px` (`rounded-full`) chip, badge voto e pillole di stato. Zero angoli vivi.
- **Separazione**: esclusivamente per contrasto tonale e spazio (`gap-3` / `gap-6`), zero ombre; unico bordo hairline (`1px solid #dcd3c1` chiaro / `#3d362f` scuro) sulla card HITL in attesa.

## 2. Tabella breakpoint (responsività)
| Larghezza | Libri (`VariantBooks`) | Launcher (`VariantLauncher`) |
| --- | --- | --- |
| **< 768 px** | 1 colonna (`Chat` **oppure** `Libreria`) con tab fissi in basso | 1 colonna, tile a piena larghezza |
| **768–1023 px** | 1 pannello attivo (`max-w-3xl`) con switch a pillole in header; Libreria a 2 colonne | Griglia a 2 colonne centrata (`max-w-[1100px]`) |
| **≥ 1024 px** | **Split view** `45%` Chat+HITL / `55%` Libreria (`max-w-[1380px]`; 1 col a 1024 px, 2 col da 1280 px) | Griglia a 2 colonne centrata (`max-w-[1100px]`) |

## 3. Verifiche e screenshot prodotti
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`). `bun run --cwd web build`: exit 0 (`vite v6.4.6`).
- Screenshot Playwright su `http://127.0.0.1:4187/prototype?variant=A1&surface=books&theme=...` (più controlli scratch a `768`, `1024`, `launcher`, `--full-page`):
  - [proto-a1-mobile-light.png](proto-a1-mobile-light.png) (`390×844`) · [proto-a1-desktop-light.png](proto-a1-desktop-light.png) (`1280×900`)
  - [proto-a1-mobile-dark.png](proto-a1-mobile-dark.png) (`390×844`) · [proto-a1-desktop-dark.png](proto-a1-desktop-dark.png) (`1280×900`)

## 4. Note per il master (applicazione su app reale)
1. **Token temi**: per applicare A1 al prodotto reale, sostituire la scala neutra in `web/src/core/theme/tokens.css` con i 4 toni caldi (e aggiungere `[data-theme="dark"]` esplicito, così il toggle non eredita il light da `<html>`).
2. **Override `<Markdown>`**: integrare le regole di `.proto-a1-md` (tabelle/code/KaTeX senza bordi rigidi, su `--a1-elevated`/`--a1-recessed`) in `web/src/core/markdown/markdown.css`.
3. **Navigazione mobile**: il dock inferiore a 2 tab in `VariantBooks` è dimensionato su `h-[calc(100dvh-6rem)]` per convivere con la barra prototipo; in produzione usare `min-h-[100dvh]` / `sticky bottom-0`.

REPORT: proto-a1 — Variante A1 «Tono su tono» completa in `variantA1/` (split desktop 45/55, tab in basso mobile, 3 livelli tonali caldi chiaro/scuro, zero ombre), verificata con typecheck, build e 4 screenshot Playwright.
