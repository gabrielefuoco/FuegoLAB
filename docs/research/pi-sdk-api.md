# Superficie API reale di `@earendil-works/pi-coding-agent`

Verificato su **v1.8.0** installata localmente in
`C:\Users\gabri\AppData\Local\pi-node\current\node_modules\@earendil-works\pi-coding-agent`
(file: `docs/sdk.md`, `examples/sdk/*.ts`, `dist/core/*.d.ts`). Nessuna affermazione qui viene dal
transcript: dove il transcript diverge, è indicato.

Chiude il ticket **Superficie API reale di Pi SDK**.

---

## 1. Il factory

```ts
import { createAgentSession, DefaultResourceLoader, SessionManager } from "@earendil-works/pi-coding-agent";

const { session } = await createAgentSession({ … });
// → CreateAgentSessionResult { session, modelFallbackMessage? }
```

`CreateAgentSessionOptions` (`dist/core/sdk.d.ts`), campi che ci servono:

| Campo | Tipo | Note |
| ----- | ---- | ---- |
| `cwd` | `string` | workspace per discovery di risorse/contesto e **per i path dei tool built-in**. Default `process.cwd()` |
| `agentDir` | `string` | config globale. Default `~/.pi/agent`. Sostituisce di fatto `PI_CODING_AGENT_DIR` in modo esplicito |
| `model` | `Model<any>` | default da settings, altrimenti primo disponibile |
| `thinkingLevel` | `ThinkingLevel` | default `"medium"`, clampato alle capacità del modello |
| `noTools` | `"all" \| "builtin"` | **non è un booleano** |
| `tools` | `string[]` | allowlist; `[]` disabilita tutto (MCP compresi) |
| `excludeTools` | `string[]` | denylist applicata dopo `tools` |
| `customTools` | `ToolDefinition[]` | **esiste**, e sono i nostri |
| `resourceLoader` | `ResourceLoader` | default `DefaultResourceLoader` |
| `sessionManager` | `SessionManager` | default `SessionManager.create(cwd)` |
| `settingsManager` | `SettingsManager` | default `SettingsManager.create(cwd, agentDir)` |

### Correzione 1 — `noTools: true` non esiste

Il transcript scrive `noTools: true`. Il tipo è `"all" | "builtin"`:

- `"all"` → nessun tool attivo, **solo** quelli che registriamo con `customTools`
- `"builtin"` → disattiva read/bash/edit/write ma **lascia attivi i tool delle estensioni**

Per un agente di dominio che deve vedere esclusivamente i propri 4 tool: `noTools: "all"` +
`customTools: [...]`. `"builtin"` non basta: lascerebbe passare tool di estensioni caricate dal
`DefaultResourceLoader` (`~/.pi/agent` contiene estensioni reali su questa macchina).

Verifica da mettere in un test: `session.getActiveToolNames()` deve restituire esattamente i nostri.

## 2. System prompt — il punto in cui il transcript sbaglia di più

Il transcript: `new DefaultResourceLoader({ systemPrompt: agent.systemPrompt })`.
**Quel campo non esiste.**

`DefaultResourceLoaderOptions` (`dist/core/resource-loader.d.ts`):

```ts
interface DefaultResourceLoaderOptions {
  cwd: string;                                                     // obbligatorio
  agentDir: string;                                                // obbligatorio
  settingsManager?: SettingsManager;
  eventBus?: EventBus;
  packageCommandOutput?: PackageCommandOutput;
  systemPromptOverride?: (base: string | undefined) => string | undefined;
  appendSystemPromptOverride?: (base: string[]) => string[];
}
```

Il pattern corretto (`examples/sdk/03-custom-prompt.ts`), **sostituire** il prompt da coding agent:

```ts
const loader = new DefaultResourceLoader({
  cwd: sandboxDir,            // NON la directory di pi-config
  agentDir: PI_CONFIG_DIR,
  systemPromptOverride: () => LIBRARIAN_SYSTEM_PROMPT,
  // senza questo, DefaultResourceLoader aggiunge APPEND_SYSTEM.md da agentDir o <cwd>/.pi
  appendSystemPromptOverride: () => [],
});
await loader.reload();        // obbligatorio: senza reload il loader non è inizializzato
```

Due dettagli che rompono tutto in silenzio:

1. **`await loader.reload()`** — il transcript non lo chiama mai.
2. **`appendSystemPromptOverride: () => []`** — senza, il prompt finale è `LIBRARIAN_SYSTEM_PROMPT` +
   istruzioni di progetto lette dal disco. L'agente erediterebbe regole che non abbiamo scritto.

## 3. Sessioni

```ts
SessionManager.inMemory(cwd?)        // niente file
SessionManager.create(cwd, dir?)     // nuova sessione persistente
SessionManager.continueRecent(cwd)
await SessionManager.list(cwd)       // → SessionInfo[] con .path, .id, .firstMessage
SessionManager.open(path)            // apri un file specifico  ✓ (il transcript lo usa bene)
```

`session.sessionFile` espone il path; `session.sessionId` l'id.

**Scelta da fare nel Core:** `create(cwd, customDir)` accetta una directory esplicita, quindi si può
avere `sessions/<userId>/<appId>/<agentId>/<chatId>/` **senza** dipendere dalla codifica del `cwd`.
Meglio di `open(path)` con un path costruito a mano: `create` non richiede che il file esista già.

## 4. Ciclo di vita e prompt

```ts
await session.prompt(text, options?): Promise<void>   // risolve a run finito, retry inclusi
await session.abort(): Promise<void>                  // ferma e attende l'idle
await session.waitForIdle(): Promise<void>
session.dispose(): void                               // abort + rimozione listener
session.steer(text)   / session.followUp(text)        // → "queued" | "handled"
session.getSteeringMessages() / getFollowUpMessages() / clearQueue()
```

### Correzione 2 — `prompt()` concorrente non è solo «rifiutato»

Il transcript costruisce un mutex e risponde `CHAT_BUSY` perché «Pi rifiuta chiamate `prompt()`
concorrenti». Vero, ma incompleto: **`prompt()` senza scelta rigetta se la sessione sta già streamando**,
mentre `steer()` e `followUp()` permettono di accodare. Sono due comportamenti diversi e il secondo è
spesso quello che l'utente vuole («mentre risponde, aggiungo un dettaglio»).

Decisione da prendere (ticket *Politica di modelli, sessioni e token*): `409 CHAT_BUSY` oppure
`followUp()` con un evento SSE che dice «messaggio accodato». Il mutex resta necessario come garanzia
semplice, ma non è l'unica strada.

## 5. Eventi

```ts
const unsubscribe = session.subscribe((event) => { … });   // subscribe prima di prompt()
```

Forme verificate (`dist/core/agent-session.d.ts`, `dist/core/extensions/types.d.ts`):

| Evento | Payload |
| ------ | ------- |
| `message_start` | `{ message }` |
| `message_update` | `{ message, assistantMessageEvent }` — per lo streaming: `assistantMessageEvent.type === "text_delta"` → `.delta` |
| `message_end` | `{ message }` — **un messaggio**, non il turno |
| `tool_execution_start` | `{ toolCallId, toolName, args, parentToolCallId? }` |
| `tool_execution_update` | `{ toolCallId, toolName, args, partialResult }` |
| `tool_execution_end` | `{ toolCallId, toolName, result, isError, durationMs? }` |
| `turn_end` | `{ turnIndex, message, toolResults, messageEntryId, toolResultEntryIds }` |
| `agent_end` | `{ messages, willRetry }` — un run di basso livello; possono seguire retry o lavoro in coda |
| `agent_settled` | `{ aborted }` — **qui Pi non continuerà più da solo** |
| `queue_update`, `compaction_*`, `thinking_level_changed`, `session_info_changed`, `entry_appended` | … |

### Correzione 3 — il turno finisce con `agent_settled`, non con `message_end`

Il transcript usa `message_end` per chiudere il turno e mandare `turn_end` al client. `message_end`
arriva **per ogni messaggio** (assistant, toolResult): chiudere lì lo stream tronca il turno appena
c'è un tool call. Il segnale giusto è `agent_settled { aborted }`, che dice anche **se** il run è
stato interrotto — esattamente l'informazione che serve per salvare il parziale con un marcatore
(vedi il difetto G-40).

## 6. Token di contesto

### Correzione 4 — `usage.totalTokens` negli eventi non è la strada

Per il contatore «4.2k ctx»:

```ts
session.getContextUsage(): ContextUsage | undefined
// ContextUsage { tokens: number | null, contextWindow: number, percent: number | null }
```

`tokens` è `null` subito dopo una compaction, prima della risposta successiva. Il contatore deve gestire
il `null`, non mostrare `0`.

Altri metodi utili: `getSessionStats()`, `getActiveToolNames()`, `setActiveToolsByName()`,
`getAvailableThinkingLevels()`, `setAutoCompactionEnabled(false)` ← per disattivare la compaction, che
è una decisione già presa.

## 7. Tool personalizzati

`customTools: ToolDefinition[]`, forma (`examples/sdk/06-extensions.ts`):

```ts
{
  name: "search_books",
  label: "Cerca libri",
  description: "…",
  parameters: Type.Object({ query: Type.String(), … }),   // TypeBox
  execute: async (toolCallId, params, signal, onUpdate, ctx) => ({
    content: [{ type: "text", text: JSON.stringify(data) }],
    details: {},
  }),
}
```

- **TypeBox**: `import { Type } from "typebox"` è corretto. `typebox@1.3.27` è **dipendenza diretta**
  del pacchetto: nessun bisogno di aggiungerla separatamente (meglio aggiungerla comunque, con la
  stessa major, per non dipendere da una transitiva).
- `execute` ha cinque parametri: `signal` è un `AbortSignal` (da propagare a `fetch` di Google Books) e
  `ctx` dà accesso al contesto dell'estensione. Il transcript ne usa due: funziona, ma si butta via
  la cancellazione.
- Il valore di ritorno è `{ content: [...], details }` — confermato.
- Per registrare tool da un'estensione il metodo è `pi.registerTool({...})`; il campo `customTools` del
  factory evita l'estensione ed è la via più diretta per il nostro caso.

## 8. Provider e credenziali

- `agentDir` (opzione) o `PI_CODING_AGENT_DIR` (env) spostano `~/.pi/agent`: **entrambi** esistono
  (`docs/environment-variables.md:81`). Preferire l'opzione esplicita: l'env è globale al processo e in
  un container multi-utente è un effetto collaterale.
- Da `agentDir` l'SDK legge `settings.json`, `models.json`, `auth.json`. Quindi la configurazione
  opencode-go della CLI si eredita copiando quella cartella — ma è anche la cartella che **non deve
  mai finire in `cwd`** (vedi G-34).
- Il modello si può fissare per agente con `model` (oggetto `Model`) oppure lasciare che venga dai
  settings. `thinkingLevel` accetta i livelli restituiti da `session.getAvailableThinkingLevels()`.

## 9. Riepilogo: cosa il transcript sbaglia

| Il transcript scrive | La realtà (v1.8.0) | Conseguenza se non corretto |
| -------------------- | ------------------ | --------------------------- |
| `noTools: true` | `noTools: "all" \| "builtin"` | tipo invalido; con `"builtin"` l'agente eredita tool di estensione |
| `new DefaultResourceLoader({ systemPrompt })` | `{ cwd, agentDir, systemPromptOverride, appendSystemPromptOverride }` + `await reload()` | non compila; o il prompt resta quello da coding agent |
| nessun `appendSystemPromptOverride: () => []` | obbligatorio | il prompt include istruzioni lette dal disco |
| `e.type === "message_end"` chiude il turno | `agent_settled { aborted }` | turno troncato al primo tool call |
| `usage.totalTokens` dagli eventi | `session.getContextUsage()` | contatore sempre a 0 o `NaN` |
| `cwd: PI_CONFIG_DIR` | `cwd` = workspace dei tool built-in | `auth.json` raggiungibile dai tool |
| mutex obbligatorio su `prompt()` | esistono `steer()` e `followUp()` | si risponde 409 quando si potrebbe accodare |
| `execute(_toolCallId, params)` | 5 parametri, `signal` compreso | `fetch` non cancellabile su abort |

**Cosa invece il transcript azzecca:** `customTools`, `SessionManager.open(path)`, la forma degli
eventi `message_update`/`assistantMessageEvent.text_delta`/`tool_execution_*`, `{ content, details }`,
`getLastAssistantText()`, `dispose()`, `abort()`, `typebox` come nome del pacchetto.

## 10. Verifica empirica (eseguita il 2026-12-08)

Non solo letta: **eseguita**. Script conservato in `docs/research/pi-sdk-probe.mjs`, usando l'installazione globale
(v1.8.0), `agentDir` = copia di `~/.pi/agent`, `cwd` = directory sandbox vuota, nessun `prompt()`
(quindi zero token consumati).

### `noTools` + `customTools`: la combinazione del transcript non funziona

| Configurazione | `getActiveToolNames()` |
| -------------- | ---------------------- |
| `noTools: "all"` (senza `tools`) | `[]` ← **il tool custom è registrato ma NON attivo** |
| `noTools: "all"` + `tools: ["ping_tool"]` | `["ping_tool"]` ✓ |
| `noTools: "builtin"` | `["ping_tool"]` (ma passerebbero anche i tool delle estensioni) |
| nessun `noTools` (default) | `["read","bash","edit","write","ping_tool"]` |

Questo è **il difetto più insidioso di tutto il materiale**: `noTools: "all"` non significa «solo i miei
tool», significa «nessun tool», e `customTools` da solo non li riattiva. Un agente configurato come nel
transcript (`noTools: true` + `customTools`) avrebbe **zero tool**: non chiamerebbe mai `search_books`,
risponderebbe «non ho accesso alla tua libreria», e nessun test di tipo se ne accorgerebbe. È un guasto
funzionale silenzioso, non un errore di compilazione.

**Configurazione corretta e verificata:**

```ts
noTools: "all",
tools: ["search_books", "get_library", "propose_book_actions", "propose_book_delete"],
customTools: agent.createTools(toolCtx),
```

Con l'allowlist esplicita l'insieme attivo è **esattamente** quello dichiarato. Da qui l'invariante per il
Core: un test che confronta `getActiveToolNames()` con la lista dichiarata nell'`AgentDefinition`. Se
qualcuno rinomina un tool e dimentica l'allowlist, il test lo prende.

### Gli altri fatti misurati

- **Il modello si risolve da `agentDir`**: con una copia di `~/.pi/agent` la sessione ha creato
  `session.model` correttamente (`gemini-4-argon` dai settings copiati), **senza rete e senza prompt**.
  Quindi l'ereditarietà del provider funziona, e una sessione si può costruire offline.
- **`SessionManager.create(cwd, customDir)`** crea il file nella directory indicata, con nome
  `<timestamp>_<uuid>.jsonl`. Il path è gestibile: non serve costruirlo a mano.
- **`session.systemPrompt`** con `systemPromptOverride` + `appendSystemPromptOverride: () => []`
  restituisce il nostro testo **più un blocco `<cwd>…</cwd>` aggiunto dall'SDK**. Non è un errore, ma va
  saputo: il prompt finale non è byte-identico a quello che scriviamo.
- **`getContextUsage()`** prima di qualsiasi messaggio restituisce `{ tokens: 0, contextWindow:
  1048576, percent: 0 }` — in questa versione `tokens` è `0`, non `null` (il tipo resta nullable).
- `getCallableToolNames()` restituisce lo stesso insieme di `getActiveToolNames()` in assenza di
  restrizioni di modello.

## 11. Verificato con un run vero (2026-12-09)

`docs/research/smoke-pi-sdk.md` ha chiuso le quattro domande aperte, con un run completo (tool call +
risposta) su Windows e dentro `oven/bun:1-slim`.

1. **`agent_settled` è il segnale giusto**: arriva **una volta** per turno, dopo `tool_execution_end`,
   `turn_end` e `agent_end`. `message_end` arriva 5 volte e `turn_end` 2 nello stesso run: chiudere su
   `message_end` avrebbe troncato lo stream al primo tool call.
2. **`prompt()` risolve subito dopo `agent_settled`** — non prima.
3. **`session.abort()` non rigetta `prompt()`**: risolve normalmente dopo `agent_settled { aborted:
   true }` e `getLastAssistantText()` restituisce il parziale. Il testo generato non si perde mai: va
   solo salvato.
4. **Container = Windows** per SDK e `bun:sqlite` (pragma `wal`/`1`/`5000` identici), con due vincoli:
   su `agentDir` montata `:ro`, `FileAuthStorageBackend`/`FileModelsStore` falliscono con `EROFS` al
   `mkdir *.lock`; e `DefaultResourceLoader` senza `noExtensions: true` esegue `npm install` dentro
   `agentDir` se `settings.json` elenca pacchetti (~41 s). In produzione: `noExtensions: true` +
   `modelsPath: null`.

**Versioni risolte**: SDK 1.8.0 · `hono` **5.0.0** · `drizzle-orm` 0.45.4 · `better-auth` 1.7.30 ·
`typebox` 1.4.8 diretta · `typescript` 7.0.2.

### Ultimo residuo

Un solo punto resta aperto, e non è tecnico: il vero `tailscale serve` con browser reali (cookie
`__Secure-`, installazione PWA). Si verifica al primo deploy, nel ticket *Immagine Docker e primo
deploy sul mate*.
