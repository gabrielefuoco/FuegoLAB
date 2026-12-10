# Report Prototipo M — «Capsule su carta morbida»

## Fusione A3 (forme) + A2 (colori)
- **Da A3 (struttura e raggi)**: `9999px` su chip, pulsanti, tab, stepper voto, ricerca, composer, data e cerchi voto (`44×44 px`); `28px` su card HITL e tile Launcher; `24px` su righe-libreria (`space-y-2`, `8 px` tra capsule, lista e **non** griglia), bolla utente e foglio assistente; `20px` su copertina HITL `lg`, textarea nota e tabelle/`pre` Markdown; `16px` su copertine libreria `md`.
- **Da A2 (colori e profondità)**: canvas crema `#F6F3EC` (chiaro) / carbone caldo `#141210` (scuro), carta quasi bianca `#FFFEFB` / `#1D1A17`, ombre calde colorate (`rgb(120 100 70 / 0.05–0.22)` chiaro, `rgb(6 4 2 / 0.34–0.68)` scuro, mai nere). Hairline `1px` (`rgb(120 100 70 / 0.14–0.26)` chiaro, `rgb(235 220 195 / 0.11–0.22)` scuro) solo su HITL in attesa, input e barra tab mobile flottante.
- **Tinte pastello solo come sfondi (testo sempre neutro `#221D18`/`#5C5246` chiaro, `#F2EDE4`/`#B7ADA0` scuro)**:
  - **Chiaro**: Avorio `#FAF7F0`, Sabbia `#EFEAE0`, Salvia `#E2ECE3`, Lavanda `#E9E6F2`, Pesca `#F4E6DC`.
  - **Scuro**: Avorio `#221E1A`, Sabbia `#26221E`, Salvia `#1E2C22`, Lavanda `#252232`, Pesca `#31231C`.

## Accento visibile e contrasti (WCAG)
- Saturazione alzata solo sugli elementi attivi (`Conferma`, `Invia`, `+`, tab/chip attivi, dot e ring dei badge stato `Libraio` / `+ Aggiungi a Letti`, focus ring `2px` via `.m-focus`):
  - **Chiaro** (`#197449` su `#FFFEFB`): `accent`/`accent-fg` = **5,73:1**; `accent`/canvas `#F6F3EC` = **5,21:1** (`accent-soft` `#DCECE2` con testo `#221D18` = **13,64:1**).
  - **Scuro** (`#5CC48B` su `#0B2417`): `accent`/`accent-fg` = **7,60:1**; `accent`/canvas `#141210` = **8,65:1** (`accent-soft` `#1B3023` con testo `#F2EDE4` = **12,06:1**).
  - Varianti Launcher: Viola `#6B4296`/`#BA96E6` (7,32 / 7,38:1), Rosso `#B5383E`/`#E88282` (5,78 / 6,76:1), Giallo `#8E6112`/`#DEB354` (5,38 / 8,71:1), Blu `#2D5C96`/`#7AAEE8` (6,75 / 7,47:1).

## Responsività e verifiche
- `<768 px`: 1 colonna (Chat o Libreria) con capsula tab flottante in basso; Launcher 1 colonna.
- `768–1023 px`: 1 colonna centrata con switch a pillola nell'header; Launcher 2 colonne.
- `≥1024 px`: split view `45% / 55%` a piena larghezza (`max-w-[1440px]`); Launcher 2–3 colonne (`auto-fit, minmax(320px, 1fr)`).
- `bun run typecheck`: exit `0`; `bun run --cwd web build`: exit `0`; Playwright (`390`, `768`, `1024`, `1280 px`, chiaro/scuro, Libri + Launcher, service worker bloccato): `0` `pageerror`, `0` overflow.
- Screenshot: [proto-m-mobile-light.png](proto-m-mobile-light.png) · [proto-m-desktop-light.png](proto-m-desktop-light.png) · [proto-m-mobile-dark.png](proto-m-mobile-dark.png) · [proto-m-desktop-dark.png](proto-m-desktop-dark.png).

## Montaggio nel selettore
- `PrototypeRoute.tsx` espone già `style=M` (`layout=split` come default della variante): nessuna modifica necessaria al selettore (in produzione aggiungere `[data-theme="dark"]` caldo in `web/src/core/theme/tokens.css`).

REPORT: proto-m — Mix M completato in `variantM/` (capsule A3 + carta morbida A2 + accento `#197449`/`#5CC48B` ad alto contrasto), typecheck/build verdi, 0 overflow e 4 screenshot verificati.
