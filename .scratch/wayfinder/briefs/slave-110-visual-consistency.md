Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

Il committente ha approvato il **composer** («la barra per scrivere i messaggi è ottima così») e chiede che
**tutto il resto** gli somigli. Oggi l'interfaccia ha stili misti e alcune parti risultano «dure».

Testo suo, da cui partire:
> «il range per l'estensione della libreria è ancora poco: prima di farla partire full screen vorrei dessi
> più tempo, falla allargare fino al 65% della dimensione · la barra per scrivere i messaggi è ottima così,
> ma le altre barre no · in generale gli stili sono un po' diversi, alcuni sono più "duri" · la top bar è
> scura, deve avere un colore più chiaro · la parte chat occupa poco spazio anche quando la libreria è
> chiusa: vorrei occupasse più spazio orizzontalmente e che avesse una scroll bar più bella»

## Perimetro

Tuo: `web/src/core/theme/tokens.css`, `web/src/core/layout/AppHeader.tsx`,
`web/src/core/layout/WorkspaceShell.tsx`, `web/src/core/ui/*` (solo per uniformare forma/raggi),
`web/src/apps/books/BooksApp.tsx` (solo la testata del pannello), `web/src/core/chat/HistoryDrawer.tsx`
(solo lo stile della testata).
**Non** toccare `web/src/core/chat/ChatWorkspace.tsx` né `useChatStream.ts` né il server: un altro worker
sta rifacendo il rendering dei messaggi in parallelo. Se devi cambiare qualcosa lì, segnalalo nel report.

## Lavoro

1. **Soglia della libreria: 55% → 65%.** In `WorkspaceShell.tsx` c'è `COLLAPSE_FRACTION = 0.55` (e un tetto
   assoluto di 760 px). Porta la frazione a **0.65** e alza il tetto a **~900 px** in modo che su schermi
   normali sia la frazione a comandare. Verifica che l'isteresi (40 px) resti sensata.
2. **Top bar più chiara.** Oggi `AppHeader` usa `background: var(--bg-canvas)` e si confonde con il foglio.
   Fallo stare su **`--bg-surface`** (bianco in chiaro, superficie in scuro), con una separazione **morbida**
   sotto (ombra corta, non hairline netta), stessa famiglia del composer. Deve sembrare «sollevata», non
   incollata.
3. **Uniformare le barre allo stile del composer.** Il composer è il riferimento: capsula, raggi generosi,
   nessun bordo netto, ombra soffice, alone dell'accento solo al focus. Applicalo a: testata del pannello
   libreria (il segmented Letti/Da leggere, la ricerca, i chip), riga dei filtri, barra inferiore mobile
   (`BottomTab`), testata del cassetto cronologia. Sostituisci i bordi/riquadri «duri» con superfici e
   ombre: **niente card dentro card** e niente doppio contorno.
4. **La chat deve usare più larghezza.** Oggi è una colonna `--reading-column` stretta anche a pannello
   chiuso. Introduci due misure: **larga quando il pannello è chiuso** (fino a ~96ch / 1000 px) e
   **stretta 72ch quando è aperto**; la colonna resta centrata. Vale anche per il caso «pannello aperto ma
   piccolo». Il testo non deve diventare una riga da 1400 px.
5. **Scrollbar più bella.** Definisci una utility `.scroll-slim` in `tokens.css`: barra verticale sottile
   (6–8 px), manico arrotondato con `color-mix` sulla tinta del testo, trasparente a riposo, visibile su
   hover/scroll. Applica la classe dove puoi (pannello, cassetto); **l'area messaggi la applicherà l'altro
   worker** — lascia l'utility pronta e documentata.
6. **Coerenza dei token**: se aggiungi variabili, **solo additive** e con nomi `--ui-*` per le cose nuove;
   non riscrivere le esistenti (l'altro worker le usa).

## Vincoli

- Funziona su **entrambi i temi** e con i **cinque accenti** (`data-accent`). Prova almeno verde e blu.
- Nessuna animazione oltre alle transizioni già presenti; nessuna nuova dipendenza.
- `bun run typecheck` exit 0, `bun test` **146 verdi**, `bun --cwd web run build` ok.
- Responsività invariata: <768 px una colonna, ≥1024 px chat + pannello.

## Come vedere l'app senza spendere token

Popola un DB di prova con una conversazione finta (niente LLM):
```bash
export DATA_DIR=/tmp/ui-visual DB_PATH=/tmp/ui-visual/app.db AGENT_DIR=/tmp/ui-visual/agent
export BETTER_AUTH_SECRET=0123456789012345678901234567890123456789
export BETTER_AUTH_URL=http://127.0.0.1:5173 TRUSTED_ORIGINS=http://127.0.0.1:5173
export SIGNUP_MODE=invite INVITE_CODE=invito-di-prova-123
export LLM_PROVIDER=opencode-go LLM_MODEL=deepseek-v4.1-flash OPENCODE_API_KEY=sk-fake GOOGLE_BOOKS_API_KEY=sk-fake
mkdir -p $DATA_DIR/agent && bun run server/src/index.ts & bun --cwd web dev &
```
Registrati dalla UI, crea una chat via `POST /api/apps/books/chats`, e inserisci a mano un messaggio utente,
uno assistente e qualche libro con `bun -e` + `bun:sqlite` (schema in `server/src/core/db/schema.ts`).
Playwright è già installato: usa `executablePath: C:/Users/gabri/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe`.

## Consegna

Screenshot in `docs/research/visual-<zona>-<theme>.png` per: top bar, pannello aperto a 560 e a ~880 px
(mostra che NON va ancora full screen), chat chiusa a pannello (larghezza), tema scuro. Più
`docs/research/visual-report.md` (max 40 righe) con: i valori usati (raggi, ombre, tinte), la nuova soglia,
la larghezza della colonna nei due casi, e cosa hai lasciato all'altro worker.
Ultima riga: `REPORT: visual — <una riga>`, poi stampa solo quella.

## PORTS (lavori in parallelo sullo stesso repo)

Usa **PORT=3000** per il server e **5173** per Vite. L'altro worker usa 3100/5273: non toccare quelle porte,
non fermare i suoi processi. `bun run build` può sovrapporsi al suo: se `web/dist` risulta in uso, rilancia.
