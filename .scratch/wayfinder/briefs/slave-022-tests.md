Sei un ingegnere che scrive test. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Dimostrare con comandi che le **11 invarianti** del progetto valgono. Chiude il ticket `022` in
`.scratch/wayfinder/tickets/022-test-core-e-libri.md`. Questa è la condizione di uscita di M0: senza
questo, il backend non è «testato».

COSA ESISTE GIÀ (non riscrivere)
`bun test` oggi dà **36 pass**: session host (pool, mutex, steer, path traversal), motore HITL (claim
atomico, atomicità batch, validazione), chat/SSE. Esiste `server/src/core/pi/fakeSession.ts` con un
`FakeAgentSession` che emette eventi programmati. Guarda cosa c'è prima di aggiungere.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/022-test-core-e-libri.md` — comprese le sezioni in fondo.
2. La **Resolution** del ticket `012-strategia-di-test.md`: contiene le 11 invarianti, il confine del
   mock e la regola «un test per invariante, ognuno con il nome dell'invariante».
3. `docs/research/google-books.md` — i casi che il ranking sbaglia: servono come fixture.
4. `docs/research/books-report.md` (prodotto dal ticket 021) — sapere cosa testare.
5. `docs/spec/02-books.md` — i 4 tool e gli handler.

LAVORO
1. Helper di test condivisi in `server/src/core/testing/` (o dove sono già gli altri):
   - DB SQLite temporaneo con migration applicate e cleanup per test;
   - un'app finta registrata nel registry con un `actionType` di prova (serve per isolare il motore HITL);
   - `booksFixtures.ts`: risposte Google Books **salvate**, incluse le brutte: senza copertina, senza
     ISBN, edizione inglese, doppione ebook/cartaceo, `Audio-eBook`, placeholder di copertina piccolo.
2. Un test per **ognuno** dei 11 invarianti, con il nome dell'invariante nel titolo del test. Ecco la
   lista, dalla Resolution del ticket 012: isolamento A/B su ogni endpoint · `confirm` idempotente ·
   `batch-confirm` atomico · i tool di scrittura non toccano il dominio · secondo messaggio = `steer`
   senza corrompere il turno · sequenza SSE `turn_start → (tool_start → tool_end)* → text_delta* →
   turn_end` · delete chat → cascade + JSONL rimosso · ordinamento libreria con `timestamp_ms` ·
   libro senza `externalId` non duplicabile · copertina non ammessa rifiutata · tool attivi = esattamente
   quelli dichiarati.
3. Aggiungi i test che le review avevano elencato e che potrebbero mancare: `signupGate` (403/200),
   401 su ogni endpoint senza cookie, `GET /api/books/covers/:file` con/senza cookie e con cookie di un
   altro utente, disconnessione a metà stream con salvataggio del messaggio, `POST /abort`, paginazione
   ai confini, cap sul prompt, path traversal sulle copertine.
4. `bun run smoke` — script **fuori** dalla suite (`docs/research/smoke/` ha già gli esempi): usa l'SDK
   reale con una copia di `agentDir` e verifica che `agent_settled` arrivi una volta dopo i
   `tool_execution_end`. Deve essere un comando separato, documentato, che consuma pochi token e che
   **non** fa parte di `bun test`.
5. Script e2e `scripts/e2e.sh` (bash + curl): login → crea chat → messaggio → attende `turn_end` →
   trova le `pending_actions` → conferma → legge la libreria. Deve accettare `BASE_URL` da env, così si
   può lanciare sia contro `http://127.0.0.1:3000` sia contro il container sul mate.

VERIFICA
- `bun test` verde, **in meno di 30 secondi**, senza rete e senza chiavi API.
- `bun run smoke` funziona (documenta l'output) e non è dentro `bun test`.
- `scripts/e2e.sh` funziona in locale contro un server avviato con il finto (documenta).
- aggiorna `docs/spec/90-gaps.md`: per ogni difetto che ora ha un test, aggiungi «coperto da test» nella
  colonna pertinente (non cancellare la riga: annotala).
- ogni test ha un nome che dice l'invariante, non la funzione.

OUTPUT
`docs/research/test-report.md` (max ~60 righe): tabella invariante → nome del test → esito; durata della
suite; come si lanciano smoke ed e2e; cosa resta scoperto e perché.
Ultima riga: `REPORT: tests — <una riga con l'esito>`, poi stampa solo quella.
