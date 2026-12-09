# Session Host Report (Ticket 018)

## API esportata
- `server/src/core/pi/paths.ts`: `safeResolveUnder(root, ...segments)`, `sessionsDirFor(userId, appId, agentId, chatId, dataDir?)`, `sessionsRootDir`, `sandboxDirFor`, `agentDirFor`, `buildPiSessionPath`, `getDataDir`, `InvalidPathSegmentError`.
- `server/src/core/pi/sessionHost.ts`: `PiSessionHost`, `piSessionHost`, `runTurn(session, text, opts?)`, `openOrCreateSessionManager`, `AgentSessionLike` (solo `prompt`, `subscribe`, `abort`, `dispose`, `getActiveToolNames`, `getContextUsage`, `getLastAssistantText`), `TurnRuntimeRef`, `ChatBusyError` (`CHAT_BUSY`), `SessionStorageError` (include path file), `ModelResolutionError` (include `provider/modelId`), `ActiveToolsMismatchError`.
- `server/src/core/pi/fakeSession.ts`: `FakeAgentSession` (esportabile per ticket 022), `fakeTextDeltaEvent`, `fakeToolExecutionStartEvent`, `fakeToolExecutionEndEvent`, `fakeMessageEndEvent`, `fakeAgentSettledEvent`, `createFakeAssistantMessage`.

## Pool, isolamento e timeout
- Chiave pool `${userId}:${chatId}` (Map in ordine LRU): utenti diversi con lo stesso `chatId` restano isolati; `pendingAcquires` previene race asincrone in `acquire()`.
- `ToolContext` congela (`Object.freeze`) `userId`, `appId`, `agentId`, `chatId` nella closure; `turnId` è getter su `turnRef`, azzerato in modo idempotente da `release()`.
- Eviction: TTL inattività **10 min** (`600_000 ms`, sweep ogni 60s `.unref()`) + limite **LRU 20 sessioni**; non vengono mai evictate sessioni `busy`.
- Timeout turno **90 s** (`runTurn`): allo scadere chiama `session.abort()`, non rigetta `prompt()` (confermato su Pi SDK v1.8.0) e restituisce `{ timedOut, aborted, partialText }` da `getLastAssistantText()`.

## Costruzione sessione Pi SDK
- `DefaultResourceLoader({ cwd: sandboxDir, agentDir, systemPromptOverride, appendSystemPromptOverride: () => [], noExtensions: true })` + `await loader.reload()`.
- `ModelRuntime.create({ authPath: safeResolveUnder(agentDir, "auth.json"), modelsPath: null })` + `setRuntimeApiKey` da `OPENCODE_API_KEY` se necessario; nota SDK: `CreateModelRuntimeOptions` usa `authPath` (non `agentDir`). `init()` verifica il modello con fail-fast.
- `openOrCreateSessionManager`: valida righe JSONL e header; riprende il `.jsonl` più recente o crea con `SessionManager.create(sandboxDir, sessionsDir)`.
- `createAgentSession({ ..., noTools: "all", tools: allowedToolNames, customTools, thinkingLevel: agent.thinkingLevel ?? "low" })`, `setAutoCompactionEnabled(false)` e assert esatto su `session.getActiveToolNames()`.

## Verifica
- `bun run typecheck` → exit 0 (`shared`, `server`, `web`, `cli`).
- `bun test server/src/core/pi` → **15 pass, 0 fail** (67 expect): `CHAT_BUSY` + race in-flight, isolamento `userId:chatId`, `dispose`, `paths` anti-traversal, eviction TTL/LRU solo idle, `ToolContext`/`turnRef`, `FakeAgentSession`, timeout `runTurn` con parziale, fail-fast modello, JSONL corrotto con path file, verifica offline Pi SDK su `getActiveToolNames()`.

## Cosa resta al ticket 019
- Route `/api/apps/:appId/chats` e `/api/chats/:chatId/{messages,abort}` con ownership check su DB e `turnId` per turno.
- Bridge SSE (`session.subscribe` → `text_delta`, `tool_start`, `tool_end`, `hitl_proposed`, chiusura su `agent_settled { aborted }`) e salvataggio parziale su `timedOut`/`aborted`.
- Integrare `piSessionHost.init()` all'avvio (`src/index.ts`), passare `(user.id, chatId)` a `abort`/`dispose`, e decidere gestione secondo messaggio (`CHAT_BUSY` vs `steer()`).

REPORT: session-host — paths, FakeAgentSession e PiSessionHost (pool userId:chatId, LRU 20, TTL 10m, timeout 90s, tool allowlist) implementati; typecheck exit 0 e 15/15 test verdi.
