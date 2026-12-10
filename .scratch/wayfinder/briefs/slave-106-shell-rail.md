Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
Rispondere a una domanda di **layout**, non di stile: nel workspace Libri su desktop, chat e libreria
affiancate creano confusione. Serve un modo per **dare il centro alla chat** e far **arretrare la libreria**,
chiusa finché non serve. Tu costruisci **una** delle tre risposte: la shell **«rail»**.

Il tuo è un **prototipo usa e getta**: codice sciatto va bene, basta che si veda e si giudichi.

PERIMETRO
Scrivi **solo** in `web/src/prototype/shells/rail/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`,
`shells/index.tsx` (lo stub lo sostituisco io), né le altre shell, né `variantA*/`. Lavori in parallelo con
altri due slave.

INTERFACCIA (fissa)
`web/src/prototype/shells/rail/index.tsx` deve esportare:

```tsx
export interface ShellProps { theme: "light" | "dark"; style: "A1" | "A2" }
export function ShellRail(props: ShellProps): JSX.Element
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

LA SHELL «RAIL» — cosa deve fare
Descrive un workspace in cui la chat è il centro ma **la libreria resta a portata di pollice**, senza
occupare spazio prezioso:

- **Desktop (≥1024 px)**: chat a tutta la larghezza utile, colonna di lettura ~72ch centrata. Sul **bordo
  destro** una **striscia verticale** discreta (48–56 px), sempre visibile, con le icone: Libreria (con
  badge del conteggio), ricerca, filtri, toggle del tema.
- **Come si espande**: click sull'icona → il pannello si apre a ~380 px **restringendo** la chat; secondo
  click → torna alla striscia. `L` fa la stessa cosa. Stato ricordato per la sessione.
- **Mobile (<768 px)**: come oggi, una colonna con tab in basso; la striscia **non** esiste.
- **1024–1279 px**: valuta se la striscia basta o se il pannello deve essere overlay (la chat è già stretta);
  dichiara la scelta.
- La striscia non deve coprire l'input né contendere l'attenzione: icone piccole, colore secondario, evidenza
  solo sull'attivo.

STATO DA MOSTRARE
1. **striscia sola** (chat larga, icone a destra);
2. **pannello espanso** (chat ancora usabile, libreria con i 10 libri);
3. cosa succede quando arriva una card HITL con il pannello chiuso (pallino sulla striscia? il pannello si
   apre?).
Il click sulle icone deve funzionare davvero.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- Screenshot in `docs/research/shell-rail-desktop-<theme>-<stato>.png` (stati: chiuso, aperto) e
  `shell-rail-mobile-<theme>.png`, a 1280×900 e 390×844. Usa Playwright, come gli altri.
- Nel report: **a quali larghezze** cambia il comportamento, e come si apre/chiude (elenco dei gesti e dei
  tasti).

OUTPUT
`docs/research/shell-rail-report.md` (max ~40 righe): il modello di interazione (quando si apre, quando si
chiude, cosa ricorda), la tabella dei breakpoint, gli screenshot, e i rischi di confusione che vedi.
Ultima riga: `REPORT: shell-rail — <una riga>`, poi stampa solo quella.
