Sei un ingegnere backend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Il motore HITL: un'azione proposta si conferma **una e una sola volta**, con il payload modificato
dall'utente, e «Conferma tutti» è **atomico**. Chiude il ticket `020` in
`.scratch/wayfinder/tickets/020-motore-hitl.md`.

PERIMETRO — lavori in parallelo con un altro agente
Tuo: `server/src/core/hitl/*` (incluso `routes.ts`, oggi uno stub vuoto). Non toccare `core/chat/*`
(ticket 019, in corso), `core/auth/*`, `core/pi/*`, `core/db/*`, `src/index.ts`, `apps/*`.
Puoi aggiungere campi a `shared/src/hitl.ts` in modo additivo (es. il tipo della risposta di errore).

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/020-motore-hitl.md` — comprese le due sezioni in fondo («Note dalla
   review»): elencano i tre difetti gravi da **non** replicare.
2. `docs/spec/01-core-backend.md` — sezione *HITL engine* (le tre regole) e la firma di `HitlHandler`
   nel *Registry*. Il tipo esiste già in `server/src/core/registry/types.ts`: **leggilo** e usa quello.
3. `docs/source/transcript.txt:6400-6700` — l'implementazione originale, da cui partire per la
   struttura e da cui **discostarsi** nei tre punti sotto.
4. `server/src/core/db/schema.ts` — la tabella `pending_actions`.

LE TRE REGOLE NON NEGOZIABILI
1. **Claim atomico, non read-then-write.** Il pattern del transcript (leggi `status`, esegui, aggiorna)
   ha una race: due tap o due dispositivi confermano due volte. Si fa:
   `UPDATE pending_actions SET … WHERE id = ? AND user_id = ? AND status = '"'"'pending'"'"'` e si controlla
   che il numero di righe modificate sia 1. Se 0: se lo stato esistente è **incompatibile** (rejected su
   confirm, confirmed su reject) → `409`; altrimenti → restituisci la riga (idempotenza).
2. **Nessun I/O di rete dentro `db.transaction`.** `db.transaction` di `bun:sqlite` è **sincrono**: un
   `await fetch()` dentro tiene il lock oltre `busy_timeout = 5000` e blocca auth e chat. Quindi:
   `handler.resolveAssets?.(payload)` **prima** della transazione, `handler.cleanup?.(assets)` **dopo**
   il commit (es. rimozione file).
3. **`editedPayload` validato.** Ogni handler dichiara `payloadSchema` (TypeBox, già nel tipo): valida e
   rispondi `400 VALIDATION` se non conforme. `mode: "update"` con `bookId` inesistente o altrui → `409`,
   mai un insert silenzioso.

LAVORO
1. `POST /api/actions/:actionId/confirm` — ownership, claim atomico, dispatch su
   `getBackendApp(appId)?.hitlHandlers[actionType]`, salvataggio di `payloadJson` (**il draft modificato**,
   non quello proposto), `resultJson`, `status`, `resolvedAt`. Handler mancante → `500` esplicito con
   `actionType` nel messaggio.
2. `POST /api/actions/:actionId/reject` — stessa logica, `reject?` opzionale dell'handler.
3. `POST /api/actions/batch-confirm` — **tutto o niente**: una sola transazione sincrona che applica tutti
   gli item; se un item fallisce, rollback completo e `409` dicendo **quale** item e perché. Gli asset di
   rete vanno risolti per tutti gli item **prima** della transazione.
4. Deduplica e ciclo di vita secondo il ticket 014: deduplica su
   `(chatId, turnId, actionType, bookId)`; **nessuna scadenza automatica**; cleanup alla cancellazione
   della chat (il cascade DB c'è già; se serve un hook, esponilo e documentalo per il ticket 019).
5. Non emettere eventi SSE da qui: `emitHitlProposed` è un canale del tool (già fornito dal `ToolContext`).
   Se ti serve notificare il client dopo un commit, il client ricarica le azioni via REST: documenta la
   scelta.

VERIFICA (con test, usando un'app finta registrata nel registry)
- doppio `confirm` sulla stessa azione → un solo effetto, seconda risposta identica (idempotenza).
- `confirm` su un'azione già `rejected` → `409`.
- `batch-confirm` con un item che fa fallire l'handler a metà → **nessuno** stato cambia.
- `confirm` di un'azione di un altro utente → `404`.
- `editedPayload` con un campo invalido → `400 VALIDATION`.
- un handler che dichiara `resolveAssets` con un `fetch` lento: si dimostra che la transazione **non**
  lo contiene (es. il tempo totale non blocca un'altra scrittura concorrente).
- `bun run typecheck` → exit 0; `bun test` → tutto verde.

OUTPUT
`docs/research/hitl-report.md` (max ~60 righe): le tre regole come sono state implementate, i test e i
loro nomi, la firma esportata, e cosa deve fare il ticket 021 (i suoi due handler).
Ultima riga: `REPORT: hitl — <una riga con l'esito>`, poi stampa solo quella.
