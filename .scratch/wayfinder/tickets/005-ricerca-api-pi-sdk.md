---
id: 005
title: "Superficie API reale di @earendil-works/pi-coding-agent"
label: wayfinder:research
status: closed
assignee: pi
blocked_by: []
milestone: M0
created: 2026-12-08
closed: 2026-12-08
---

## Question

Qual è la superficie API **effettiva** dell'SDK che il Core deve usare? Il transcript scrive queste
chiamate e ogni volta aggiunge «verifica la firma esatta nella versione installata»: non è una base
su cui costruire.

Da verificare, una per una, contro il pacchetto installato (`.d.ts` reali, non la documentazione a
memoria):

1. `createAgentSession({...})` — opzioni esatte e nomi: `cwd`, `sessionManager`, `resourceLoader`,
   `noTools` (oppure `tools: []`?), `customTools`, `thinkingLevel`, `model`/`modelOverride`. Cosa
   restituisce (`{ session }`? un array?).
2. `SessionManager` — `SessionManager.open(path)` esiste? oppure `new SessionManager(...)`,
   `SessionManager.create`? Il file JSONL si passa come path, come directory, come id?
   C'è un `inMemory()`?
3. `DefaultResourceLoader({ systemPrompt })` — opzione corretta per **sostituire** il system prompt da
   coding agent? Ci sono altri campi obbligatori?
4. **Eventi** di `session.subscribe(cb)`: forme esatte di `message_update` (e
   `assistantMessageEvent.type === "text_delta"` con `delta`), `tool_execution_start` /
   `tool_execution_end` (nomi dei campi: `toolCallId`, `toolName`, `isError`, `result`),
   `message_end`. Qual è l'evento che dice «l'agente ha finito» (`agent_settled`?).
5. **Token/contesto**: da dove si legge l'uso reale (`usage.totalTokens`? `inputTokens`?
   `cacheReadTokens`? È cumulativo per sessione o per messaggio?) — serve per il contatore `4.2k ctx`.
6. `session.prompt(text)` — bloccante fino a fine run? `session.abort()`? `session.dispose()`?
   `session.getLastAssistantText()` esiste?
7. **TypeBox**: il pacchetto si chiama `typebox` o `@sinclair/typebox`? Che versione? Il formato di
   `parameters` per un custom tool (`Type.Object`, secondo argomento `{ minItems }`, `Type.Optional`,
   `Type.Union([Literal, Null])`).
8. **Provider**: come viene risolto il modello — `PI_CODING_AGENT_DIR`, `~/.pi/agent`, env
   `OPENCODE_API_KEY`? L'SDK legge `settings.json`/`models.json`/`auth.json` della CLI?
   `thinkingLevel` accetta `"off"|"low"|"medium"|"high"` o un numero?

## Material

- `docs/source/transcript.txt:1086-1744` (factory, `sessionHost`, mapping eventi)
- `docs/source/transcript.txt:5308-6000` (`PiSessionHost` completo, subscribe, usage)
- `docs/spec/01-core-backend.md` (sezione *Pi session host*)
- pacchetto installato: `server/node_modules/@earendil-works/pi-coding-agent` (`.d.ts` + `package.json`)
- documentazione locale: `C:\Users\gabri\AppData\Local\pi-node\current\node_modules\@earendil-works\pi-coding-agent\README.md`
  e `…/docs` — se l'SDK è lo stesso pacchetto della CLI che sto usando, i `.d.ts` sono la verità.

## Done when

`docs/research/pi-sdk-api.md` esiste e contiene: una **tabella di mapping** «il transcript scrive X →
la firma reale è Y», uno **snippet minimo compilabile** (TypeScript, ~30 righe) che crea una sessione,
registra un custom tool e stampa un delta di testo, e l'elenco delle cose che il transcript sbaglia.
Nessuna affermazione senza il file/riga da cui è stata letta.

## Risks

- Senza questo ticket il Core è scritto alla cieca: `sessionHost.ts`, `chat/routes.ts` e il contratto
  SSE dipendono tutti dalle risposte qui.
- La tentazione è fidarsi del transcript perché è dettagliato. Il transcript stesso dice il contrario.

## Resolution

`sdk.md`, `examples/sdk/*.ts` e i `.d.ts` della **v1.8.0** installata su questa macchina sono stati letti.
Il risultato completo è in `docs/research/pi-sdk-api.md`.

Quattro correzioni che il transcript sbaglia, tutte bloccanti:

1. **`noTools` non è un booleano**: è `"all" | "builtin"`. Per avere solo i nostri tool serve
   `noTools: "all"`; `"builtin"` lascerebbe attivi i tool delle estensioni caricate da `~/.pi/agent`.
2. **`new DefaultResourceLoader({ systemPrompt })` non esiste**: i campi sono `cwd` (obbligatorio),
   `agentDir` (obbligatorio), `systemPromptOverride: (base) => string`,
   `appendSystemPromptOverride: () => []`, e va chiamato **`await loader.reload()`**. Senza
   l'append-override il prompt finale include `APPEND_SYSTEM.md` letto dal disco.
3. **Il turno finisce con `agent_settled { aborted }`**, non con `message_end` (che arriva per ogni
   messaggio, tool result compresi): chiudere lì tronca il turno al primo tool call.
4. **I token di contesto si leggono da `session.getContextUsage()`** → `{ tokens, contextWindow,
   percent }` con `tokens` **nullable**. `usage.totalTokens` negli eventi non è la strada.

Più una scoperta di design: `prompt()` concorrente non è solo «rifiutato», esistono `steer()` e
`followUp()` che accodano. Il `409 CHAT_BUSY` è una scelta, non un obbligo — va decisa nel ticket
*Politica di modelli, sessioni e token*.

Confermato invece: `customTools`, `SessionManager.open(path)` (e meglio `create(cwd, customDir)`),
`typebox` 1.3.27 come dipendenza diretta, la forma degli eventi `message_update` /
`assistantMessageEvent.text_delta` / `tool_execution_start|end`, `{ content, details }`,
`getLastAssistantText()`, `abort()`, `dispose()`.

**Limite di questa risoluzione**: la lettura è statica. Che il modello opencode-go venga risolto da un
`agentDir` copiato, e che `noTools: "all"` produca davvero e solo i nostri tool, resta da dimostrare con
codice eseguito — è il ticket *Toolchain Bun e smoke test di Pi SDK*, che non è più un prerequisito della
ricerca (la ricerca è fatta) ma resta necessario prima di scrivere il Core.
