Sei un designer-ingegnere che rifinisce un'interfaccia. Lavori in un **worktree isolato** sulla tua branch.

Il committente ha visto l'app e ha detto, testualmente:
> «la barra dei messaggi è ancora bruttissima · la parte della libreria idem, è separata malissimo»

Il tuo compito è **solo grafico**: migliorare la resa di due zone. Non cambiare il modello di layout, non
toccare il backend, non aggiungere dipendenze.

## Perimetro

- Lavori SOLO nel tuo worktree (la radice che contiene `web/`, `server/`, `docs/`).
- Tocca solo `web/src/core/chat/ChatWorkspace.tsx`, `web/src/core/chat/markdown.css` (se serve),
  `web/src/core/layout/WorkspaceShell.tsx`, `web/src/core/layout/AppHeader.tsx`,
  `web/src/apps/books/BooksApp.tsx`, `web/src/core/i18n/strings.it.ts` (solo se aggiungi una stringa) e
  i token in `web/src/core/theme/tokens.css` (**in modo additivo**: puoi aggiungere variabili, non
  riscriverle tutte, perché un altro worker sta lavorando in parallelo sulle stesse zone su un'altra branch).
- **Non** toccare `server/**`, `docs/spec/**` (la specifica è il contratto), né le route.

## I due difetti, per come si vedono

1. **La barra del messaggio** (in basso). Oggi: una striscia bianca a tutta larghezza; dentro, una capsula
   chiara e, DENTRO la capsula, un **rettangolo con un bordo netto blu** — è il `textarea` che riceve il
   `:focus-visible` di sistema. Sembra un campo di testo di Windows incollato in una pillola. Il bottone
   invio è un cerchio slavato. Deve diventare un **composer**: superficie coerente con il resto, capsula
   pulita, **zero bordi interni**, indicatore di focus soffice (alone, non linea), invio pieno e leggibile,
   ombra che si alza appena al focus. Niente "barra separata dal foglio": deve appartenere alla chat.
2. **Il pannello Libreria**. Oggi: un blocco bianco incollato al bordo destro, che comincia sotto la barra
   e finisce fuori schermo; la testata («Libreria 0» + X) galleggia; il confine con la chat è una riga
   secca senza profondità; i controlli (segmented Letti/Da leggere, ricerca, chip) sembrano appoggiati.
   Deve leggersi come un **pannello** vero: cornice riconoscibile, testata che sta nella cornice, stacco
   dal foglio della chat con **profondità** (ombra o tinta) invece di una linea secca, contenuto che
   comincia con un margine coerente, e i controlli raggruppati con gerarchia (ricerca e chip non
   competono con il segmented).

## Diagnosi già fatta (non perdere tempo a rifarla)

- Il rettangolo blu è l'outline `:focus-visible` del `textarea`: si elimina con
  `focus-visible:outline-none` (il `focus:outline-none` attuale non basta) e si sostituisce con un alone
  sul **contenitore** (`focus-within:ring-2 ring-[var(--accent-soft)]`), non sul campo.
- Il pannello ha `bg-[var(--bg-surface)]` e `border-l border-[var(--border-subtle)]`: la riga secca è
  quella. Il committente vuole **profondità**, non una linea (l'accento attuale è blu, il tema è crema).
- `--radius-*`, `--shadow-soft`, `--shadow-lift`, `--reading-column` esistono già nei token.

## Cosa consegnare

1. Le modifiche sul tuo worktree, che devono **compilare**: `bun install` (una volta), poi
   `bun run typecheck` exit 0 e `bun --cwd web run build` ok. I **146 test** devono restare verdi
   (`bun test`).
2. Screenshot **prima/dopo** delle due zone, in chiaro e in scuro, con una conversazione visibile:
   `docs/research/polish-<lettera>-{composer,panel}-{light,dark}.png` + `polish-<lettera>-mobile.png`.
3. `docs/research/polish-<lettera>-report.md` (max 40 righe): cosa hai cambiato e perché, i valori usati
   (ombre, raggi, tinte), e cosa il master deve sapere per unire il tuo lavoro con l'altro.

## Come vedere l'app senza spendere token LLM

Non serve il modello: popola un DB di prova con una conversazione finta.

```bash
export DATA_DIR=/tmp/ui-<lettera> DB_PATH=/tmp/ui-<lettera>/app.db AGENT_DIR=/tmp/ui-<lettera>/agent
export BETTER_AUTH_SECRET=0123456789012345678901234567890123456789
export BETTER_AUTH_URL=http://127.0.0.1:5173 TRUSTED_ORIGINS=http://127.0.0.1:5173
export SIGNUP_MODE=invite INVITE_CODE=invito-di-prova-123
export LLM_PROVIDER=opencode-go LLM_MODEL=deepseek-v4.1-flash OPENCODE_API_KEY=sk-fake GOOGLE_BOOKS_API_KEY=sk-fake
mkdir -p $DATA_DIR/agent
bun run server/src/index.ts &        # porta 3000, applica le migration
bun --cwd web dev &                  # porta 5173, proxa /api
```

Poi registra un utente dalla UI (`http://127.0.0.1:5173`, codice invito sopra), crea una chat con
l'endpoint `POST /api/apps/books/chats` (cookie di sessione) e inserisci a mano un messaggio utente, uno
assistente e una card HITL pendente con `sqlite3` (o `bun -e` + `bun:sqlite`) nelle tabelle
`chat_messages` e `pending_actions` — la forma è in `server/src/core/db/schema.ts`. Così vedi markdown,
card e carosello senza una sola chiamata al modello.

Per gli screenshot usa Playwright: `bun add -d playwright` nel worktree e imposta
`executablePath` su `C:/Users/gabri/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe`
(il browser è già installato, non scaricarne un altro).

## Regole

- Niente animazioni, niente nuove librerie UI: solo React + Tailwind + i token.
- Il risultato deve reggere **entrambi i temi** e i **cinque accenti** (`data-accent`), non solo il verde/blu.
- Non peggiorare la responsività: <768 px una colonna, ≥1024 px chat + pannello.
- Ultima riga del report: `REPORT: polish-<lettera> — <una riga>`, poi stampa solo quella.
