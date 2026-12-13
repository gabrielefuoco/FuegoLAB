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

## Debito noto

Il **livello tool** parla ancora il tipo del SDK (`ToolDefinition` nel contratto dei
plugin: `registry/types.ts`, `workspace/tools.ts`, `attachments/readTool.ts`,
`workspace/skills.ts`, `sandbox/exec.ts`). La guardia
`providers/__tests__/boundary.test.ts` tiene la lista **chiusa**: non cresce in silenzio, e
il giorno in cui il contratto dei plugin diventa neutro si accorcia.
