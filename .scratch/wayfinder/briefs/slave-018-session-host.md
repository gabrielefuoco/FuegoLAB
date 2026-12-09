Sei un ingegnere backend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Una sessione agente per chat, riusabile tra turni, isolata per utente, che non va in race e non regala
tool di sistema all'LLM. Chiude il ticket `018` in
`.scratch/wayfinder/tickets/018-pi-session-host.md`.

PERIMETRO — lavori in parallelo con un altro agente
Tuoi: `server/src/core/pi/paths.ts` e `server/src/core/pi/sessionHost.ts` (più eventuali file di test
accanto). Non tuo: `core/auth/*`, `src/index.ts`, `core/db/*`, `core/registry/*` (già scritti), `apps/*`.
Se ti serve `ToolContext`, **importalo** da `core/registry/types.ts`: esiste già, non modificarlo.

COSA LEGGERE PRIMA (tutto, sono brevi e contengono fatti misurati)
1. `.scratch/wayfinder/tickets/018-pi-session-host.md` — comprese le due sezioni in fondo («Note dalla
   review», «Confermato con run reale»): contengono già le risposte e gli errori da non ripetere.
2. `docs/research/pi-sdk-api.md` — **leggilo tutto**. In particolare §2 (system prompt), §5 (eventi),
   §10 (la trappola `noTools`), §11 (run reale: `agent_settled`).
3. `docs/research/smoke-pi-sdk.md` — la sequenza eventi reale e i vincoli del container.
4. `docs/spec/01-core-backend.md`, sezione *Pi session host* (firme già corrette).
5. `docs/source/transcript.txt:5311-5750` — `PiSessionHost` originale, da cui partire per la struttura
   (ma con le correzioni dei documenti sopra).

CONFIGURAZIONE DELLA SESSIONE — questi punti sono già decisi, non reinventarli
```ts
const loader = new DefaultResourceLoader({
  cwd: SANDBOX_DIR,                        // directory vuota, MAI la directory delle credenziali
  agentDir: env.AGENT_DIR,                 // directory dedicata, scrivibile
  systemPromptOverride: () => agent.systemPrompt,
  appendSystemPromptOverride: () => [],    // senza questo il prompt legge APPEND_SYSTEM.md dal disco
  noExtensions: true,                      // evita `npm install` dentro agentDir (~41s al primo avvio)
});
await loader.reload();

const rt = await ModelRuntime.create({ agentDir: env.AGENT_DIR, modelsPath: null });
const model = rt.getModel(env.LLM_PROVIDER, env.LLM_MODEL);
if (!model) throw new Error(`Modello ${env.LLM_PROVIDER}/${env.LLM_MODEL} non risolvibile`);

const { session } = await createAgentSession({
  cwd: SANDBOX_DIR,
  agentDir: env.AGENT_DIR,
  model,
  modelRuntime: rt,
  resourceLoader: loader,
  sessionManager: SessionManager.create(SANDBOX_DIR, sessionsDirFor(userId, appId, agentId, chatId)),
  noTools: "all",
  tools: agent.toolNames,          // allowlist: senza questa l'insieme attivo è VUOTO
  customTools: agent.createTools(toolCtx),
  thinkingLevel: agent.thinkingLevel ?? "low",
});
```
Verifica a runtime: `session.getActiveToolNames()` deve essere **esattamente** `agent.toolNames`.

LAVORO
1. `paths.ts`: `sessionsDirFor(userId, appId, agentId, chatId)` sotto `env.DATA_DIR/sessions`, e un
   helper `safeResolveUnder(root, ...segments)` che rifiuta `..`, separatori nei pezzi e path che escono
   dalla root (`path.resolve().startsWith(root + path.sep)`). Usalo ovunque si costruisca un path.
2. `sessionHost.ts`: classe `PiSessionHost` con
   - pool `Map<`${userId}:${chatId}`, PooledSession>` (chiave con **entrambi**: mai solo `chatId`),
   - `turnRef` mutabile `{ turnId, emitHitlProposed }`,
   - `acquire({ userId, appId, agent, chatId })` → `{ session, release }`; se la chat è occupata
     restituisce un errore tipizzato `CHAT_BUSY` (il ticket 019 deciderà se diventa `steer`),
   - `release()` che azzera il `turnRef`,
   - `abort(chatId)`, `dispose(chatId)`, `disposeAll()`,
   - eviction a 10 minuti di inattività **e** limite LRU di 20 sessioni,
   - **timeout di turno 90 s**: esposto come `runTurn(session, text, opts)` o simile, che su scadenza
     chiama `session.abort()`. Attenzione: `abort()` **non** fa rigettare `prompt()` (verificato), quindi
     il testo parziale resta disponibile con `getLastAssistantText()`.
3. Interfaccia `AgentSessionLike` (solo `prompt`, `subscribe`, `abort`, `dispose`, `getActiveToolNames`,
   `getContextUsage`, `getLastAssistantText`) e un **finto** per i test
   (`core/pi/__tests__/fakeSession.ts` oppure `core/pi/fakeSession.ts`): emette una sequenza di eventi
   programmata (delta, tool start/end, `agent_settled`). Serve al ticket 022: rendilo esportabile.
4. `ToolContext`: `userId`, `appId`, `agentId`, `chatId`, `turnId` come **getter** su `turnRef`,
   `emitHitlProposed`. Il `userId` deve essere chiuso nella closure: nessun tool lo riceve come parametro.
5. Errori: se il JSONL non si apre o è corrotto, il messaggio deve dire **quale file**; se il modello
   non si risolve, fail-fast all'avvio con il nome del modello.

VERIFICA
- `bun run typecheck` → exit 0.
- un test (`bun test server/src/core/pi`) che dimostri: (a) due `acquire` sulla stessa chat → `CHAT_BUSY`;
  (b) `dispose` rimuove la voce dal pool; (c) `paths` rifiuta `..` e `a/b` come `userId`;
  (d) l'eviction libera solo sessioni non occupate; (e) il finto emette gli eventi nell'ordine atteso.
- **Non** eseguire un run reale contro il provider: costerebbe token e non serve qui (c'è già
  `docs/research/smoke-pi-sdk.md`).

OUTPUT
`docs/research/session-host-report.md` (max ~50 righe): API esportata, scelte sui timeout, come si
costruisce una sessione, output dei test, e cosa resta al ticket 019.
Ultima riga: `REPORT: session-host — <una riga con l'esito>`, poi stampa solo quella riga.
