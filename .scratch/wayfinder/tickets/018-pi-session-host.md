---
id: 018
title: "Pi session host: pool, TTL, mutex, isolamento per utente"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [005, 009, 015]
milestone: M0
created: 2026-12-08
closed: 2026-12-09
---

## Question

Una sessione agente per chat, riusabile tra turni, che non permette a un utente di toccare i dati di un
altro e che non va in race con due `prompt()` concorrenti.

## Material

- `docs/source/transcript.txt:5311-5750` (`PiSessionHost` completo, `buildPiSessionPath`, `acquire`,
  `abort`, `evictIdle`)
- `docs/spec/01-core-backend.md` (sezione *Pi session host*)
- firme reali dell'SDK: output del ticket 005

## Lavoro

1. `core/pi/paths.ts`: `sessions/<userId>/<appId>/<agentId>/<chatId>.jsonl`, risoluzione assoluta sotto
   `DATA_DIR`, **validazione** che i pezzi non contengano `..` o separatori.
2. `core/pi/sessionHost.ts`: pool `Map<chatId, PooledSession>` con `turnRef` mutabile, `busy`,
   `lastUsedAt`; `acquire()` che lancia `CHAT_BUSY` se occupato; `release()` che azzera il `turnRef`;
   `abort()`; `dispose()`; `disposeAll()`; eviction a 10 minuti.
3. `ToolContext` con `userId` **chiuso nella closure** e `turnId` come getter su `turnRef`.
   Nessun tool riceve `userId` come parametro: mai.
4. `noTools: "all"` + **allowlist `tools: [...]`** + `customTools`; `DefaultResourceLoader` con
   `systemPromptOverride` e `appendSystemPromptOverride: () => []` seguito da `await reload()`;
   `cwd` = sandbox vuota, `agentDir` = la directory di configurazione del provider. Vedi
   `docs/research/pi-sdk-api.md` §10: senza l'allowlist l'insieme dei tool attivi è **vuoto**.
5. Un'interfaccia minima `AgentSessionLike` (esattamente i metodi usati: `prompt`, `subscribe`,
   `abort`, `dispose`) così i test possono iniettare un finto (vedi ticket 012).
6. Gestione errori: se l'SDK non riesce ad aprire il file JSONL (path non scrivibile, JSON corrotto),
   il messaggio d'errore deve dire **quale file**.

## Done when

- due `acquire()` sulla stessa chat: il secondo riceve `CHAT_BUSY`, il primo no.
- `dispose()` rimuove il file dalla `Map` e chiama `dispose` sulla sessione.
- path generati corretti per un `userId` che contiene caratteri strani (es. `a/b`, `..`) → rifiutati.
- l'eviction libera solo sessioni non `busy`.

## Risks

- Tenere `turnId` catturato per valore invece che per riferimento: le card finiscono nel turno sbagliato.
- `cwd` su una directory inesistente fa fallire la creazione in modo poco chiaro.

## Note dalla review (2026-12-08)

Tre correzioni emerse dalle review:

- **`cwd` non deve essere `pi-config/`**: quello è dove vivono `auth.json` e le chiavi del provider. Se
  `noTools` non sopprime davvero i tool di sistema (ticket 005), una prompt injection legge le
  credenziali. Usare una directory sandbox vuota e read-only per `cwd`, e `HOME` isolato.
- **Chiave del pool `${userId}:${chatId}`**, non `chatId`: oggi due utenti con lo stesso id di chat (o un
  bug nel controllo preliminare) condividono una sessione chiusa sul `userId` sbagliato.
- **Limite di dimensione del pool** (LRU, es. 20 sessioni) e **timeout di turno**: senza, un provider
  appeso lascia `busy = true` per sempre e il container da 1 GB finisce OOM.

Da aggiungere all'acceptance: un test che verifichi che i tool esposti all'agente siano **esattamente**
i `customTools` (nessuno di sistema).

## Firme verificate (2026-12-08)

Da `docs/research/pi-sdk-api.md`, le chiamate reali al posto di quelle del transcript:

```ts
const loader = new DefaultResourceLoader({
  cwd: SANDBOX_DIR,               // vuota e read-only: MAI pi-config, contiene auth.json
  agentDir: PI_CONFIG_DIR,        // opzione esplicita, non l'env globale
  systemPromptOverride: () => agent.systemPrompt,
  appendSystemPromptOverride: () => [],   // senza questo il prompt legge APPEND_SYSTEM.md dal disco
});
await loader.reload();

const { session } = await createAgentSession({
  cwd: SANDBOX_DIR,
  sessionManager: SessionManager.create(cwd, sessionsDirFor(userId, appId, agentId, chatId)),
  resourceLoader: loader,
  noTools: "all",                 // NON true, NON "builtin"
  tools: ["search_books", "get_library", "propose_book_actions", "propose_book_delete"],
  customTools: agent.createTools(toolCtx),
  thinkingLevel: agent.thinkingLevel,
});
```

`execute` di un tool riceve `(toolCallId, params, signal, onUpdate, ctx)`: il `signal` va propagato al
`fetch` di Google Books e al download delle copertine, altrimenti un abort non cancella nulla.

Acceptance aggiuntiva: `session.getActiveToolNames()` restituisce esattamente i tool dell'agente.

## Decisioni già prese (2026-12-08) — non chiedere

- **Modello pinnato in codice con fail-fast**:
  `const rt = await ModelRuntime.create({ agentDir }); const model = rt.getModel(env.LLM_PROVIDER, env.LLM_MODEL); if (!model) throw …`
  Poi `createAgentSession({ model, modelRuntime: rt, … })`. Senza `model` esplicito l'SDK cade in
  silenzio su `google/gemini` (misurato). `PI_PROVIDER`/`PI_MODEL` non funzionano.
- `agentDir` = directory **vuota e dedicata** (`/app/data/pi-home`), credenziali da `OPENCODE_API_KEY`.
- **Secondo messaggio durante un run → `steer()`**, non `CHAT_BUSY`. Un run = un `turnId`. Se `steer()`
  restituisce `"handled"`, nessuna riga in `chat_messages`.
- **Compaction off**: `session.setAutoCompactionEnabled(false)` all'apertura.
- **Timeout di turno 90 s** → `session.abort()` e rilascio in `finally`; parziale salvato con marcatore.
- Pool: TTL 10 min **e** limite LRU di 20 sessioni. Chiave `${userId}:${chatId}`.

## Confermato con run reale (2026-12-09)

`docs/research/smoke-pi-sdk.md`: `agent_settled` arriva **una volta**, dopo `tool_execution_end` e
`turn_end`, e `prompt()` risolve subito dopo. All'apertura della sessione, in più:

```ts
const loader = new DefaultResourceLoader({ …, noExtensions: true });  // evita npm install in agentDir
// e al sessionManager / modelRuntime: modelsPath: null  → store modelli in memoria, niente lockfile
```

`session.abort()` **non** rigetta `prompt()`: risolve con `agent_settled { aborted: true }` e il parziale
è leggibile con `getLastAssistantText()`. Quindi il timeout di turno non deve temere un'eccezione: deve
solo salvare il parziale.

## Resolution (verificato da me)

`bun test` → **15 pass, 0 fail, 67 expect**, inclusi: doppio `acquire` sulla stessa chat → `CHAT_BUSY`,
`dispose` che svuota il pool, path che rifiutano `..` e `a/b`, eviction che rispetta le sessioni occupate,
e un test che apre una **sessione reale offline (0 token)** e verifica che i tool attivi siano esattamente
i `customTools` con auto-compaction disattivata.

API esportata (`core/pi/sessionHost.ts`): `PiSessionHost.init/acquire/runTurn/abort/dispose/disposeAll`,
`AgentSessionLike`, errori tipizzati `ChatBusyError`, `SessionStorageError`, `ModelResolutionError`,
`ActiveToolsMismatchError`, e `openOrCreateSessionManager`. Costanti: TTL 10 min, LRU 20, timeout 90 s.

**Da estendere nel ticket 019**: `AgentSessionLike` non ha `steer`. Per la decisione «secondo messaggio =
steer» serve aggiungerlo (Pi lo espone) e un `PiSessionHost.steer(userId, chatId, text)`.
