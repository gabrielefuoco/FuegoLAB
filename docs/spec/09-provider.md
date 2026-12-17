# 09-provider · Il confine fra il Core e chi esegue gli agenti

Il Core **non sa come funziona Pi**. Sa che esiste un *provider*: qualcuno che apre una
sessione per un turno, racconta cosa succede con eventi tipizzati, e si chiude. Questo
documento è il contratto (`ticket 155`).

```
shared/src/provider.ts              il vocabolario: descriptor, eventi, sessione
server/src/core/providers/types.ts  il lato Core: openSession, ProviderHost, errori
server/src/core/providers/registry.ts  da `AGENT_PROVIDER` all'adapter (fail-fast)
server/src/core/providers/pi/adapter.ts    l'unico posto che apre una sessione Pi
server/src/core/providers/pi/translate.ts  l'unico posto che legge un evento Pi
server/src/core/chat/turnEvents.ts         ProviderEvent → SSE (traduzione pura)
```

`core/pi/sessionHost.ts` resta solo come **alias di import** del vecchio percorso.

## Il contratto

- `ProviderDescriptor`: `id`, `capabilities` (`compaction: native | turn-event`,
  `steer: native | queued`, `concurrentTurns`, `sandboxedCommands`) e la lista chiusa di
  `events` che l'adapter può emettere. **Le differenze sono dati, non `if`**: un ramo
  `if (provider.id === …)` nel percorso del turno è la prova che il confine è sbagliato.
- `ProviderEvent`: `thinking_*`, `text_delta`, `tool_start`/`tool_end` (nome, non
  etichetta: la copy è del Core), `compaction_*`, `turn_settled`. Aggiungere una variante è
  un atto deliberato: `PROVIDER_EVENT_TYPES` non compila se la dimentichi.
- `ProviderSession`: `subscribe` (eventi normalizzati), `runTurn`, `steer`, `abort`,
  `compact`, `contextTokens`, `assistantText`, `getActiveToolNames`,
  `autoCompactionEnabled`, `disposed`, `dispose`.
- `ProviderHost` (`providers/types.ts`): il registro dei turni (busy, tetto,
  `steer`/`abort`/`dispose`, `inspectAgentPolicy`). Il Core vede **solo** questo.

## Aggiungere un provider

1. Una cartella `server/src/core/providers/<id>/` con `adapter.ts` (apre la sessione) e
   `translate.ts` (eventi del vendor → `ProviderEvent`). Nient'altro del Core cambia.
2. Un `ProviderDescriptor`: riempi `capabilities` con la verità del runtime, non con
   quella che fa comodo (se compatta il Core, `compaction: "turn-event"`).
3. Una riga in `providers/registry.ts` (`PROVIDERS` e `KNOWN_PROVIDER_IDS`).
4. `AGENT_PROVIDER=<id>`; un id sconosciuto **ferma l'avvio**, non il primo turno.
   (`LLM_PROVIDER` è un'altra cosa: è il provider *del modello*, dentro l'adapter.)
5. Il test che vale come criterio: `providers/__tests__/twoAdapters.test.ts` monta due
   adapter e pretende gli stessi eventi, le stesse SSE e lo stesso esito. Se il nuovo
   adapter non ci passa, il seam è nel posto sbagliato.

## Ipotesi (non verità)

- **La policy dei tool è del Core** (`pi/toolPolicy.ts`): quali aree sono scrivibili, cosa
  un agente può toccare. Il **come** applicarla è dell'adapter: un secondo provider può
  scoprire che la regola non è generale (per OpenBot l'`Access` setting non limita i server
  MCP, per esempio). Quando succede, si scrive qui.
- **La compaction ha un proprietario dichiarato**: con `"native"` il Core traduce solo gli
  eventi e non ha un ramo «se non è nativa» (test `147` invariato).
- **Il tetto ai turni è del Core**, non del provider: `concurrentTurns` dice se una
  sessione regge due turni insieme, `maxConcurrentTurns` quanti turni regge il processo.
- **Lo stato del provider è del provider** (sessione, JSONL, `agentDir`); lo stato
  dell'interfaccia è del Core (`chat_turns`, SSE). L'adapter non scrive mai SSE.

## I processi di un turno (ticket 156)

«Il turno è finito» e «i processi del turno sono finiti» **non sono lo stesso evento**. Un
`bash` dell'agente è una radice: `pip install` compila, `ffmpeg` transcodifica, un server
avviato per sbaglio resta in ascolto. Nessuno di quei pid è nel registro dei turni.

```
shared/src/process.ts                      spawn in un gruppo proprio, TERM → 2 s → KILL
server/src/core/process/turnProcesses.ts   il registro dei processi di UN turno
sandbox/exec-server.ts                     chiude il gruppo del comando, nel container
supervisor/index.ts                        i `docker exec` in volo sono gruppi suoi
server/src/index.ts                        spegnimento: stop, turni, gruppi, DB
```

Le tre regole, e il perché:

1. **Chi esegue comandi per conto di un turno nasce leader del proprio gruppo**
   (`detached: true`, cioè `setsid`, su POSIX). Senza questo, `kill(-pid)` non raggiunge i
   nipoti — ed è il bug che nella loro implementazione ha lasciato vivo un server MCP dopo
   la fine della sessione del CLI.
2. **La chiusura è `SIGTERM`, una grazia di 2 s, poi `SIGKILL`.** La grazia è un budget
   **condiviso** fra tutti i processi del turno: se fosse per processo, dieci comandi = venti
   secondi di attesa e il turno non si chiude più.
3. **Chi non ha un pid nostro si chiude per cooperazione**: il comando che gira
   nell'officina è un processo del container, quindi il registro custodisce l'`abort` della
   richiesta HTTP; l'executor, dall'altra parte, chiude il gruppo del comando.

### La decisione: «chiudiamo tutto»

Un comando dichiarato *server* **non** sopravvive al turno: fine turno = fine di tutto
quello che il turno ha avviato. La distinzione comando/server richiederebbe che l'agente la
dichiari (`start_server`), che il supervisor tenesse un registro persistente dei comandi, e
che il container decidesse cosa è un server — metà ticket in più. La cosa **inaccettabile**
non era uccidere troppo, era che sopravvivere fosse casuale: la regola è quindi scritta nel
tool `bash` (l'agente la legge) e vale sempre, anche per un `npm run dev` avviato per far
vedere qualcosa all'utente.

### Lo spegnimento

`SIGTERM`/`SIGINT` → `server.stop()` (niente più richieste in ingresso) → i turni attivi si
chiudono `failed` + `PROCESS_RESTART` (il report li conta come `interrupted`, non come
errori del modello) → `disposeAll()` (sessioni chiuse, `SIGTERM` ai gruppi) → DB chiuso →
la grazia dei gruppi → uscita. Budget: **5 s**, con una scadenza dura che esce con codice 1
invece di restare appesa. Misura su Windows (dove non esiste un `SIGTERM` gentile): 2,3 s,
di cui 2 di grazia — su POSIX la stessa chiusura costa un `kill(2)`.

### Windows non è POSIX

Non c'è `setsid`, non c'è `kill(-pgid)`: la chiusura degrada a `taskkill /T` (albero, non
gruppo) e il `taskkill` gentile su un processo senza finestra fallisce, quindi si passa al
`/F`. I test che leggono `/proc/<pid>/pgid` **si dichiarano saltati** su Windows: un verde
per caso varrebbe meno di un rosso.

### Debito noto

- ~~Con `SANDBOX_MODE=agent` il comando gira nel container via `docker exec`: il supervisor
  chiude il **client** (gruppo suo), non il processo dentro il container.~~ Chiuso il 2026-12-17
  (ticket 215): il comando nasce in un gruppo proprio nel container (`setsid` + pidfile + evento
  NDJSON `pid`) e il supervisor lo chiude con il nuovo verbo firmato `/kill` (SIGTERM, 250 ms,
  SIGKILL). I client vecchi ignorano l'evento `pid` e continuano a funzionare.
- Alla ripresa dopo `PROCESS_RESTART` il turno nuovo **non** riceve ancora la nota «il server
  è stato riavviato, i processi che avevi avviato non ci sono più»: tocca al ticket 154.

## Debito noto

Il **livello tool** parla ancora il tipo del SDK (`ToolDefinition` nel contratto dei
plugin: `registry/types.ts`, `workspace/tools.ts`, `attachments/readTool.ts`,
`workspace/skills.ts`, `sandbox/exec.ts`). La guardia
`providers/__tests__/boundary.test.ts` tiene la lista **chiusa**: non cresce in silenzio, e
il giorno in cui il contratto dei plugin diventa neutro si accorcia.
