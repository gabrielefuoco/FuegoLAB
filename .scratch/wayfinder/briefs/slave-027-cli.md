Sei un ingegnere che scrive una CLI. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
`pos` esiste: un agente AI esterno (o tu da terminale) legge metriche e registra dati **parlando con l'API**,
con un token personale. Chiude il ticket `027` in `.scratch/wayfinder/tickets/027-cli.md`.

PERIMETRO
Tuo: `cli/**` (il workspace esiste con uno stub `src/index.ts`). Nient'altro.
Non toccare `server/**`, `web/**`, `shared/**` (se manca un DTO, costruiscilo dentro `cli/`).

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/027-cli.md`.
2. `docs/spec/04-cli.md` — **è stato riscritto dopo la decisione**: la CLI parla HTTP con token, non tocca
   il DB. Contiene l'elenco dei comandi e le regole di output.
3. `docs/research/api-tokens-report.md` — come si crea un token, come si usa in `curl`, quali scope.
4. `docs/research/fitness-service-report.md` — le route `/api/fitness/*` e i DTO che esistono.
5. `shared/src/fitness.ts`, `shared/src/books.ts` — i tipi delle risposte (li puoi importare).

LAVORO
1. **Nessuna dipendenza pesante**: `Bun.argv` o `node:util parseArgs`, `fetch`, e basta. Il workspace `cli/`
   importa solo `@personal-os/shared`.
2. **Config e credenziali**: `pos auth login --token pos_… [--url https://…]` salva in
   `~/.config/pos/credentials.json` con permessi `600` (su Windows documenta l'equivalente e non fallire
   se i permessi non sono applicabili). `pos auth status` mostra utente e scope decodificando la risposta
   `GET /api/tokens` (o un endpoint `whoami` se esiste); `pos auth logout` cancella il file.
   L'URL di default è `https://mate.hyena-alphard.ts.net:8444`, sovrascrivibile con `--url` o `POS_URL`.
3. **Comandi** (tutti con `--json`): `gym exercises`, `gym history`, `gym suggest`, `gym log-set`,
   `gym metrics`, `diet status`, `diet checkin`, `diet search`, `diet recipe calc`, `books list`.
   Ogni comando mappa su una rotta REST reale: **leggile nel codice del server** (`apps/fitness/index.ts`,
   `apps/books/index.ts`) e usa quelle. Se una rotta che serve non esiste, **non** inventarla: dillo nel
   report e implementa il comando come `not implemented` con un errore chiaro.
4. **Comportamento**: exit code 0 su successo, 1 su errore applicativo, 2 su uso sbagliato; messaggi su
   `stderr`; con `--json` **niente** output umano su `stdout` (solo JSON valido, una riga o un array).
   Errori HTTP: `401` → «token non valido o scaduto, esegui `pos auth login`»; `403` → «il token non ha lo
   scope `write`»; `429` → «troppe richieste».
5. `pos --help` e `pos <gruppo> --help` devono funzionare e stare entro 60 righe di output.

VERIFICA (reale, contro l'istanza sul mate)
- `pos auth login` con un token vero creato via API, poi `pos books list --json` → array JSON valido.
- `pos gym metrics --group chest --json` → JSON valido (o `[]` se non ci sono dati).
- un comando di scrittura con un token **senza** scope `write` → exit ≠ 0 e il messaggio giusto.
- `pos <qualcosa di inesistente>` → exit 2 e usage su `stderr`.
- `bun run typecheck` → exit 0 (il workspace `cli` è già incluso nel typecheck della root).
- **documenta i comandi eseguiti e l'output**, e cancella il token di prova alla fine (`DELETE
  /api/tokens/:id`), scrivendolo nel report.

OUTPUT
`docs/research/cli-report.md` (max ~60 righe): comandi implementati, tabella comando → rotta REST, esiti
delle verifiche reali, cosa non esiste lato server e quindi resta `not implemented`, e come si crea un
token per un agente AI.
Ultima riga: `REPORT: cli — <una riga con l'esito>`, poi stampa solo quella.
