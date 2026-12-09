# Report Ticket 019 — Route chat e streaming SSE

## Endpoint REST implementati (`server/src/core/chat/routes.ts`)
- `GET /api/apps/:appId/chats`: lista per `(userId, appId)` ordinata `updatedAt desc`, con `pendingCount` (`LEFT JOIN` + `count(case ...)`), `archived`, `lastContextTokens` nullable.
- `POST /api/apps/:appId/chats`: valida `appId`/`agentId` sul registry, crea `<dataDir>/sessions/<userId>/<appId>/<agentId>/<chatId>` con `sessionsDirFor`, inserisce con `lastContextTokens: null` (`201`).
- `GET /api/chats/:chatId/messages`: paginazione `?before=<iso>|<id>` (o `?before=<iso>&beforeId=<id>`) + `?limit=<n>`, tiebreak `(createdAt, id)`, `hasMore`, `nextCursor`, `actions` del turno e `activeTurnId` (G-41).
- `PATCH /api/chats/:chatId`: rinomina/archivia; `409 CHAT_BUSY` se turno attivo.
- `DELETE /api/chats/:chatId`: `409 CHAT_BUSY` se attivo; altrimenti `dispose(userId, chatId)`, delete cascade DB, rimozione JSONL validata con `safeResolveUnder`.
- `POST /api/chats/:chatId/abort`: `sessionHost.abort(userId, chatId)`; `prompt()` risolve senza rigettare e salva il parziale con `⚠︎ interrotto`.
- `POST /api/chats/:chatId/messages`: ownership + cap 8000 char (`413`); se run attivo usa `steer()` (`steer_queued` sullo stesso `turnId`, niente `chat_messages` se `"handled"`), altrimenti `acquire()` (`409` su race) e `runTurn()` (timeout 90s con salvataggio parziale).

## Contratto SSE (`shared/src/sse.ts`)
- Header: `X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`; heartbeat `: ping\n\n` ogni 15 s (`clearInterval` in `finally`); `writeSSE` serializzato in `try/catch` con `streamClosed` (disconnessione client non chiama `abort()`).
- Eventi: `turn_start { turnId, userMessageId }` · `steer_queued { turnId, userMessageId, status }` · `tool_start { toolCallId, toolName, label }` (da `AgentDefinition.toolLabels`) · `tool_end { toolCallId, toolName, ok }` · `text_delta { delta }` · `hitl_proposed { action }` · `turn_end { turnId, assistantMessageId, contextTokens, aborted, chatTitle? }` (solo su `agent_settled`, mai sui `turn_end`/`message_end` interni di Pi) · `error { code, message }`.
- Fine turno: testo salvato da `getLastAssistantText()`, titolo al primo turno (`<=48` char), `lastContextTokens` omesso se `tokens === null`.

## Output `curl -N` misurato (server di test con `FakeAgentSession`, 0 token)
```text
HTTP/1.1 200 OK
Content-Type: text/event-stream
Cache-Control: no-cache, no-transform
X-Accel-Buffering: no

event: turn_start
data: {"turnId":"68c8ebe7-1a69-4c88-bc26-3feebb4d1f17","userMessageId":"9f1a8c51-3c9b-49ef-bd49-622c6307f4e9"}

event: tool_start
data: {"toolCallId":"tc-1","toolName":"search_books","label":"Cerco metadati libri..."}

event: tool_end
data: {"toolCallId":"tc-1","toolName":"search_books","ok":true}

event: text_delta
data: {"delta":"Ti consiglio "}

event: text_delta
data: {"delta":"Solaris."}

event: turn_end
data: {"turnId":"68c8ebe7-1a69-4c88-bc26-3feebb4d1f17","assistantMessageId":"3cdc89f5-efeb-4f47-a476-cbc02fa6a439","contextTokens":120,"aborted":false,"chatTitle":"Consigliami Solaris"}
```

## Estensione `PiSessionHost` (`server/src/core/pi/sessionHost.ts`)
- `AgentSessionLike.steer(text: string): Promise<"queued" | "handled">`, `PiSessionHost.steer(userId, chatId, text): Promise<"queued" | "handled" | "no_session">`, `PiSessionHost.getActiveTurnId(userId, chatId): string | null`; aggiornato `FakeAgentSession` (`steer`, `steerHistory`, `onSteer`).

## Esiti verifica
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`).
- `bun test`: `36 pass, 0 fail` (11 test in `core/chat/__tests__/routes.test.ts`, 12 in `core/pi/__tests__/sessionHost.test.ts`, 4 in `core/pi/__tests__/paths.test.ts`, 9 in `core/hitl/__tests__/hitl.test.ts`).

## Cosa resta al ticket 021 (`apps/books`)
- Schema `apps/books/schema.ts` (`timestamp_ms` + `dedupeKey`) e migration `db:generate`; `googleBooks.ts`, `booksService.ts` (difese download copertine + deduplica), 4 tool con `toolLabels` in `BackendAgentDefinition`, `hitlHandlers.ts` (`book.upsert`/`book.delete`), `prompt.ts`, route `books` e registrazione in `core/registry/index.ts`.

REPORT: chat-sse — CRUD chat, paginazione (createdAt,id), streaming SSE su agent_settled, steer() e abort/timeout implementati e verificati (typecheck 0, 36/36 test verdi, curl -N verificato).
