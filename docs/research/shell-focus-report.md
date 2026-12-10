# Report Shell «focus» (`web/src/prototype/shells/focus/`)

## Modello di interazione
- **Quando si apre**: click sulla pillola `Libreria 10` nell'header (`≥ 768 px`), tasto `L` (fuori da `input`/`textarea`), automaticamente alla **conferma HITL** (evidenzia il libro toccato con badge `Aggiornato`), o click su «Vedi in libreria» nella ricevuta. Con card HITL *in attesa*, il pannello resta chiuso: la chat resta il centro.
- **Quando si chiude**: pulsante `✕` nel pannello, ri-click su `Libreria`, tasto `Esc`, tasto `L`, o **click fuori** (sul backdrop a `768–1023 px`; su `≥ 1024 px` solo su canvas/margini, escludendo composer e card HITL per lasciare la chat usabile).
- **Cosa ricorda**: stato aperto/chiuso in `sessionStorage` (`pos:proto:focus:library-open`; chiuso di default a inizio sessione).

## Breakpoint e scelta 1024–1279 px
| Larghezza | Comportamento chat | Comportamento libreria |
|---|---|---|
| `< 768 px` | 1 colonna (`Chat` o `Libreria`), tab bar a pillola `sticky bottom-0` | Vista dedicata via tab bar; «Vedi in libreria» cambia tab |
| `768–1023 px` | Centrata `max-w-[72ch]` | Drawer **overlay** a destra (`380 px`) con backdrop |
| `1024–1279 px` | **Scelta: shrink** (non overlay) — la chat si restringe (~`556 px` a `1024`) | Pannello laterale `sticky` (`380 px`); non copre mai l'input |
| `≥ 1280 px` | Centrata `max-w-[72ch]` da sola; si restringe a pannello aperto | Pannello laterale `sticky` (`420 px`), scroll indipendente |

## Verifiche e screenshot
- `bun run typecheck` (`shared`, `server`, `web`, `cli`): exit `0`; `bun run --cwd web build`: exit `0`.
- Playwright (`0` `pageerror`/`console.error`, `0` overflow a `390`, `768`, `1024`, `1280 px`):
  - [shell-focus-desktop-light-chiuso.png](shell-focus-desktop-light-chiuso.png) · [shell-focus-desktop-light-aperto.png](shell-focus-desktop-light-aperto.png) · [shell-focus-desktop-light-hitl.png](shell-focus-desktop-light-hitl.png)
  - [shell-focus-desktop-dark-chiuso.png](shell-focus-desktop-dark-chiuso.png) · [shell-focus-desktop-dark-aperto.png](shell-focus-desktop-dark-aperto.png)
  - [shell-focus-mobile-light.png](shell-focus-mobile-light.png) · [shell-focus-mobile-dark.png](shell-focus-mobile-dark.png)

## Rischi di confusione
1. **Auto-apertura post-conferma**: utile per vedere subito l'aggiornamento in libreria, ma può distrarre chi vuole scrivere subito il messaggio successivo; va reso disattivabile o limitato al primo inserimento.
2. **«Click fuori» vs chat usabile**: con pannello affiancato (`≥ 1024 px`), cliccare sul composer non deve chiudere la libreria; confinare il click-fuori ai soli margini vuoti è meno intuitivo che in un vero overlay.
3. **1024–1279 px in shrink**: a `1024 px` la chat resta leggibile (`556 px`), ma con tabelle Markdown larghe o su schermi 13" può risultare più stretta del previsto (eventuale switch a overlay sotto `1280 px`).

REPORT: shell-focus — Shell «focus» in `shells/focus/` con chat centrata 72ch, drawer shrink >=1024px (380/420px) e overlay 768-1023px, apertura/chiusura via pulsante/L/Esc/click-fuori/HITL e persistenza sessione verificati con build e Playwright.
