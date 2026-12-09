Sei un ingegnere backend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Il cuore conversazionale: CRUD chat, invio messaggio con stream SSE, persistenza che sopravvive a reload
e disconnessioni, secondo messaggio che fa `steer`. Chiude il ticket `019` in
`.scratch/wayfinder/tickets/019-chat-ed-sse.md`.

PERIMETRO — lavori in parallelo con un altro agente
Tuo: `server/src/core/chat/*` (incluso `routes.ts`, oggi uno stub vuoto) e le modifiche minime a
`server/src/core/pi/sessionHost.ts` descritte sotto. Non toccare `core/hitl/*` (ticket 020, in corso),
`core/auth/*`, `core/db/*`, `src/index.ts`, `apps/*`.
Puoi estendere `shared/src/sse.ts` / `shared/src/apps.ts` se serve, ma in modo additivo.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/019-chat-ed-sse.md` — comprese le due sezioni in fondo («Note dalla
   review», «Confermato con run reale»): contengono i difetti da non replicare e la sequenza eventi
   **misurata**.
2. `docs/research/smoke-pi-sdk.md` §2 — la sequenza reale degli eventi, con i tempi.
3. `docs/research/pi-sdk-api.md` §5 e §11 — `agent_settled`, `getContextUsage`, `abort`.
4. `docs/spec/01-core-backend.md` — *Protocollo SSE*, *Endpoint REST*, e la sezione *Pi session host*.
5. `server/src/core/pi/sessionHost.ts` — **leggi l'API che hai a disposizione** prima di scrivere:
   `init/acquire/runTurn/abort/dispose`, `AgentSessionLike`, `ChatBusyError`, `RunTurnResult`.
6. `server/src/core/auth/middleware.ts` per `AppEnv`, e `server/src/core/registry/*`.

ESTENSIONE NECESSARIA DI SESSIONHOST (decisa, non opzionale)
La decisione di prodotto è: **secondo messaggio durante un run → `steer()`**, con un run = un `turnId`.
Oggi `AgentSessionLike` non espone `steer`. Devi:
- aggiungere `steer(text: string): Promise<"queued" | "handled">` all'interfaccia (Pi lo espone);
- aggiungere `PiSessionHost.steer(userId, chatId, text)` che ritorna `"queued" | "handled" | "no_session"`;
- aggiornare il finto (`FakeAgentSession`) e i test esistenti, che devono continuare a passare.

LAVORO
1. `GET /api/apps/:appId/chats` — lista con `pendingCount` (LEFT JOIN + `count(case …)`),
   `archived`, `lastContextTokens`, ordine `updatedAt desc`.
2. `POST /api/apps/:appId/chats` — `{ agentId }` validato contro il registry; crea il path delle sessioni.
3. `GET /api/chats/:chatId/messages` — paginazione `?before=<iso>&limit=<n>` + `hasMore`, cursore
   **`createdAt` + `id` come tiebreak** (due messaggi con lo stesso timestamp non si devono perdere).
   Risposta: `{ messages, actions, activeTurnId }` — `activeTurnId` serve al client per mostrare le card
   di un turno interrotto da un reload (difetto G-41).
4. `PATCH /api/chats/:chatId` (rinomina/archivia) e `DELETE` — **`409 CHAT_BUSY`** se un turno è attivo;
   su delete: `dispose` della sessione, cascade DB, rimozione del JSONL (path verificato con
   `safeResolveUnder`).
5. `POST /api/chats/:chatId/messages` con `streamSSE`:
   - ownership, cap di lunghezza (il rate limit è già in 017);
   - **se un run è già attivo**: `piSessionHost.steer(...)` → emetti un evento `steer_queued` e **non**
     creare un nuovo `turnId`, **non** emettere `turn_start`; se `steer` risponde `"handled"` non creare
     la riga in `chat_messages`;
   - altrimenti: insert messaggio utente, `turn_start`, `acquire`, `turnRef.current = { turnId, … }`;
   - `subscribe` con il mapping: `message_update`+`text_delta` → `text_delta`; `tool_execution_start` →
     `tool_start` (etichetta presa dalla **AgentDefinition**, non hardcoded); `tool_execution_end` →
     `tool_end`; `hitl_proposed` è emesso dai tool via `emitHitlProposed`;
   - **`turn_end` solo su `agent_settled`**, con `aborted`. Mai sui `turn_end` di Pi: in un run ce ne
     sono più di uno e chiudere lì tronca lo stream;
   - a fine turno: insert messaggio assistant (`getLastAssistantText()` come fonte di verità),
     titolo al primo turno (primi ~48 caratteri), `lastContextTokens` da
     `session.getContextUsage()?.tokens` (**nullable**: se `null`, ometti il campo, non scrivere `0`);
   - `writeSSE` sempre dentro `try/catch`: su errore setta `streamClosed = true` e smetti di emettere
     (una rejection non gestita è fatale su Bun);
   - heartbeat comment ogni 15 s, con `clearInterval` in `finally`;
   - header di risposta: `X-Accel-Buffering: no` e `Cache-Control: no-cache, no-transform`;
   - `finally`: `unsubscribe()`, `release()`, `clearInterval`.
6. `POST /api/chats/:chatId/abort` — stop **esplicito**: `session.abort()`. Annota che `prompt()` **non**
   rigetta (verificato): il parziale va salvato con `⚠︎ interrotto`.
7. Timeout: usa `runTurn(...)` del host (90 s già configurato). Su `timedOut`, salva il parziale.

VERIFICA (deve essere eseguita)
- `bun run typecheck` → exit 0; `bun test` → tutto verde, inclusi i test esistenti del session host.
- con il finto (non con il provider): un test che consumi lo stream di `POST /messages` e verifichi la
  **sequenza** `turn_start → tool_start → tool_end → text_delta* → turn_end`.
- un test che mostri che con un run attivo il secondo messaggio produce `steer_queued` e **non** un
  secondo `turn_start`.
- un test: `DELETE` con turno attivo → `409`.
- un test: paginazione con due messaggi con lo **stesso** `createdAt` → nessuno perso.
- `curl -N` documentato nel report con l'output grezzo di un turno (se riesci a farlo senza consumare
  token, usando il finto in un server di test; altrimenti documenta perché no).

OUTPUT
`docs/research/chat-sse-report.md` (max ~70 righe): endpoint, contratto SSE definitivo, esiti dei test,
la riga di estensione di sessionHost, e cosa resta al ticket 021.
Ultima riga: `REPORT: chat-sse — <una riga con l'esito>`, poi stampa solo quella.
