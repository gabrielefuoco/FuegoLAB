Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
Rispondere a una domanda di **layout**, non di stile: nel workspace Libri su desktop, chat e libreria
affiancate creano confusione. Serve un modo per **dare il centro alla chat** e far **arretrare la libreria**,
chiusa finché non serve. Tu costruisci **una** delle tre risposte: la shell **«focus»**.

Il tuo è un **prototipo usa e getta**: codice sciatto va bene, basta che si veda e si giudichi.

PERIMETRO
Scrivi **solo** in `web/src/prototype/shells/focus/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`,
`shells/index.tsx` (lo stub lo sostituisco io), né le altre shell, né `variantA*/`. Lavori in parallelo con
altri due slave.

INTERFACCIA (fissa)
`web/src/prototype/shells/focus/index.tsx` deve esportare:

```tsx
export interface ShellProps { theme: "light" | "dark"; style: "A1" | "A2" }
export function ShellFocus(props: ShellProps): JSX.Element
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

LA SHELL «FOCUS» — cosa deve fare
Descrive un workspace in cui **la chat è il centro** e la libreria non è sempre presente:

- **Desktop (≥1024 px)**: la chat occupa **tutta** la larghezza utile, con una colonna di lettura sensata
  (max ~72ch) centrata. La libreria **non è affiancata**: si apre come **pannello laterale** (drawer, 380–440
  px) sopra o accanto alla chat, quando l'utente lo chiede.
- **Come si apre**: un pulsante discreto nell'header («Libreria», con l'icona) che mostra anche il conteggio;
  una **scorciatoia da tastiera** (`L`, documentata a schermo in un suggerimento); e il pannello si apre
  **da solo** quando serve — es. dopo aver confermato una card, o quando l'utente clicca «vedi in libreria»
  su una ricevuta.
- **Come si chiude**: pulsante di chiusura, `Esc`, e click fuori. Ricorda lo stato per la sessione.
- **Non deve mai coprire l'input della chat**: il pannello aperto **restringe** la chat, non la copre (a
  meno che tu non sia sotto i 1024 px, dove diventa overlay).
- **Mobile (<768 px)**: come oggi — chat o libreria, tab in basso.
- Su **1024–1279 px** il pannello può essere overlay (la chat è già stretta); dichiara la scelta.

STATO DA MOSTRARE
Il prototipo deve far vedere **tre stati**, perché è la domanda:
1. **chiuso** (chat al centro, header con «Libreria 10»);
2. **aperto** (pannello laterale con la libreria, chat ancora usabile);
3. **transizione**: cosa succede quando arriva una card HITL mentre il pannello è chiuso (la chat resta
   il centro? il pannello si apre da solo sul libro toccato?).

Fai in modo che chi guarda possa provarli: il pulsante «Libreria» deve funzionare davvero nel prototipo.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- Screenshot in `docs/research/shell-focus-desktop-<theme>-<stato>.png` (stati: chiuso, aperto) e
  `shell-focus-mobile-<theme>.png`, a 1280×900 e 390×844. Usa Playwright, come gli altri.
- Nel report: **a quali larghezze** cambia il comportamento, e come si apre/chiude (elenco dei gesti e dei
  tasti).

OUTPUT
`docs/research/shell-focus-report.md` (max ~40 righe): il modello di interazione (quando si apre, quando si
chiude, cosa ricorda), la tabella dei breakpoint, gli screenshot, e i rischi di confusione che vedi.
Ultima riga: `REPORT: shell-focus — <una riga>`, poi stampa solo quella.
