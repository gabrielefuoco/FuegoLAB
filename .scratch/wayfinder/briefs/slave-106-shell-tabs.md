Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
Rispondere a una domanda di **layout**, non di stile: nel workspace Libri su desktop, chat e libreria
affiancate creano confusione. Serve un modo per **dare il centro alla chat** e far **arretrare la libreria**,
chiusa finché non serve. Tu costruisci **una** delle tre risposte: la shell **«tabs»**.

Il tuo è un **prototipo usa e getta**: codice sciatto va bene, basta che si veda e si giudichi.

PERIMETRO
Scrivi **solo** in `web/src/prototype/shells/tabs/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`,
`shells/index.tsx` (lo stub lo sostituisco io), né le altre shell, né `variantA*/`. Lavori in parallelo con
altri due slave.

INTERFACCIA (fissa)
`web/src/prototype/shells/tabs/index.tsx` deve esportare:

```tsx
export interface ShellProps { theme: "light" | "dark"; style: "A1" | "A2" }
export function ShellTabs(props: ShellProps): JSX.Element
```

ESISTE GIÀ
- `web/src/prototype/fixtures.ts` — i dati (10 libri, messaggio utente, markdown con tabella e formula, card
  HITL). **Usa questi.**
- `web/src/prototype/variantA2/` e `variantA1/` — le due vesti **approvate**: lì trovi markup, classi e CSS
  da cui copiare l'aspetto di chat, libreria e card. **Copia da lì**, non reinventare lo stile: la domanda
  è il layout.
- `web/src/prototype/variantA3/` — la variante scartata **per i colori**, ma il committente ha **tenuto la
  forma a pillole**: chip, badge e bottoni come pillole morbide (raggio pieno), voto in un cerchio tinto,
  stepper a capsula. **Prendi la forma, non i colori.** Colori: quelli di A1/A2.

COSA LEGGERE PRIMA
1. `~/.agents/skills/prototype/SKILL.md` e `UI.md`.
2. `.scratch/wayfinder/tickets/106-layout-del-workspace.md` — la domanda e i vincoli.
3. `web/src/core/theme/tokens.css` — i token dei due temi.

LA SHELL «TABS» — cosa deve fare
La risposta più radicale alla confusione: **non affiancare mai niente**.

- **Ogni larghezza**: una sola vista alla volta, scelta da un **segmented** nell'header: `Chat` ·
  `Libreria (10)`. Anche su desktop: nessuna colonna, nessun pannello, nessuna striscia.
- La vista attiva occupa **tutta** la larghezza, con colonna di lettura ~72ch centrata su desktop (la chat
  non diventa larga 1400 px: il testo respira).
- **Mobile**: identico, con il segmented nell'header al posto della bottom bar a due tab — scegli tu quale
  dei due è meglio e dichiaralo nel report.
- Stato attivo ricordato per la sessione; il conteggio della libreria sta nel segmented.
- Il costo dichiarato: **perdi la simultaneità** (non vedi il libro apparire mentre la chat conferma).
  Compensala con un **feedback**: es. una riga o un toast «Aggiunto a Letti — vedi in libreria» che porta
  alla tab.

STATO DA MOSTRARE
1. `Chat` attiva; 2. `Libreria` attiva; 3. il feedback dopo una conferma, con la possibilità di saltare alla
libreria. Il segmented deve funzionare davvero.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- Screenshot in `docs/research/shell-tabs-desktop-<theme>-<stato>.png` (stati: chiuso, aperto) e
  `shell-tabs-mobile-<theme>.png`, a 1280×900 e 390×844. Usa Playwright, come gli altri.
- Nel report: **a quali larghezze** cambia il comportamento, e come si apre/chiude (elenco dei gesti e dei
  tasti).

OUTPUT
`docs/research/shell-tabs-report.md` (max ~40 righe): il modello di interazione (quando si apre, quando si
chiude, cosa ricorda), la tabella dei breakpoint, gli screenshot, e i rischi di confusione che vedi.
Ultima riga: `REPORT: shell-tabs — <una riga>`, poi stampa solo quella.
