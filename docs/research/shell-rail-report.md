# Report Shell «rail» — `web/src/prototype/shells/rail/`

## Modello di interazione e stato HITL
- **Apertura / chiusura**: parte chiusa sulla striscia destra (`52 px`) per dare il centro alla chat (`~72ch`). Click su **Libreria**, **Ricerca** (focus su input) o **Filtri** espande il pannello a `380 px`; secondo click sull'icona attiva, click su `✕` nel pannello, click sul backdrop (`1024–1279 px`), tasto `L` (fuori dai campi di testo) o `Esc` richiudono alla striscia. Il toggle tema sulla striscia cambia tema senza aprire il pannello.
- **Persistenza di sessione**: `sessionStorage` ricorda `proto-shell-rail:open` e `proto-shell-rail:section` (Libreria / Ricerca / Filtri) per tutta la sessione.
- **Card HITL con pannello chiuso**: **non si auto-apre** (non ruba il focus dalla conferma in chat). Mostra un pallino accentato discreto sull'icona Libreria (e un banner dentro il pannello se aperto); dopo `Conferma`, aggiorna il libro (`Solaris`) e mantiene il pallino finché l'utente non apre la libreria.

## Tabella dei breakpoint
| Larghezza | Layout e comportamento |
| --- | --- |
| **< 768 px** | 1 colonna (`Chat` **o** `Libreria`), tab bar a pillola in basso; nessuna striscia. |
| **768–1023 px** | 1 vista centrata (`~72ch`) con switcher a pillola in header e griglia 2 colonne in Libreria; nessuna striscia. |
| **1024–1279 px** | Striscia destra (`52 px`) sempre visibile; pannello `380 px` **overlay** con backdrop click-away (scelta: evita di comprimere la chat sotto `~72ch` e di spezzare tabelle/KaTeX). |
| **≥ 1280 px** | Striscia destra (`52 px`); pannello `380 px` **affiancato** che restringe la chat (`848 px` utili a `1280 px`), mantenendo entrambi usabili. |

## Verifiche e screenshot
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`); `bun run --cwd web build`: exit 0 (`vite v6.4.6`).
- Playwright (Chromium headless, `0` errori, `0` overflow a `390`, `768`, `1024`, `1280` px):
  - [shell-rail-desktop-light-chiuso.png](shell-rail-desktop-light-chiuso.png) · [shell-rail-desktop-light-aperto.png](shell-rail-desktop-light-aperto.png)
  - [shell-rail-desktop-dark-chiuso.png](shell-rail-desktop-dark-chiuso.png) · [shell-rail-desktop-dark-aperto.png](shell-rail-desktop-dark-aperto.png)
  - [shell-rail-mobile-light.png](shell-rail-mobile-light.png) · [shell-rail-mobile-dark.png](shell-rail-mobile-dark.png)

## Rischi di confusione
1. **Doppia modalità tra 1024 e 1280 px**: passare da overlay (`1024–1279 px`) a spinta laterale (`≥ 1280 px`) può sorprendere chi ridimensiona la finestra intorno ai `1280 px`.
2. **Tre icone che aprono lo stesso cassetto**: *Libreria*, *Ricerca* e *Filtri* aprono tutte lo stesso pannello `380 px` in punti diversi; chi clicca *Filtri* mentre è aperto *Libreria* vede cambiare evidenza nel pannello, non un cassetto diverso.
3. **Sovrapposizione barra prototipo**: nel prototipo con barra inferiore aperta, mantenere le icone raggruppate in alto sulla striscia evita collisioni, ma nella versione reale il toggle tema potrebbe stare più naturalmente in basso o nell'header.

REPORT: shell-rail — Shell «rail» implementata in `web/src/prototype/shells/rail/` con striscia 52 px, pannello 380 px (overlay 1024–1279 px, push ≥1280 px), scorciatoie L/Esc, pallino HITL, typecheck/build verdi e 6 screenshot verificati.
