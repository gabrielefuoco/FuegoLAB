# Report Prototipo A2 — «Carta morbida»

## Scelte visive (`web/src/prototype/variantA2/`)
- **Profondità (ombre calde e diffuse, mai nere)**:
  - Chiaro: `--a2-shadow-soft` (`0 1px 2px rgb(120 100 70 / 0.05), 0 4px 12px -6px rgb(120 100 70 / 0.12)`), `--a2-shadow-card` (`0 1px 2px rgb(120 100 70 / 0.06), 0 8px 24px -12px rgb(120 100 70 / 0.18)`), `--a2-shadow-float` (`0 2px 6px rgb(120 100 70 / 0.07), 0 12px 28px -10px rgb(120 100 70 / 0.20)`).
  - Scuro: ombre calde più profonde (`rgb(6 4 2 / 0.34–0.68)`) + micro-bordo luce superiore (`inset 0 1px 0 rgb(255 245 230 / 0.03–0.05)`).
- **Rotondezza**: `14px` su fogli principali, card HITL, bolla utente e tile Launcher; `12px` su card libro; `10px` su input, bottoni e copertine; pillola (`9999px`) su chip filtro, tab e badge voto; `0px` su tabelle `<Markdown>` e divisori.
- **Separazione e tinte tenui**:
  - Chiaro: canvas `#F6F3EC` (crema chiarissimo), carta `#FFFEFB`, superficie soft `#EFEAE0`, elevata `#E6E0D4`, testo `#221D18` / `#5C5246` / `#786D5F`, accento salvia desaturato `#2D6A4F` (`soft` all'11%).
  - Scuro: canvas `#141210` (mai nero piatto), carta `#1D1A17`, superficie soft `#26221E`, elevata `#302B25`, testo `#F2EDE4` / `#B7ADA0` / `#8E8477`, accento salvia `#74B492` (`soft` al 14%).
  - Nessun bordo sulle card ordinarie; hairline `1px` (`rgb(120 100 70 / 0.14–0.24)` chiaro, `rgb(235 220 195 / 0.11–0.22)` scuro) solo su card HITL in attesa, tabelle e campi input.

## Breakpoint e responsività
| Larghezza | Libri (`VariantBooks`) | Launcher (`VariantLauncher`) |
| --- | --- | --- |
| **< 768 px** | 1 colonna (Chat **oppure** Libreria) con tab bar in basso (`sticky bottom-0`) | 1 colonna, tile a piena larghezza |
| **768–1023 px** | Vista singola centrata (`max-w-3xl`) con switch a pillola nell'header; Libreria in griglia a 2 colonne | Griglia a 2 colonne centrata |
| **>= 1024 px** | **Split view**: Chat+HITL a sinistra (`45%`, `533px` a `1280px`) e Libreria a destra (`55%`, `651px`), `max-w-[1360px]` | Griglia 2–3 colonne (`auto-fit, minmax(320px, 1fr)`), centrata `max-w-[1100px]` |

## Verifiche e screenshot
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`).
- `bun run --cwd web build`: exit 0 (`vite v6.4.6`).
- Playwright (Chromium headless, `0` `pageerror`, `0` overflow orizzontale a `390px`, `768px`, `1280px`):
  - [proto-a2-mobile-light.png](proto-a2-mobile-light.png) · [proto-a2-desktop-light.png](proto-a2-desktop-light.png)
  - [proto-a2-mobile-dark.png](proto-a2-mobile-dark.png) · [proto-a2-desktop-dark.png](proto-a2-desktop-dark.png)

## Note per il master (applicazione della variante)
1. **Scope tema scuro**: per aggirare l'ereditarietà di `[data-theme="light"]` su `<html>`, `soft-paper.css` riscrive i token su `.a2-root[data-a2-theme="light|dark"]`; in produzione aggiungere `[data-theme="dark"]` in `tokens.css` con i valori caldi `#141210` / `#1D1A17`.
2. **Tabelle Markdown**: aggiunti `border-radius: 0` e `overflow-wrap: normal` sulle celle di `.md-prose` per evitare spezzature a metà parola su schermi stretti.
3. **Barra prototipo mobile**: il bottone `prototipo · A2` di `PrototypeRoute` (`bottom-3 right-3`) si sovrappone parzialmente al bordo destro della tab bar mobile del prototipo; in produzione (senza barra prototipo) il footer è libero.

REPORT: proto-a2 — Direzione A2 («Carta morbida») in `variantA2/` con split view desktop 45/55%, tab bar mobile, tinte calde chiaroscure, typecheck/build verdi e 4 screenshot verificati.
