---
id: 019
title: "Route chat e streaming SSE"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [013, 017, 018]
milestone: M0
created: 2026-12-08
closed: 2026-12-09
---

## Question

Il cuore conversazionale: CRUD chat, invio messaggio con stream SSE, mapping eventi Pi → eventi
applicativi, abort, e persistenza che sopravvive a un reload o a una disconnessione.

## Material

- `docs/source/transcript.txt:5750-6400` (route chat + handler SSE, `TOOL_LABELS`, `makeChatTitle`)
- `docs/spec/01-core-backend.md` (sezione *Protocollo SSE*, tabella endpoint)
- difetti da non replicare: `docs/spec/90-gaps.md` G-12, G-13, G-23

## Lavoro

1. `GET /api/apps/:appId/chats` con `pendingCount` (LEFT JOIN + `count(case …)`), `archived`,
   `lastContextTokens`, ordine `updatedAt desc`.
2. `POST /api/apps/:appId/chats` con `{ agentId }` validato contro il registry; crea il path JSONL.
3. `GET /api/chats/:chatId/messages` con **paginazione** `?before&limit` + `hasMore` (G-13).
4. `PATCH` (rinomina/archivia) e `DELETE` (DB + file JSONL + dispose della sessione).
5. `POST /api/chats/:chatId/messages` con `streamSSE`:
   - ownership, lock, insert messaggio utente, `turn_start`
   - `acquire()` + `turnRef.current = { turnId, emitHitlProposed }`
   - `subscribe` con mapping eventi → `tool_start`/`tool_end`/`text_delta`, etichette leggibili
   - `await session.prompt(text)`, poi insert assistant, titolo al primo turno, `lastContextTokens`,
     `turn_end`
   - `finally`: unsubscribe + release; `CHAT_BUSY` → evento `error` con codice dedicato
6. `POST /api/chats/:chatId/abort`: semantica decisa nel ticket 013, implementata **distinta** tra stop
   esplicito e disconnessione del client (G-12).
7. Heartbeat/comments SSE ogni 15 s per non farsi chiudere da proxy intermedi.

## Done when

- un messaggio produce la sequenza `turn_start → tool_start → tool_end → text_delta* → turn_end`
  (verificabile con `curl -N`).
- chiudere il client a metà stream: il messaggio assistant viene comunque salvato e ricaricato.
- secondo messaggio concorrente → `error { code: "CHAT_BUSY" }`, nessun messaggio corrotto.
- `GET messages` con `limit=10` restituisce 10 messaggi e `hasMore`.

## Risks

- Il `turnId` deve essere generato **prima** di `acquire()`, perché `emitHitlProposed` lo usa subito.
- Salvare il testo accumulato dai delta perde il testo se un tool produce output non testuale: usare
  il testo finale della sessione come fonte di verità, con i delta solo per lo stream.

## Note dalla review (2026-12-08)

La review del red team ha elencato cinque casi che l'acceptance non copriva:

- **`void emit()` senza `try/catch`**: se la socket è già chiusa, l'unhandled rejection è fatale su Bun.
  Wrappare `writeSSE`, settare `streamClosed = true` al primo errore.
- **Turno abortito**: se `prompt()` lancia (abort), il testo parziale va **salvato** con un marcatore di
  interruzione, altrimenti il messaggio utente resta orfano per sempre.
- **Timeout di turno** (es. 90 s) che chiama `session.abort()` e rilascia il mutex in `finally`; heartbeat
  `: ping` con `clearInterval` nello stesso `finally`.
- **Header anti-buffering**: `X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`.
- **`DELETE /chats/:id` con turno attivo** → `409 CHAT_BUSY`, non cascade mentre `prompt()` gira.
- **Reload a metà stream**: `GET /messages` deve esporre `activeTurnId` e le eventuali `pending_actions`
  orfane (senza messaggio assistant), altrimenti dopo un F5 le card spariscono finché non arriva il
  turn_end.
- **Cursore di paginazione**: fissarlo (`createdAt` + `id` come tiebreak), altrimenti due messaggi con lo
  stesso timestamp si perdono.
- **`TOOL_LABELS`**: non hardcodare le etichette di `books` nel Core — vanno dichiarate
  nell'`AgentDefinition`/`BackendAppDefinition`, altrimenti il Core conosce le app.

## Firme verificate (2026-12-08)

Il mapping degli eventi va fatto così (`docs/research/pi-sdk-api.md` §5):

| Evento Pi | Evento SSE | Nota |
| --------- | ---------- | ---- |
| `message_update` con `assistantMessageEvent.type === "text_delta"` | `text_delta` | |
| `tool_execution_start { toolCallId, toolName }` | `tool_start` | etichetta dall'`AgentDefinition`, non dal Core |
| `tool_execution_end { toolCallId, toolName, isError, durationMs }` | `tool_end` | `ok = !isError` |
| **`agent_settled { aborted }`** | **`turn_end`** | il vero fine turno |

`message_end` **non** chiude il turno: arriva per ogni messaggio, tool result compresi. Usarlo tronca lo
stream al primo tool call.

Token: `session.getContextUsage()` → `{ tokens, contextWindow, percent }`, con `tokens` **nullable**
(subito dopo una compaction). `usage.totalTokens` negli eventi non esiste.

## Decisioni già prese (2026-12-08) — non chiedere

- `POST /api/chats/:chatId/messages` **non** risponde più `409 CHAT_BUSY` se un run è già in corso: usa
  `session.steer(text)`. Il mutex resta per impedire due `prompt()` simultanei (due tab nello stesso
  istante), e in quel caso risponde `409` con il testo conservato nel composer.
- `steer()` che restituisce `"handled"` (consumato da un'estensione) → **non** crea la riga in
  `chat_messages` e non emette `turn_start`.
- `turn_end` si emette su `agent_settled`, con `aborted: true|false`. C'è anche l'evento Pi
  `queue_update` che si può esporre se aiuta la UI a mostrare ciò che è accodato.
- Timeout di turno 90 s: su scadenza `session.abort()`; il testo parziale va salvato con marcatore
  `⚠︎ interrotto` invece di essere perso.

## Confermato con run reale (2026-12-09)

Sequenza effettiva misurata (`docs/research/smoke-pi-sdk.md` §2): `agent_start → turn_start →
message_start/end (system) → message_start/end (user) → message_start (assistant) → message_update
(toolcall_*) → message_end → tool_execution_start → tool_execution_end → message_start/end (toolResult)
→ turn_end → turn_start → … text_delta … → message_end → turn_end → agent_end → agent_settled`.

Conseguenze per il mapping:

- un **run** può contenere **più** `turn_start`/`turn_end` interni: il `turn_end` applicativo va emesso
  solo su `agent_settled`, mai sui `turn_end` di Pi (altrimenti lo stream si chiude a metà);
- `session.abort()` **non** rigetta `prompt()`: risolve dopo `agent_settled { aborted: true }`, e il testo
  parziale è disponibile. Il `catch` serve per gli errori veri (rete, provider, quota), non per l'abort;
- `getContextUsage()` a fine run dà `{ tokens, contextWindow, percent }` (esempio: `421 / 1000000`).

## Resolution (verificato da me)

`bun run typecheck` → 0 · `bun test` → **36 pass / 0 fail**.

Verificato nel codice, non solo nel report: `turn_end` emesso solo su `agent_settled` (riga 773),
`steer` instradato sullo stesso `turnId` con evento dedicato (592-595), header `X-Accel-Buffering: no` +
`no-cache, no-transform` (633-634, 868), `CHAT_BUSY` su `DELETE` con turno attivo (414, 502, 659).

Estensione fatta anche a `sessionHost`: `AgentSessionLike.steer()`, `PiSessionHost.steer()`,
`getActiveTurnId()` — con test dedicato («ritorna `no_session` se assente o idle, delega se busy»).
Paginazione con cursore `createdAt + id`.
