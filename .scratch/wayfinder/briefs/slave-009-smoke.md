Sei un ingegnere che esegue una verifica. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Provare **con un run vero** che l'SDK risponde e che il turno si chiude dove crediamo, e fissare le
versioni delle dipendenze. Chiude il ticket `009` in
`.scratch/wayfinder/tickets/009-smoke-test-toolchain.md`.

REGOLE DI ISOLAMENTO (lavori in parallelo ad altri due agenti)
- **Non creare `package.json`, `bun.lock` o `node_modules` nella repo**: lo scaffold del monorepo è un
  altro ticket e un altro agente. Lavora in `/tmp/pos-smoke/`.
- Gli unici file che scrivi nella repo sono `docs/research/smoke-pi-sdk.md` e, se vuoi, gli script di
  prova in `docs/research/smoke/`.
- `bun` è `~/bin/bun.exe` (PATH, v1.4.5). Docker è disponibile.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/009-smoke-test-toolchain.md` — cosa serve.
2. `docs/research/pi-sdk-api.md` — **leggi tutto**: contiene già quattro correzioni verificate e una
   trappola misurata (`noTools: "all"` da solo lascia ZERO tool attivi; serve anche `tools: [...]`).
   Ripartire da lì, non rifare quelle prove.
3. `docs/research/pi-sdk-probe.mjs` — il probe già usato, da cui partire.
4. `docs/spec/01-core-backend.md`, sezione *Pi session host*.

LAVORO
1. In `/tmp/pos-smoke/` crea un workspace con le dipendenze del progetto:
   `@earendil-works/pi-coding-agent`, `hono`, `drizzle-orm`, `better-auth`, `typebox`. Installa e
   **annota le versioni risolte** (servono ai `package.json` veri).
2. Smoke con un **run vero** (nessun prompt a vuoto):
   - `agentDir` = **copia** di `~/.pi/agent` (contiene `auth.json` con il provider `opencode-go`;
     non toccare l'originale, non stamparne il contenuto, non copiarlo nella repo);
   - `cwd` = directory sandbox vuota;
   - `ModelRuntime.create()` + `getModel("opencode-go", "deepseek-v4.1-flash")` e passa `model`;
   - `noTools: "all"` + `tools: ["ping_tool"]` + un `customTools` con `ping_tool`;
   - `subscribe` che logga **tipo e ordine** di ogni evento ricevuto;
   - un `prompt()` breve (es. «usa ping_tool con x="ciao" e dimmi cosa restituisce») — deve essere
     l'unico consumo di token, tienilo minimo.
   Registra: sequenza esatta degli eventi, se `agent_settled` arriva **una volta** e **dopo** i
   `tool_execution_end`, se `prompt()` risolve dopo `agent_settled`, il valore di `getContextUsage()`
   a fine run, e `getActiveToolNames()`.
3. **Timeout**: verifica che un `session.abort()` a metà run produca `agent_settled { aborted: true }` e
   che il testo parziale resti leggibile con `getLastAssistantText()`.
4. **Container**: con `oven/bun:1-slim`, monta `/tmp/pos-smoke` e la copia di `agentDir` in sola lettura,
   esegui `bun install --frozen-lockfile` e la **creazione** della sessione + `getActiveToolNames()`.
   Il `prompt()` dentro il container **non** è richiesto (in produzione la chiave arriverà da
   `OPENCODE_API_KEY`, che qui non è impostata): se riesci a farlo senza esporre segreti, fallo e dillo.
5. Annota ogni differenza Windows ↔ container (path, HOME, permessi, `bun:sqlite`).

OUTPUT — `docs/research/smoke-pi-sdk.md`, in italiano, max ~120 righe
Contenuto: versioni risolte in tabella; la sequenza degli eventi incollata; la risposta secca alle
domande «`agent_settled` è il segnale giusto?», «`prompt()` risolve dopo di lui?», «il container si
comporta come Windows?»; i comandi esatti per rieseguire tutto. Nessun segreto nel documento: cita solo
il *nome* del provider, mai la chiave.

L'ultima riga del file deve essere:
`REPORT: smoke — <una riga con il risultato più importante>`
Quando hai finito, stampa a schermo solo quella riga.
