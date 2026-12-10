Sei un ingegnere frontend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Due cose che rendono l'app leggibile, e che i prototipi di design useranno:
1. **tema chiaro e scuro** entrambi disponibili, con i valori centralizzati in un punto solo;
2. **tutte le stringhe di UI** in un catalogo unico, fuori dai componenti;
3. **markdown e formule** renderizzati nelle risposte dell'agente.

Chiudono i ticket `101` e `102` di `.scratch/wayfinder/tickets/` (mappa 2). Falli **in quest'ordine**: prima
i token e il catalogo, poi il markdown (che deve usare i token nuovi).

CONTESTO: il servizio è in produzione e funziona; stai toccando solo il frontend.
`web/src/core/` è il Core condiviso, `web/src/apps/books/` e `web/src/apps/fitness/` le due app. Oggi
`bun test` ha **132 test verdi** e `bun run typecheck` è pulito: devono restare verdi.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/101-tema-e-stringhe.md` e `102-markdown-katex.md`.
2. `.scratch/wayfinder/map-2-design.md` — il contesto e l'ordine.
3. `web/src/core/theme/tokens.css` e `ThemeProvider.tsx` — lo stato attuale.
4. `docs/spec/05-web.md` — design system e vincoli visivi.
5. `docs/research/web-core-report.md` — primitive e contratti del Core.

LAVORO — 101 (tema e stringhe)
1. `tokens.css`: i valori attuali diventano il tema **scuro** su `:root`; aggiungi `[data-theme="light"]`
   con una palette chiara coerente (non «gli stessi colori schiariti»: superfici bianche, hairline visibili,
   testo quasi nero, accenti che reggono sul bianco). Gli accenti `[data-accent]` devono avere valori
   **per entrambi** i temi. Nessun colore hardcoded nei componenti dopo il tuo lavoro.
2. `ThemeProvider`: modalità `system | light | dark`, persistita, applicata su `<html>` prima del primo
   render (zero flash bianco/nero), fallback `prefers-color-scheme`. Toggle raggiungibile dal profilo nel
   Launcher (accanto al selettore accento).
3. `web/src/core/i18n/strings.it.ts`: catalogo tipizzato, chiavi stabili a due livelli al massimo, e helper
   `t(chiave, params?)`. **Ogni** stringa visibile migra lì: Launcher, login, chat (placeholder, pulsanti,
   stati), carosello, libreria, dettaglio, fitness. Non lasciare testo italiano nei `.tsx`.
4. **Misura il contrasto** delle coppie principali in entrambi i temi (testo su canvas, secondario su
   canvas, accento su canvas) e scrivi i valori nel report. Devono superare 4.5:1 sul testo normale.

LAVORO — 102 (markdown e formule)
5. `web/src/core/markdown/Markdown.tsx` con `react-markdown` + `remark-gfm` + `remark-math` +
   `rehype-katex` e il CSS di `katex`. Stilizzato **con i token** (niente colori propri, niente libreria di
   temi esterna).
6. Copre: paragrafi, grassetto/corsivo, liste, titoli scalati dentro la bolla, link (esterni con
   `rel="noopener noreferrer"` e `target="_blank"`), codice inline, blocchi `pre` scrollabili, tabelle con
   overflow orizzontale, citazioni, formule `$…$` e `$$…$$` (con scroll orizzontale se larghe).
7. **Niente HTML raw**: non usare `rehype-raw`.
8. Usalo per i messaggi **assistant** in `ChatWorkspace`; il messaggio utente resta testo semplice.
9. **Streaming**: durante il `text_delta` il markdown è incompleto. Scegli e documenta: o renderizzi il
   markdown anche a metà (accettando che si aggiusti), o mostri testo semplice durante lo stream e il
   markdown al `turn_end`. La seconda evita i salti; valuta cosa si vede meglio.

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → **132 verdi** (i tuoi nuovi eventualmente in più);
  `bun --cwd web run build` → ok.
- test unitari per la parte pura: risoluzione della modalità tema (system → light/dark), lookup del
  catalogo (chiave mancante → fallback visibile, non crash).
- sul browser (Playwright, come nei ticket precedenti): `/`, `/books`, `/fitness` in chiaro **e** in scuro,
  con una chat che contiene elenco + tabella + blocco di codice + una formula. Screenshot nel report.
- `grep` finale: nei `.tsx` non deve restare testo italiano fuori dal catalogo (`grep -rn` e mostra il
  risultato).

OUTPUT
`docs/research/readability-report.md` (max ~70 righe): token dei due temi, misure di contrasto, elenco delle
stringhe migrate, come funziona il markdown (e la scelta fatta per lo streaming), esiti dei test, e le due
cose che i prototipi (ticket 103) potranno assumere come date.
Ultima riga: `REPORT: readability — <una riga con l'esito>`, poi stampa solo quella.
