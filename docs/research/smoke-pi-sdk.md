# Smoke test Pi SDK v1.8.0 (`opencode-go` / Windows & `oven/bun:1-slim`)

Verifica empirica end-to-end con `/tmp/pos-smoke/` isolato (nessun `package.json` / `node_modules` nella repo) e copia di `~/.pi/agent` in `agent-dir` (provider `opencode-go`, modello `deepseek-v4.1-flash`). Script di riferimento in `docs/research/smoke/`.

## 1. Versioni risolte (`bun 1.4.5`)

| Pacchetto | Range (`package.json`) | Risolta (`bun.lock`) | Note |
| --- | --- | --- | --- |
| `@earendil-works/pi-coding-agent` | `^1.8.0` | `1.8.0` | include `pi-ai@1.8.0`, `pi-agent-core@1.8.0`, `typebox@1.3.27` |
| `hono` | `^5.0.0` | `5.0.0` | lo spec `01-core-backend.md` cita 4.x: `bun add` risolve `5.0.0` |
| `drizzle-orm` | `^0.45.4` | `0.45.4` | — |
| `better-auth` | `^1.7.30` | `1.7.30` | — |
| `typebox` | `^1.4.8` | `1.4.8` | diretta in root; SDK usa internamente `1.3.27` |
| `@types/bun` (dev) / `typescript` (peer) | `latest` / `^7` | `1.4.5` / `7.0.2` | — |

## 2. Sequenza eventi reale (`smoke-live.ts`, tool call + risposta)

`activeTools: ["ping_tool"]`, `model: opencode-go/deepseek-v4.1-flash`, `prompt('Usa ping_tool con x="ciao" e dimmi cosa restituisce.')`:

```text
01 [+    5ms] agent_start
02 [+    5ms] turn_start
03 [+    6ms] message_start (role=system)
04 [+    6ms] message_end (role=system)
05 [+    6ms] message_start (role=user)
06 [+    6ms] message_end (role=user)
07 [+ 1564ms] message_start (role=assistant)
08 [+ 1700ms] message_update (toolcall_start)
09..13        message_update (toolcall_delta) x5
14 [+ 1876ms] message_update (toolcall_end)
15 [+ 1876ms] message_end (role=assistant)
16 [+ 1877ms] tool_execution_start (tool=ping_tool)
17 [+ 1883ms] tool_execution_end (tool=ping_tool,isError=false)
18 [+ 1883ms] message_start (role=toolResult)
19 [+ 1884ms] message_end (role=toolResult)
20 [+ 1884ms] turn_end
21 [+ 1886ms] turn_start
22 [+ 3304ms] message_start (role=assistant)
23 [+ 3304ms] message_update (text_start)
24 [+ 3305ms] message_update (text_delta:"Restituisce `")
25 [+ 3337ms] message_update (text_delta:"pong:ciao`.")
26 [+ 3481ms] message_update (text_end)
27 [+ 3481ms] message_end (role=assistant)
28 [+ 3481ms] turn_end
29 [+ 3482ms] agent_end (willRetry=false,msgs=5)
30 [+ 3483ms] agent_settled (aborted=false)
PROMPT_RESOLVED [+ 3483ms]
```

- `settledCount: 1`, `lastAssistantText: "Restituisce \`pong:ciao\`."`
- `getContextUsage()`: `{"tokens":421,"contextWindow":1000000,"percent":0.0421}`

## 3. Risposte secche

- **`agent_settled` è il segnale giusto?** **Sì.** Arriva **1 sola volta** per turno, dopo `tool_execution_end`, `turn_end` e `agent_end` (`message_end` arriva 5 volte, `turn_end` 2). Su `session.abort()` al 3° `text_delta` emette `message_end (stopReason=aborted)` → `turn_end` → `agent_end` → `agent_settled (aborted=true)`.
- **`prompt()` risolve dopo di lui?** **Sì.** `PROMPT_RESOLVED` avviene immediatamente dopo `agent_settled`. Anche dopo `session.abort()` `prompt()` **risolve normalmente** (non rigetta) dopo `agent_settled (aborted=true)` e `getLastAssistantText()` restituisce il parziale (`"1, 2, 3, 4, 5, 6, 7, 8"`, `tokens: 66`).
- **Il container si comporta come Windows?** **Sì per runtime e SDK, no su mount `:ro` di `agentDir`.** In `oven/bun:1-slim` con `bun install --frozen-lockfile` (su dir scrivibile) + `/agent-dir:ro`, `createAgentSession`, `getActiveToolNames()` (`["ping_tool"]`), `bun:sqlite` e `prompt()` live (`tokens: 433`) funzionano identici a Windows, **a patto** di evitare lockfile su `/agent-dir:ro`.

## 4. Differenze Windows ↔ `oven/bun:1-slim`

| Aspetto | Windows (`win32/x64`) | Container `oven/bun:1-slim` (`linux/x64`) |
| --- | --- | --- |
| `HOME` / `homedir` | `C:\Users\gabri` (`USERPROFILE` impostato) | `/root` (`USERPROFILE: null`, `uid: 0`) |
| Path `SessionManager` | `\tmp\pos-smoke\sandbox\sessions\...jsonl` | `/tmp/sandbox/sessions/...jsonl` |
| `bun install --frozen-lockfile` su `:ro` | n/a | fallisce con `EROFS` (`node_modules` va costruito su fs scrivibile) |
| `auth.json` / `models-store.json` su `:ro` | scrivibili nella copia locale | `FileAuthStorageBackend` e `FileModelsStore` tentano `mkdir *.lock` anche in lettura → `AuthStorage.reload()` ingoia `EROFS` (`hasAuth: false`); `setRuntimeApiKey` lancia `CredentialSynchronizationError` (che allega `credential.key`!) |
| `DefaultResourceLoader` senza `noExtensions` | esegue `npm install` in `agentDir` (~41s) se `settings.json` ha pacchetti | in produzione usare `noExtensions: true`, `modelsPath: null` (in-memory store) e `OPENCODE_API_KEY` via env |
| `bun:sqlite` (WAL, `foreign_keys`, `busy_timeout`) | `wal` / `1` / `5000` | `wal` / `1` / `5000` (identico) |

## 5. Comandi per rieseguire

```powershell
# 1. Prepara workspace isolato e copia config (mai usare ~/.pi/agent direttamente)
mkdir -Force C:\tmp\pos-smoke\agent-dir, C:\tmp\pos-smoke\sandbox | Out-Null
Copy-Item "$env:USERPROFILE\.pi\agent\auth.json","$env:USERPROFILE\.pi\agent\settings.json","$env:USERPROFILE\.pi\agent\models-store.json" C:\tmp\pos-smoke\agent-dir\
cd C:\tmp\pos-smoke; bun init -y; bun add @earendil-works/pi-coding-agent hono drizzle-orm better-auth typebox
Copy-Item C:\Users\gabri\APP\multipiagent\docs\research\smoke\*.ts C:\tmp\pos-smoke\

# 2. Smoke run + abort su Windows
bun run smoke-live.ts
bun run smoke-abort.ts

# 3. Container oven/bun:1-slim (montando pos-smoke e agent-dir in :ro; aggiungi -e RUN_PROMPT=1 per run live)
docker run --rm -v "C:/tmp/pos-smoke:/src:ro" -v "C:/tmp/pos-smoke/agent-dir:/agent-dir:ro" oven/bun:1-slim `
  sh -lc "mkdir -p /app /tmp/sandbox && cp /src/package.json /src/bun.lock /src/smoke-container.ts /app/ && cd /app && bun install --frozen-lockfile && RUN_PROMPT=1 bun run smoke-container.ts"
```

REPORT: smoke — agent_settled arriva 1 volta dopo tool_execution_end e prima del resolve di prompt(), e su container :ro servono modelsPath:null + noExtensions:true per evitare EROFS da proper-lockfile.
