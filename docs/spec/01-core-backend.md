# 01 · Core backend

Riferimento codice: `transcript.txt:1086-1744` (schema, registry, sessionHost, tool, SSE) e
`transcript.txt:5308-7045` (implementazione completa) e `transcript.txt:9306-9653` (schema Better Auth).

## Stack

| Livello   | Scelta                        | Note                                                            |
| --------- | ----------------------------- | --------------------------------------------------------------- |
| Runtime   | Bun 1.4.x                     | `bun:sqlite` nativo, TypeScript nativo, `Bun.file`/`Bun.write`    |
| HTTP      | Hono **5.0**                  | REST + `streamSSE` + `serveStatic` + SPA fallback                 |
| DB        | SQLite + Drizzle ORM 0.45     | WAL, `foreign_keys=ON`, `busy_timeout=5000` (transcript 538–600)  |
| Auth      | Better Auth **1.7.30**        | adapter Drizzle SQLite, email+password, cookie `__Secure-`        |
| Agenti    | `@earendil-works/pi-coding-agent` 1.8.0 | `createAgentSession` + `SessionManager` + `DefaultResourceLoader` |
| Validazione | TypeBox 1.4                 | stessa libreria usata dai custom tool di Pi                       |

Le versioni sono quelle **risolte** da `bun install`, non quelle scritte nella spec originale
(`docs/research/smoke-pi-sdk.md`).

## Albero

```
server/
  drizzle.config.ts
  drizzle/                      # SQL generato, committato
  src/
    index.ts                    # entrypoint Hono
    core/
      env.ts                    # ⚠️ citato ma mai scritto — vedi 90-gaps G-21
      db/{client.ts,schema.ts,migrate.ts}
      auth/{auth.ts,middleware.ts}
      registry/{types.ts,index.ts}
      pi/{sessionHost.ts,paths.ts}  # sessionHost.ts = alias di providers/pi/adapter.ts
      providers/{types.ts,registry.ts,defaultHost.ts, pi/{adapter.ts,translate.ts}}
      chat/routes.ts
      hitl/routes.ts
    apps/<appId>/               # schema.ts, service, tools.ts, hitlHandlers.ts, prompt.ts, index.ts
```

## Modello dati di piattaforma

Quattro tabelle Better Auth (`user`, `session`, `account`, `verification`) + tre tabelle Core.
Lo schema definitivo è in `transcript.txt:9306-9506`.

```ts
user            id, name, email(unique), emailVerified, image, accentColor, timestamps
session         id, expiresAt, token(unique), ipAddress, userAgent, userId→user
account         id, accountId, providerId, userId→user, password, tokens…
verification    id, identifier, value, expiresAt, timestamps

chat_sessions   id, userId→user, appId, agentId, title, piSessionPath,
                archived, lastContextTokens, lastSeq, createdAt, updatedAt
                idx (userId, appId, archived, updatedAt)

chat_messages   id, chatId→chat_sessions (cascade), turnId, role('user'|'assistant'),
                content, toolSummaryJson, seq, clientMessageId, createdAt
                idx (chatId, createdAt) · uniq (chatId, seq)
                uniq (chatId, clientMessageId) WHERE clientMessageId IS NOT NULL

chat_turns      id, chatId→chat_sessions (cascade), userId→user (cascade),
                status('running'|'completed'|'aborted'|'failed'), startedAt,
                lastHeartbeatAt, finishedAt, assistantMessageId→chat_messages (set null),
                steerCount, errorCode, errorMessage
                idx (chatId, status) · uniq (chatId) WHERE status = 'running'

pending_actions id, userId→user, appId, chatId→chat_sessions (cascade), turnId,
                actionType, payloadJson, resultJson,
                status('pending'|'confirmed'|'rejected'|'expired'), createdAt, resolvedAt,
                requestId, payloadHash, dedupeKey
                idx (chatId, turnId) · idx (userId, appId, status) · idx (userId, requestId)
                uniq (chatId, turnId, actionType, dedupeKey) WHERE status = 'pending'
```

**Ordine dei messaggi (ticket 122):** la chiave è `chat_messages.seq`, un contatore monotono per chat
tenuto da `chat_sessions.last_seq` e incrementato in transazione `IMMEDIATE` (`insertChatMessageWithSeq`).
Mai `MAX(seq)+1`: cancellare l'ultimo messaggio non ricicla un `seq`. `createdAt` non è più una chiave
d'ordine — la bolla dell'assistente nasce vuota e cambia `createdAt` a fine turno, mentre `seq` viene
assegnato una volta sola (`seq = NULL` solo mentre il turno è in corso) e non cambia più.

`turnId` è il legame tra il messaggio assistant e le card HITL di quel turno: `chat_messages.turnId`
e `pending_actions.turnId` condividono lo stesso valore generato dal server a inizio turno.

**Turni durevoli (ticket 123):** `chat_turns` è la fonte di verità dello stato «sto generando»,
non il registro in memoria di `PiSessionHost` (`server/src/core/chat/turns.ts`).

- **Avvio.** `POST /messages` inserisce la riga `chat_turns(status='running', started_at,
  last_heartbeat_at, user_id)` **e** il primo messaggio utente nella stessa transazione `IMMEDIATE`
  (`startDurableTurn`). Il mutex è l'indice unico parziale `uq_turns_single_running_per_chat`: due
  POST concorrenti sulla stessa chat producono un solo turno, l'altro prende `409 CHAT_BUSY` — anche
  fra processi diversi, perché l'arbitro è il DB.
- **Heartbeat.** Ogni 15 s (lo stesso timer del ping SSE) `UPDATE chat_turns SET last_heartbeat_at =
  now WHERE id = ? AND status = 'running'`; il timer si ferma nel `finally`.
- **Transizioni terminali** (tutte con `WHERE status = 'running'`, quindi idempotenti): `completed`,
  `aborted` con `error_code = USER_ABORT` (Stop) | `TURN_TIMEOUT` (timeout del turno), `failed`
  con `PROVIDER_ERROR` | `PROVIDER_BUSY` | `PROCESS_RESTART`. Il `finally` scrive `status`, `finished_at`,
  `assistant_message_id` **prima** di `release()`: finché la riga è `running` la chat è occupata anche
  per un altro processo. `steer_count` è incrementato dal ramo steer, non riscritto alla fine.
- **`activeTurnId`** in `GET /messages` viene dalla riga `running` (`findRunningTurn`), non dal
  registro in memoria: dopo un riavvio del processo il client vede ancora il turno che stava seguendo.
- **Recovery.** `recoverOrphanedTurns(db)` gira in `createCore` subito dopo le migrazioni, prima di
  accettare traffico: ogni `running` rimasto è di un processo morto e diventa `failed` /
  `PROCESS_RESTART`, con una bolla dell'assistente visibile («⚠︎ interrotto: il server è stato
  riavviato…») al posto del placeholder vuoto. La chat si sblocca: il turno successivo riparte.

Fuori scope per ora (serve una migrazione dedicata): il messaggio dell'assistente nasce ancora come
placeholder a inizio turno — la FK di `deliver_file` ne ha bisogno — e riceve contenuto e `seq` alla
fine. Spostarlo a fine turno richiede `attachments.turn_id` + `direction`.

**Regola tipi temporali (correzione, vedi `90-gaps.md` G-01):** tutte le colonne timestamp usano
`integer(..., { mode: "timestamp_ms" })`. Il transcript mescola `timestamp` (secondi) e `timestamp_ms`,
il che rompe l'ordinamento della libreria. Un solo tipo, ovunque. Le date di dominio "da calendario"
(`read_at`, `date`) restano `text` ISO `YYYY-MM-DD`.

## Auth

```ts
betterAuth({
  database: drizzleAdapter(db, { provider: "sqlite", schema: coreSchema }),
  secret, baseURL, trustedOrigins,
  emailAndPassword: { enabled: true, minPasswordLength: 12 },
  user: { additionalFields: { accentColor: { type: "string", required: false, defaultValue: "green" } } },
})
```

Due middleware, non uno (transcript 5311–5400):

- `signupGate` su `POST /api/auth/sign-up/*` — legge `SIGNUP_MODE` (`invite` | `closed` | `open`) e
  confronta `x-invite-code` con `INVITE_CODE` prima che Better Auth crei l'utente.
- `requireAuth` su tutte le altre `/api/*` — `auth.api.getSession({ headers })`, 401 se assente,
  altrimenti `c.set("user", session.user)`.

Il `userId` **non è mai un parametro di un tool**: viene chiuso nella closure al momento della
creazione dei tool per quella richiesta. È l'unica difesa reale contro prompt injection che tenti di
leggere i dati di un altro utente.

### Accesso pubblico (`lab.gabrielefuoco.dev`, handoff 2026-12-27)

`lab.` è **pubblico** (nessuna app Cloudflare Access: scelta del proprietario, la difesa è il login
dell'app). Non riaprire il gate per comodità e non rimettere `SIGNUP_MODE=open`. Il codice invito
resta **solo** sulla registrazione: il login è email+password, senza secondo fattore.

- **Throttle** (`server/src/core/http/authThrottle.ts`, montato in `core.ts` prima di `auth.handler`):
  login → 10 fallimenti in 15 min per **IP** (`CF-Connecting-IP`, mai `X-Forwarded-For`) e 20 per
  **email** (hash) → 429 con `Retry-After`; registrazione → 1 tentativo per IP ogni 15 min. I login
  riusciti non consumano il budget. I fallimenti finiscono nei log come `[auth] login fallito
  ip=… email=<hash> status=… ts=…` — mai password né codici. Non è `createUserTokenBucketLimiter`
  (quello chiave su `user?.id`, che per il login anonimo sarebbe un secchio solo).
- **Password policy** (`createPasswordPolicy`): min 12 caratteri, lista locale di password comuni e
  frammenti vietati, niente email/nome dentro la password. Vale su registrazione e cambio password,
  **non** sul login (una password vecchia e debole deve poter ancora entrare).
- **Header** (`http/securityHeaders.ts`): `nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`,
  `CSP frame-ancestors 'none'` (enforcing) più la **CSP completa in `Report-Only`**
  (`CSP_REPORT_ONLY`: `'self'` + `youtube-nocookie` per gli iframe + `i.ytimg.com` per le anteprime +
  `blob:` per il service worker; niente Google Fonts né Maps JS, verificato in `web/`). Quando il
  report-only è pulito da un po' si promuove a `Content-Security-Policy`. HSTS non serve (`.dev` è
  in HSTS preload).
- **Spenti**: reset password e verifica email (non c'è un server di posta; Better Auth risponde
  `RESET_PASSWORD_DISABLED` / `VERIFICATION_EMAIL_NOT_ENABLED`).
- **Bordo Cloudflare**: regola WAF rate-limit su `/api/auth/sign-in*` e `/api/auth/sign-up*`
  (5 richieste/10 s per IP, block 10 s). Il piano free non permette finestre più lunghe: è un urto,
  non il throttle — quello vero è il middleware. `TRUSTED_ORIGINS` contiene **solo** `lab.`.
- **Backup** (`scripts/backup.sh`): `umask 077` all'inizio (file 600, cartelle 700) perché i backup
  contengono il DB con sessioni e hash delle password, e non sono serviti dal web
  (`backups/` sta fuori da `/srv/fuegolab/data` e da `public/`).
- **Isolamento fra utenti** (gli amici che si registrano): i dati sono dell'**istanza** e
  `roleOf(db, instanceId, userId)` decide; non-membro → 404, membro non titolare → 403 sulle
  azioni da titolare (segreti, eliminazione). Pin, inbox, notifiche, push hanno `user.id` dalla
  sessione chiuso in query, mai un parametro. Il file `scripts/e2e-sharing.sh` (server finto
  `server/scripts/e2e-sharing-fake-server.ts`) verifica A/B dentro, C fuori, e la revoca quando A
  toglie B: da rilanciare quando si tocca la membership.
  Nota: `GET /api/metrics` è aggregato di processo, visibile a qualunque utente autenticato (non
  esiste un ruolo admin) — con più utenti non è un segreto, ma non è nemmeno per-utente.

## Registry

```ts
interface ToolContext {
  userId; appId; agentId; chatId;
  readonly turnId: string;                       // getter su turnRef
  emitHitlProposed(action): void;
}

interface HitlHandler {
  payloadSchema: TSchema;                      // TypeBox: il client non è attendibile
  plan?(payload, ctx): Promise<TPlan>;         // I/O di rete/file PRIMA della transazione
  commit(tx, plan, ctx): SyncResult<TResult>;  // SYNC: solo SQL su `tx`, mai `async`
  afterCommit?(result, plan, ctx): void;       // cleanup DOPO il commit (rename, unlink)
  abortPlan?(plan): void;                      // cleanup se claim perso/rollback (file temporanei)
  reject?({ userId, action }): Promise<void>;
}

interface BackendAgentDefinition {
  id; name; systemPrompt;
  modelOverride?; thinkingLevel?: "off"|"low"|"medium"|"high";
  createTools(ctx: ToolContext): CustomToolDefinition[];
}

interface BackendAppDefinition {
  id; agents: Record<string, BackendAgentDefinition>;
  hitlHandlers: Record<string, HitlHandler>;
  mountRoutes(api: Hono): void;
}
```

`core/registry/index.ts` espone `backendPluginSources` (dichiarazione + factory di ogni
plugin), `backendApps: BackendAppDefinition[]` (le dichiarazioni) e `getBackendApp(appId)`.
`createCore` costruisce ogni app con lo **scoped db** del plugin (ticket 134): le scritture
fuori dalle tabelle dichiarate lanciano `TABLE_BOUNDARY_VIOLATION` invece di riuscire.

## Pi session host

Il codice è in `server/src/core/providers/pi/adapter.ts` e il confine con il Core (contratto,
descriptor, eventi) è in `docs/spec/09-provider.md`: qui restano i vincoli del SDK.

Il pezzo più delicato. I vincoli contemporanei:

1. **Nessun tool di sistema**: `noTools: "all"` (il transcript scrive `noTools: true`, che non è il tipo
   reale). Con `"builtin"` l'agente erediterebbe i tool delle estensioni caricate da `agentDir`.
   Verifica: `session.getActiveToolNames()` deve restituire esattamente i nostri.
2. **System prompt**: `DefaultResourceLoader({ cwd: sandbox, agentDir, systemPromptOverride, appendSystemPromptOverride: () => [] })`
   seguito da **`await loader.reload()`**. Senza l'append-override il prompt include `APPEND_SYSTEM.md`
   letto dal disco.
3. **Isolamento su disco**: `SessionManager.create(cwd, sessionsDir)` con
   `sessions/<userId>/<appId>/<agentId>/<chatId>/`, **non** `open()` su un path costruito a mano (che
   richiede che il file esista).
4. **Mutex per chat**: `prompt()` senza scelta rigetta se la sessione sta già streamando. Attenzione:
   esistono anche `steer()` e `followUp()`, che **accodano** invece di rifiutare — la scelta tra `409`
   e accodamento è una decisione (ticket sulla politica di sessione).
5. **`turnRef` mutabile**: `turnId` e `emitHitlProposed` cambiano a ogni richiesta HTTP, ma i tool sono
   chiusi su `userId`. Il contenitore mutabile aggiornato a inizio turno e azzerato in `finally`
   permette di riusare la sessione senza ricrearla.

In più: `cwd` è il workspace dei **tool built-in**, quindi non deve mai puntare alla directory delle
credenziali. L'`agentDir` è una directory **vuota e dedicata**; il provider si autentica con
`OPENCODE_API_KEY` dall'ambiente. Dettaglio completo e firme verificate: `docs/research/pi-sdk-api.md`.

### Modello: pinnato, con fail-fast

```ts
const rt = await ModelRuntime.create({ agentDir });
const model = rt.getModel(env.LLM_PROVIDER, env.LLM_MODEL);   // es. "opencode-go", "deepseek-v4.1-flash"
if (!model) throw new Error(`Modello ${env.LLM_PROVIDER}/${env.LLM_MODEL} non risolvibile`);
const { session } = await createAgentSession({ model, modelRuntime: rt, … });
```

Perché è obbligatorio: **senza `model` esplicito l'SDK cade in silenzio su un default built-in**
(`google/gemini-4-argon` nel test eseguito) — nessun errore, nessun avviso, e i token finiscono su un
account che non è il tuo. `PI_PROVIDER`/`PI_MODEL` non aiutano: sono variabili della CLI, ignorate
dall'SDK.

### Compaction e secondo messaggio

- **Compaction disattivata**: `session.setAutoCompactionEnabled(false)`. Chat nuove invece di contesti
  riassunti.
- **Secondo messaggio durante un run → `steer()`**, non `409` e non `followUp`. Dalla documentazione,
  il messaggio iniettato entra *dopo* il turno assistant corrente e le sue tool call: corregge la
  rotta, non riscrive la frase a metà. Conseguenza: **un run = un `turnId`**, quindi le card HITL del
  primo e del secondo messaggio condividono il carosello. `steer()` restituisce `"queued" | "handled"`:
  se `"handled"`, non si crea una riga in `chat_messages`.
- **Timeout di turno 90 s** → `session.abort()`, riga `aborted` con `error_code = TURN_TIMEOUT`,
  parziale salvato e marcato `⚠︎ interrotto`, eventi `error { code: "TURN_TIMEOUT" }` **e**
  `turn_end { aborted: true }`; il mutex si libera nel `finally` e la chat è riusabile subito.
  Vedi *Disconnessione, Stop e timeout* qui sotto per la disconnessione del client.

### ToolPolicy: la superficie dei tool è fail-closed

Il confinamento dei tool non è sparso in `if` dentro i tool: è un oggetto dichiarativo per agente,
risolto in `openSession` e applicato a ogni chiamata (`core/pi/toolPolicy.ts`).

```ts
interface AgentToolPolicySpec {        // quello che un agente può dichiarare (tutto opzionale)
  writableDirs?: readonly string[];     // default: ["notes", "scripts", "out"]
  deniedWriteDirs?: readonly string[];  // "inbox" c'è sempre; "skills" se il toolbox non è readwrite
  maxWriteBytes?: number;               // default DEFAULT_MAX_WRITE_BYTES = 5 MB per singola write
  hitlToolNames?: readonly string[];     // tool di dominio che mutano stato solo via HITL
}

function resolveAgentToolPolicy(p: { agent; coreToolNames; pluginToolNames; bashGloballyEnabled }): ResolvedToolPolicy
function assertRealPathUnder(rootDir: string, targetPath: string): string   // lancia ToolPolicyViolationError
function guardWorkspaceWrite(p: { policy; workspaceDir; targetPath; contentBytes? }): string
```

Tre regole, tutte verificabili dai test:

1. **realpath, non prefisso testuale.** `assertRealPathUnder` risolve i symlink del target (o
   dell'antenato esistente più vicino, così una `write` su un file nuovo funziona) e poi confronta con
   `realpath(root)`. Un `ln -s ../../pi-home notes/leak` non è più una lettura valida. Lo usano `read`,
   `write` e `deliver_file`.
2. **Aree scrivibili esplicite.** `writableDirs` è un'allowlist: `inbox/` (file dell'utente) è sempre
   in sola lettura, la radice del workspace non è scrivibile, `skills/` è scrivibile solo se il toolbox
   dichiara `skills: "readwrite"` (ticket 140: `file-editor` resta così). `deniedWriteDirs` vince
   sempre su `writableDirs`.
3. **Tetto per scrittura.** Oltre `maxWriteBytes` (default 5 MB) la `write` è **rifiutata**, mai
   troncata: un file mutilato in silenzio è peggio di un errore. `deliver_file` mantiene il proprio
   limite sugli allegati.

`bash` non ha una policy di path: la sua `cwd` è tradotta in path relativo al volume (`toVolumePath`) e
una `cwd` fuori workspace ricade sulla radice del workspace, dentro un container che non vede altro.

Il modello sa cosa può fare: la descrizione del tool `write` è composta da `describeWritableAreas(policy)`.
Per l'audit umano c'è `GET /api/apps/:appId/agents/:agentId/capabilities` (tabella sotto), che restituisce
la stessa policy invece di una sua imitazione.

## Protocollo SSE

`POST /api/chats/:chatId/messages` restituisce `text/event-stream`. Eventi (transcript 1091–1744, 4534–5307):

```ts
type SseEvent =
  | { event: "turn_start";   data: { turnId, userMessageId } }
  | { event: "tool_start";   data: { toolCallId, toolName, label } }
  | { event: "tool_end";     data: { toolCallId, toolName, ok, summary? } }
  | { event: "text_delta";   data: { delta } }
  | { event: "hitl_proposed";data: { action: PendingAction } }
  | { event: "compaction_start"; data: { reason: "manual" | "threshold" | "overflow" } }
  | { event: "compaction_end";   data: { reason, tokensBefore, tokensAfter, aborted, willRetry?, errorMessage? } }
  | { event: "turn_end";     data: { turnId, assistantMessageId, seq?, contextTokens, aborted?, chatTitle? } }
  | { event: "steer_queued"; data: { turnId, userMessageId, status, seq?, clientMessageId? } }
  | { event: "error";        data: { code, message } };
```

### Disconnessione, Stop e timeout (ticket 125)

Tre esiti diversi, ognuno dichiarato e testato. La differenza non è cosmetica: la disconnessione è
un incidente di rete, lo Stop è un'intenzione.

| esito | innesco | `chat_turns` | SSE | testo |
| --- | --- | --- | --- | --- |
| **detach** (default) | la socket si chiude a metà stream | `completed`, nessun `error_code` | nessuno (il client non c'è più) | intero, senza marcatori |
| **Stop** | `POST /abort` su turno vivo | `aborted` / `USER_ABORT` | `turn_end { aborted: true }` | parziale + `⚠︎ interrotto` |
| **timeout** | 90 s senza risposta del provider | `aborted` / `TURN_TIMEOUT` | `error { code: "TURN_TIMEOUT" }` → `turn_end { aborted: true }` | parziale + `⚠︎ interrotto` |

- **Politica dichiarativa**: `ChatRoutesDeps.disconnectPolicy: "detach" | "abort"` (default
  `"detach"`). Con `"abort"` la disconnessione vale come uno Stop (`session.abort()`, poi la
  chiusura normale `aborted`/`USER_ABORT`). Con `"detach"` il server smette solo di scrivere: il
  turno prosegue, viene salvato intero e al refetch il messaggio è completo. È la scelta per una
  PWA: coprire lo schermo o passare da Wi-Fi a 4G non deve troncare una generazione.
- **Stop idempotente**: `POST /abort` su turno vivo → `200 { aborted: true, turnId }`; su chat
  idle (o su un turno già fermato) → `200 { aborted: false, turnId: null }`, mai un errore. Il
  secondo Stop non riabortisce la sessione (`abortRequested` sul turno attivo in `PiSessionHost`).
- **Timeout configurabile per test**: `PiSessionHost({ turnTimeoutMs })` (default 90 s). Il timer si
  sospende durante la compaction e il messaggio d'errore è unico (`TURN_TIMEOUT_MESSAGE`), così il
  client ha un testo stabile.
- **Nessuna rejection non gestita** quando la socket è chiusa: `BoundedSseWriter` cattura gli errori
  di `writeSSE` e chiude la coda, `emit` accoda soltanto, l'abort da disconnessione è `void …
  .catch(() => {})`.

### Steer idempotente (ticket 124)

Durante un turno attivo `POST /messages` non apre un secondo turno: persiste il messaggio utente
con lo stesso `turn_id` e risponde con **un solo** evento `steer_queued` (`status` è la
disposizione del SDK, `"queued"` o `"handled"`). Il messaggio è persistito **sempre**, anche per
`"handled"`, quindi la cronologia non perde il testo; la bolla dell'assistente prende il suo `seq`
solo al finalize, così la risposta resta l'ultima.

`POST /api/chats/:chatId/steer` fa la stessa cosa con risposta **JSON**
`{ accepted, deduplicated, turnId, userMessageId, seq, disposition }`: la conferma sincrona evita
uno stream di un evento solo. `clientMessageId` (opzionale, max 80 caratteri) è la chiave di
idempotenza — `UNIQUE(chat_id, client_message_id)` — quindi doppio tap e retry dopo un timeout
non duplicano la riga, non chiamano `steer()` due volte e ricevono la stessa risposta
(`deduplicated: true`) anche se il turno nel frattempo è finito. Nessun turno attivo →
`409 CHAT_BUSY`; `/compact` non è uno steer → `409`.

Sequenza dell'handler:

1. ownership check su `chatId` + `userId`
2. `startDurableTurn`: riga `chat_turns(status='running')` + primo messaggio utente in una sola
   transazione. Un `running` già presente → `409 CHAT_BUSY` (il mutex vive nel DB)
3. verifica del tetto ai turni (`MAX_CONCURRENT_TURNS`) e apertura della sessione del turno
   (`openSession`); oltre il tetto il turno viene chiuso `failed` / `PROVIDER_BUSY`
4. placeholder del messaggio assistant + `turn_start`
5. `turnRef.current = { turnId, emitHitlProposed }`
6. `session.subscribe(...)` → traduce gli eventi Pi in eventi SSE (mappa etichette tool leggibili)
7. `await session.prompt(text)`
8. **su `agent_settled { aborted }`** chiude il turno: contenuto definitivo + `seq` del messaggio
   assistant, titolo (primo turno, primi ~48 caratteri), `lastContextTokens` da
   `session.getContextUsage()` (campo `tokens`, **nullable**: non mostrare `0`), `updatedAt`
9. `turn_end` con `aborted`, poi nel `finally`: stop dell'heartbeat, `finishDurableTurn(...)`,
   `unsubscribe()`, `release()` e `drain()` del writer

**Non chiudere il turno su `message_end`**: arriva per ogni messaggio, tool result compresi. Il
segnale di «Pi non continuerà più da solo» è `agent_settled`.

### Compaction (ticket 147)

La compaction è **nativa di Pi**: `setAutoCompactionEnabled(true)` sulla sessione del turno (in
`openSession`, quindi vale anche per un `sessionFactory` custom). Pi compatta da sé quando
`contextTokens > contextWindow - reserveTokens` (reserve 16k) e recupera dall'overflow con un retry.

- `compaction_start` / `compaction_end` sono mappati in SSE e sono **critici** per `BoundedSseWriter`:
  mai droppati. `compaction_end` con `errorMessage` emette anche `error { code: "COMPACTION_FAILED" }`;
  il turno resta utilizzabile. `willRetry` (overflow) **non** produce un secondo `turn_end`.
- **Il timeout dei 90 s si sospende durante la compaction** (`runTurn`): `compaction_start` disarma il
  timer, `compaction_end` lo riarma **pieno**. Compattare è una chiamata LLM a sé e non deve consumare
  il budget del turno.
- **`/compact [istruzioni]`** in `POST /messages` è un comando, non un messaggio: se la chat è occupata
  risponde `409 CHAT_BUSY`; altrimenti apre la sessione dal JSONL, chiama `session.compact(istruzioni)`,
  emette `compaction_start/end` e chiude lo stream. **Non** crea righe in `chat_messages` e non emette
  `turn_start`/`turn_end`: il divisore «Contesto compattato: X → Y token» è solo live e **non
  sopravvive al reload**. La compaction vera è nel JSONL di Pi (`CompactionEntry`), quindi il contesto
  resta compattato: si perde la traccia, non l'effetto. Una compaction avvenuta **dentro** un turno
  invece è parte del messaggio dell'assistente e torna anche dopo un refresh.
- Con allegati `/compact` risponde `400 VALIDATION`; `/compact` dentro un testo (`guarda /compact`) è un
  messaggio normale.

### Backpressure e saturazione

- **`BoundedSseWriter`** (`server/src/core/chat/sseWriter.ts`) scrive lo stream tramite una coda di
  slot limitati (default 64). I `text_delta` consecutivi si fondono in un solo frame (stesso testo,
  meno scritture); a coda piena si droppano heartbeat e `thinking_*`. `turn_start`, `steer_queued`,
  `tool_start/end`, `hitl_proposed`, `attachment_delivered`, `compaction_start`, `compaction_end`,
  `turn_end` ed `error` **non** si droppano mai. Statistiche esposte: `maxObservedQueueDepth`,
  `coalescedTextDeltas`, `droppedThinkingDeltas`.
- **Tetto ai turni**: `MAX_CONCURRENT_TURNS` (default 4). Oltre il tetto `POST /messages` risponde con
  uno stream `error { code: "PROVIDER_BUSY" }` + `turn_end { aborted: true }` e chiude il turno durevole
  come `failed` / `PROVIDER_BUSY`, **mantenendo** il messaggio utente: nessun 503, nessun toast —
  l'errore compare in chat (decisione del ticket 142, riga durevole dal 123).
- **JSONL**: `validateJsonlFile` legge 64 KB di testa e 64 KB di coda (header + ultime due righe)
  invece dell'intero file; **`workspaceUsage`** è asincrono (`fs.promises`, yield ogni ~200 nodi).
  Resta un costo non nostro: `SessionManager.open` dell'SDK riapre e parsa comunque tutto il file
  (≈825 ms su 50 MB / 50 000 righe, misurati) — da affrontare insieme al ticket *Turni durevoli*.

**Bun:** l'export del server deve includere `idleTimeout: 120`, altrimenti lo stream SSE muore a 10s
mentre l'LLM pensa.

## Endpoint REST

| Metodo | Path | Ruolo |
| ------ | ---- | ----- |
| GET    | `/api/health` | healthcheck container (fuori da `requireAuth`) |
| ALL    | `/api/auth/*` | Better Auth |
| GET    | `/api/apps/:appId/chats` | lista chat + `pendingCount` + `lastContextTokens` |
| POST   | `/api/apps/:appId/chats` | nuova chat `{ agentId }` |
| GET    | `/api/chats/:chatId/messages` | messaggi + pending actions raggruppabili per `turnId`; cursore `?before=<seq>&limit=` (accetta il legacy `<iso>|<id>`), `nextCursor` numerico |
| PATCH  | `/api/chats/:chatId` | rinomina / archivia (archiviare scade le proposte `pending` della chat) |
| DELETE | `/api/chats/:chatId` | cancella DB + file JSONL + allegati (`uploads/` e le copie in `<ws>/inbox/` di *quella* chat: i file dell'agente restano) |
| POST   | `/api/chats/:chatId/messages` | SSO streaming (o `/compact` per compattare il contesto); con un turno attivo diventa uno steer |
| POST   | `/api/chats/:chatId/steer` | steer idempotente `{ content, clientMessageId? }` → JSON `{ accepted, deduplicated, turnId, userMessageId, seq, disposition }` |
| POST   | `/api/chats/:chatId/abort` | Stop idempotente → `{ aborted, turnId }` (idle: `{ aborted: false, turnId: null }`) |
| POST   | `/api/actions/:id/confirm` | applica il draft modificato |
| POST   | `/api/actions/:id/reject` | scarta |
| POST   | `/api/actions/batch-confirm` | «Conferma tutti» |
| GET    | `/api/apps/:appId/agents/:agentId/capabilities` | policy dei tool: tool effettivi, aree scrivibili, `maxWriteBytes` |
| GET    | `/api/metrics` | snapshot delle metriche del Core (turni, latenza, token, tool, SSE, turni attivi, RSS) |

Le route di dominio sono montate dalle app tramite `mountRoutes(api)`.

## Metriche (`server/src/core/observability/`)

`MetricsRegistry` è un registro **in memoria**, una istanza per `createCore`, passata alle rotte
come dipendenza esplicita (nessun singleton all'import). Non è uno storico: si azzera a ogni
riavvio; i totali durevoli dei turni restano in `chat_turns`.

Punti di raccolta, tutti espliciti:

| Evento | Metodo |
| ------ | ------ |
| turno accettato / chiuso (stato, durata, `contextTokens`) | `onTurnStart`, `onTurnEnd` |
| `tool_execution_end` | `onToolEnd(toolName, ok)` |
| apertura/chiusura stream SSE (turno e `/compact`) | `onStreamOpen`, `onStreamClose(writer.stats)` |
| evento `error` SSE emesso | `onSseError(code)` |
| turni attivi, tetto e RSS | letti allo snapshot (`getActiveTurnCount`, `maxConcurrentTurns`, `process.memoryUsage`) |

Latenze e token usano un ring-buffer di 500 campioni preallocato: `record()` non alloca, i
percentili si calcolano solo quando qualcuno chiede lo snapshot. Non si registra mai il contenuto
dei messaggi, solo contatori.

`GET /api/metrics` sta nel router protetto: 401 senza credenziali, 200 con sessione o token API.
Nel progetto non esiste un ruolo admin, quindi qualsiasi utente autenticato basta. Restano fuori
scope (e sono il seguito naturale): persistenza/export Prometheus e una pagina web che lo legga.

## HITL engine

Tre regole, tutte nate da problemi reali (`90-gaps.md` G-03, G-32, G-33):

1. **Claim atomico, mai read-then-write.**
   `UPDATE pending_actions SET status='confirmed', … WHERE id = ? AND user_id = ? AND status = 'pending'`
   e controllo `changes === 1`. Zero righe aggiornate significa che l'azione è già risolta: se lo stato
   esistente è incompatibile (rejected su confirm) si risponde `409`, altrimenti si restituisce la riga
   (idempotenza contro il doppio tap). La lettura seguita da una scrittura ha una finestra in cui due
   dispositivi confermano lo stesso libro.
2. **La transazione contiene solo SQLite sincrono.** `db.transaction` di `bun:sqlite` è sincrono: un
   `await fetch()` al suo interno (download copertina, fino a 8 s) tiene il lock oltre
   `busy_timeout = 5000` e blocca auth e chat; i file scritti non fanno rollback. Il contratto lo
   impone a compile-time: `plan` è async e fa **tutto** l'I/O fuori transazione, `commit(tx, plan)` è
   sincrono e il suo tipo di ritorno (`SyncResult`) esclude le Promise, quindi un `async commit` non
   compila. `afterCommit` rinomina/cancella i file dopo il commit, `abortPlan` cancella i file
   temporanei se il claim è perso o la transazione fa rollback (`Bun.peek` non esiste più).
3. **`editedPayload` validato.** Arriva dal client: ogni handler dichiara uno schema TypeBox e un
   payload non conforme è `400`. `mode: "update"` con un `bookId` che non esiste o non è dell'utente
   è `409`, mai un insert silenzioso.

**Scadenza delle proposte (ticket 146).** `status = 'expired'` esiste, ma non c'è nessun TTL:
la scadenza è **un evento, non un orologio** (`server/src/core/hitl/expiry.ts`).

| evento | effetto |
| ------ | ------- |
| `PATCH /api/chats/:id { archived: true }` | tutte le `pending` della chat → `expired`, nella stessa transazione dell'update |
| nascita di un nuovo turno (`startDurableTurn`, `turnId` diverso) | le `pending` dei turni precedenti → `expired`, nella stessa transazione del turno |
| `steer` sullo stesso turno | **nessuna** scadenza: il contesto non è cambiato |

Il ripristino della chat non riapre le scadute. `pendingCount` continua a contare solo
`status = 'pending'`, quindi le scadute non fanno pallino. `confirm`/`reject` su una scaduta
rispondono `409 HITL_CONFLICT` con `currentAction`, **anche** con la stessa `requestId`: la scadenza
non è un esito della richiesta, quindi non esiste replay che restituisca `200`. In UI la card resta
dov'è, tutta grigia (`hitlCardPresentation`), senza Conferma/Scarto e non modificabile, con
l'etichetta «Scaduta».

L'enum `status` è **solo TypeScript**: la colonna è `text` senza `CHECK`, quindi aggiungere un valore
non richiede migration (`drizzle-kit generate` risponde «No schema changes»).

`batch-confirm` è **tutto o niente**: rollback completo e `409` con quale item ha fallito (non `207`
con lista parziale: l'utente non saprebbe ricostruire lo stato).

L'handler mancante per un `actionType` è un `500` esplicito, mai un silenzio.

## Cosa il Core non deve fare

- Non conosce `books`, `fitness`, né i loro schemi.
- Non contiene logica di dominio: la logica numerica vive nei domain service dell'app.
- Non decide il modello LLM: eredita la configurazione del provider.
