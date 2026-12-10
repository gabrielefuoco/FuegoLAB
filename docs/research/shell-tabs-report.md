# Report Shell «tabs» (`web/src/prototype/shells/tabs/`)

## Modello di interazione
- **Vista esclusiva su ogni larghezza**: Chat e Libreria non compaiono mai affiancate; il segmented nell'header (`Chat` · `Libreria (10)`) commuta l'unica vista attiva.
- **Mobile senza bottom bar**: scelto il segmented nell'header (su seconda riga `< 768 px`) al posto della tab bar in basso, per coerenza tra viewport e per non interferire con il composer a capsula.
- **Quando si apre / chiude**: apre `Libreria` su click del tab, pressione di `L`, o click su `Vedi in libreria →` (nel toast post-conferma e nella card HITL confermata); torna a `Chat` su click del tab `Chat` o tasto `Esc`.
- **Cosa ricorda**: la tab attiva (`chat` | `library`) è persistita in `sessionStorage` (`proto-shell-tabs:activeTab`); bozza composer, stato card HITL e lista libri restano in memoria nel parent `ShellTabs` anche cambiando tab.
- **Compensazione della simultaneità**: confermando la card HITL compaiono un banner a pillola (`Aggiunto a Letti` + `Vedi in libreria →`), il pallino sul tab `Libreria (10)` e l'evidenziazione `Aggiornato` sul libro al salto.

## Gesti e scorciatoie da tastiera
- **Click / Tap**: tab `Chat` / `Libreria (10)` nell'header; `Vedi in libreria →` su toast o card HITL confermata.
- **Tastiera**: `←` / `→` dentro il segmented `tablist`; `L` (fuori dai campi testo) alterna Chat/Libreria; `Esc` (fuori dai campi testo) chiude Libreria tornando a Chat.

## Breakpoint e larghezze (`scrollWidth === innerWidth` verificato)
| Larghezza | Header e Segmented | Chat attiva | Libreria attiva |
| --- | --- | --- | --- |
| `< 768 px` (390×844) | Segmented a piena larghezza su riga 2 dell'header sticky | 1 colonna piena (`px-4`), zero bottom bar | 1 colonna (`grid-cols-1`) |
| `768–1023 px` | Griglia 3 zone con segmented centrato su riga singola | Colonna centrata `max-w-[72ch]` (`621 px`) | Griglia 2 colonne (`max-w-4xl`) |
| `≥ 1024 px` (1280×900) | Idem; badge `Libraio` visibile accanto al titolo | Colonna centrata `max-w-[72ch]` (`621 px`) | Griglia 2 colonne (`max-w-4xl`), zero affiancamento |

## Verifiche e screenshot
- `bun run typecheck` (`shared`, `server`, `web`, `cli`): exit `0`; `bun run --cwd web build`: exit `0`.
- Playwright (Chromium headless, `0` `pageerror`, `0` overflow a `390×844` e `1280×900`, `style=A2` + smoke `style=A1`):
  - Chiuso (Chat): [shell-tabs-desktop-light-chiuso.png](shell-tabs-desktop-light-chiuso.png) · [shell-tabs-desktop-dark-chiuso.png](shell-tabs-desktop-dark-chiuso.png)
  - Feedback conferma: [shell-tabs-desktop-light-feedback.png](shell-tabs-desktop-light-feedback.png) · [shell-tabs-desktop-dark-feedback.png](shell-tabs-desktop-dark-feedback.png)
  - Aperto (Libreria): [shell-tabs-desktop-light-aperto.png](shell-tabs-desktop-light-aperto.png) · [shell-tabs-desktop-dark-aperto.png](shell-tabs-desktop-dark-aperto.png)
  - Mobile (Chat): [shell-tabs-mobile-light.png](shell-tabs-mobile-light.png) · [shell-tabs-mobile-dark.png](shell-tabs-mobile-dark.png)

## Rischi di confusione
1. **Doppio segmented su Libreria**: il segmented globale `Chat · Libreria (10)` sta sopra al filtro stato `Tutti · Letti · Da leggere`; la gerarchia di superficie (header sticky vs sheet filtri) mitiga ma resta da monitorare su mobile.
2. **Perdita di contesto visivo**: chi confronta i titoli consigliati dal Libraio con la propria libreria deve saltare avanti e indietro tra le due viste invece di tenerle sott'occhio insieme.
3. **Scroll al ritorno**: tornare da `Libreria` a `Chat` azzera lo scroll (`scrollTo(0, 0)`); in produzione conviene salvare/ripristinare l'offset della chat così l'utente non perde il punto letto.

REPORT: shell-tabs — Shell esclusiva a vista singola (`Chat` · `Libreria (10)` nell'header su ogni larghezza), colonna chat ~72ch, forme a pillola A3 su vesti A1/A2, toast compensativo con salto diretto, verificata con typecheck/build e 8 screenshot desktop/mobile.
