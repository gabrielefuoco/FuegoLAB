# 11 · Slave in background: il protocollo del Core

Un agente **master** può delegare un lavoro a uno **slave** che gira in background, con lo
stesso protocollo di `slaves` (Herdr) portato dentro FuegoLAB. Il master lancia lo slave,
il suo turno può chiudersi, e quando lo slave finisce (o fa una domanda) il Core lo
**risveglia** accodando un messaggio nella chat — mai polling.

Gli slave sono un **servizio del Core**, generico e riusabile
(`server/src/core/slaves/**`): qui non c'è nulla di un plugin né di un dominio. Un plugin
dichiara solo *chi* può delegare (`policy.slaveTools: true`), come per ogni altro tool
(vedi `08-plugins.md`).

Riferimento codice: `server/src/core/slaves/{protocol,service,tools,agy,report,usage}.ts`.

## I due agenti slave

| `agent` | Cos'è | Protocollo del «done» | Contabilità |
| --- | --- | --- | --- |
| `"pi"` (default) | sessione Pi **isolata in memoria**, in background | `slave_done(outcome, body)` | una riga `[model]` con `kind: "subagent"` |
| `"agy"` | processo one-shot del CLI Antigravity (`agy`), nel workspace del master | il processo termina **con il report scritto** | nessuna riga `[model]` |

Lo slave **pi** eredita il master: stesso workspace, stessi tool del plugin, stesso
toolbox (workspace/sandbox/skills) e stessa policy di scrittura, con due differenze:

- **niente ricorsione**: i tool slave del master non esistono nella sua sessione, e
  `policy.slaveTools` è forzato a `false`; al loro posto ha i quattro tool worker;
- l'area `slaves/` è aggiunta alle aree scrivibili (serve per il report), e
  `thinkingLevel` = `effort` (default `low`).

Lo slave **agy** non ha nessun tool del Core né una sessione Pi: è solo processo + brief +
report. Non può fare domande interattive al master: un dubbio va scritto nel report.

### `effort`

- **pi**: `off | low | medium | high` (default `low`) → `thinkingLevel` della sessione.
- **agy**: `none | low | medium | high | xhigh | max` (default `low`) → `--effort` del CLI.

Un valore non ammesso per quell'agente è rifiutato con un errore che elenca i valori
validi.

## Tool

### Tool del **master** (Core, solo con `policy.slaveTools: true`)

| Tool | Cosa fa |
| --- | --- |
| `slave_spawn(name, brief, agent?, effort?)` | scrive il brief e avvia lo slave in background; `agent`: `pi` (default) o `agy`. Il nome è unico fra gli slave non rilasciati (lettere, numeri, `.`, `_`, `-`, max 40 caratteri) |
| `slave_check()` | **drena** la mailbox degli slave di questa chat e restituisce i messaggi non letti (`[progress]`, `[note]`, `[ask]`, `[done]`) |
| `slave_wait(name?, all?, timeout_ms?)` | blocca **una volta sola** fino al prossimo evento (o al timeout, default 30 s, max 300 s) e ritorna. Non drena: il messaggio resta in mailbox per `slave_check` |
| `slave_show(name)` | stato, agente, effort, sintesi, eventuale domanda in sospeso, nome del brief/report e **report completo** |
| `slave_answer(name, text)` | risponde alla domanda in sospeso di uno slave (`waiting_answer`): lo slave riprende in background |
| `slave_release(name)` | libera lo slot: se lo slave è ancora al lavoro interrompe la sessione (o chiude il processo agy). Il report resta nel workspace; lo slave resta consultabile in `slave_show` con stato `released` |

I tool del master sono nella tool policy (`CORE_SLAVE_TOOLS`): un agente senza
`policy.slaveTools: true` non li ha proprio, e `GET /api/apps/:appId/agents/:agentId/capabilities`
lo conferma.

### Tool del **worker** (solo nella sessione dello slave pi)

| Tool | Cosa fa |
| --- | --- |
| `slave_progress(message)` | aggiornamento silenzioso: finisce in mailbox, **non** sveglia il master |
| `slave_note(text)` | messaggio per il master: finisce in mailbox, **non** sveglia il master |
| `slave_ask(question, options?)` | accoda una domanda, mette lo slave in `waiting_answer` e **risveglia** il master. Lo slave si ferma e riprende quando il master risponde con `slave_answer` |
| `slave_done(outcome, body)` | chiude lo slave una volta sola (`succeeded` o `failed`), scrive il report di fallback se manca, accoda il `done` e **risveglia** il master |

## File nel workspace

I file stanno nel workspace del master, sotto `slaves/`:

| File | Contenuto |
| --- | --- |
| `slaves/<runId>.brief.md` | il brief scritto dal Core: testo del master + promemoria del protocollo worker (per agy: one-shot, niente domande, riga finale `REPORT`) |
| `slaves/<runId>.md` | il **report**, canale del risultato. Il formato (per esempio un blocco YAML finale) è convenzione del brief: il Core non lo interpreta |

Il report è **sempre** scritto dal Core se lo slave non lo produce:

- per **pi**, dal `body` di `slave_done`, oppure dal testo finale dell'assistente se lo
  slave chiude il turno senza chiamare `slave_done` (in quel caso il run chiude `failed`);
- per **agy**, dall'output catturato (stdout+stderr, coda) se il processo termina senza
  report o va in timeout.

L'esito di agy si legge dal report: l'ultima riga
`REPORT: succeeded|failed - <sintesi in una riga>` decide; se manca, un report scritto vale
`succeeded` e la sintesi è la prima riga utile.

### Limiti

| Limite | Valore default | Comportamento |
| --- | --- | --- |
| slave in parallelo per master | **4**, condivisi fra pi e agy | il quinto `slave_spawn` è rifiutato con «Limite raggiunto» e l'elenco degli slave attivi (da aspettare con `slave_wait` o liberare con `slave_release`) |
| cap del report | **50 KB** | il file viene **troncato con una nota** `[report troncato: N byte, limite M byte]` dentro il cap; anche `slave_show` lo legge col cap. Mai un errore, mai un taglio silenzioso |
| nome dello slave | max 40 caratteri, `[A-Za-z0-9][A-Za-z0-9._-]*` | errore chiaro; niente path traversal |
| sintesi nel messaggio di risveglio | 400 caratteri, una riga | troncata con `…` |
| mailbox | 200 messaggi in memoria | i più vecchi vengono scartati |
| `slave_wait` | default 30 s, max 300 s | una sola attesa; al timeout ritorna lo stato di chi è ancora al lavoro |
| timeout dello slave agy | **10 minuti** | il gruppo di processi viene chiuso, il run chiude `failed` e il master è risvegliato |
| output catturato di agy | 64 KB | oltre, non si accumula altro (l'excerpt di fallback usa la coda, max 2.000 caratteri) |
| ricorsione | vietata | lo slave non ha i tool master (`slave_spawn` compreso) |

I valori sono opzioni di `SlaveService` (`maxSlaves`, `maxReportBytes`, `agyTimeoutMs`,
`maxAgyOutputBytes`) usate dai test; il Core in produzione usa i default.

## Risveglio e durabilità

1. Allo `slave_spawn` il Core apre una riga in `agent_waits` (nota: «slave \<nome\> al lavoro
   in background»), se la chat esiste.
2. `slave_done` (o `slave_ask`, per pi) mette il messaggio nella mailbox e chiama
   `wakeWaitWithMessage` (`server/src/core/waits/wake.ts`): chiude l'attesa con
   `closed_reason = "woken"`, accoda il messaggio in `chat_queue` con un `clientMessageId`
   idempotente (`slave:<runId>:<done|ask>:<messageId>`) e fa partire il drain della coda.
3. Se la chat è **occupata** (il turno del master è ancora in corso), il messaggio resta
   `queued` in `chat_queue`: nessun turno nuovo parte, nessun polling. Al drain successivo
   (fine del turno o riavvio del processo) diventa un turno del master con il messaggio di
   risveglio.
4. Il messaggio di risveglio è breve e durevole: per il `done` contiene nome, runId, esito,
   sintesi e il percorso `slaves/<runId>.md` da leggere con `slave_show`; per l'`ask`
   contiene domanda e opzioni, e chiede di rispondere con `slave_answer`.

`slave_progress` e `slave_note` **non** svegliano il master: restano in mailbox finché il
master non chiama `slave_check` (o `slave_wait`). Lo stato dei run e la mailbox vivono in
memoria del processo; il **report su disco** e il **messaggio in `chat_queue`** sono la parte
durevole (se il processo muore, il drain all'avvio riparte dall'eventuale messaggio in coda).

Per lo slave pi il service registra anche la contabilità del modello:
`recordModelUsage({ kind: "subagent", runId, name, outcome, tokens, … })`, una riga
`[model]` JSON distinta dai turni di chat. Per agy non c'è nessuna riga: non consuma i token
del provider FuegoLAB.

## Prerequisiti di `agy` sul server

Lo slave `agent: "agy"` lancia il CLI **Antigravity** come processo one-shot nel workspace
del master, con gli stessi argomenti di `slaves`:

```
agy --dangerously-skip-permissions --effort <e> -p "<bootstrap>"
```

dove il bootstrap punta al brief (`slaves/<runId>.brief.md`) e al report
(`slaves/<runId>.md`) e chiude il contratto (`REPORT: succeeded|failed - …`, poi esci).

Perché funzioni sul server dove gira FuegoLAB:

1. **CLI installato e raggiungibile**: `agy` nel `PATH` dell'utente/container che esegue il
   server, oppure percorso esplicito in `AGY_BIN` (letto al momento dello spawn: se il
   valore contiene un separatore deve esistere come file; un nome nudo si cerca nel `PATH`,
   con `PATHEXT` su Windows).
2. **Login con l'abbonamento Antigravity**: il processo usa le credenziali dell'utente
   Antigravity (login fatto nell'ambiente del server / home montata nel container). Lo
   slave agy consuma **l'abbonamento Antigravity**, non i token del provider FuegoLAB.
3. **Niente rete in test**: i test usano un finto `agy` (script `bun` con gli stessi
   argomenti), quindi la suite resta offline.

Se `agy` manca o non parte, lo `slave_spawn` **fallisce con un errore chiaro** («CLI `agy`
non trovato…» o «Impossibile avviare `agy`…»), non registra nessuno slave, non lascia brief
orfani e non accoda nessun messaggio: nel frattempo il master può usare `agent: "pi"`.
Un processo che termina senza report o che va in timeout chiude invece il run `failed` e
risveglia il master come gli altri.

## Tool policy: chi può delegare

`policy.slaveTools` è un permesso del singolo agente, nella stessa posizione degli altri
confini (`AgentToolPolicySpec` in `server/src/core/pi/toolPolicy.ts`):

```ts
{
  id: "master",
  // …
  toolbox: { workspace: true, sandbox: false, skills: "readonly" },
  policy: { slaveTools: true },   // monta i sei tool slave del master su questo agente
}
```

- Senza `slaveTools: true` i tool master **non esistono** nella sessione né nella policy:
  `resolveAgentToolPolicy` restituisce `slaveTools: false` e nessun `slave_*` in
  `coreToolNames`/`allowedToolNames`.
- Con `withSlaveTools` (`server/src/core/slaves/tools.ts`) il Core monta i sei tool sugli
  agenti che li dichiarano, aggiunge le etichette ai `toolLabels` e — se l'agente ha
  un'allowlist `toolNames` — vi aggiunge i nomi dei tool slave (altrimenti l'adapter non li
  attiverebbe).
- Lo slave derivato ha sempre `slaveTools: false` e i soli tool worker: la ricorsione non
  è una convenzione, è assente dalla superficie dei tool.
- `GET /api/apps/:appId/agents/:agentId/capabilities` espone `slaveTools` e i tool effettivi,
  così la diagnostica racconta la stessa cosa della sessione.

## Prova end-to-end (ticket 218)

Lo scenario completo 1–6 del ticket sta in
`server/src/core/slaves/__tests__/e2e.test.ts`:

```bash
bun test server/src/core/slaves/__tests__/e2e.test.ts
```

È un test offline (nessuna rete, nessuna chiave LLM): `FakeAgentSession` fa da modello per
master e slave pi, un piccolo script `bun` fa da finto `agy` con gli stessi argomenti del
CLI, il DB è un SQLite temporaneo. Percorre:

1. il master (agente finto) chiama `slave_spawn(name, brief, agent:"pi")` e il suo turno
   (headless) si chiude;
2. lo slave pi legge il brief (`slaves/<runId>.brief.md` + prompt), scrive il report
   `slaves/<runId>.md`, manda `slave_progress`, poi `slave_done(outcome, body)`;
3. il Core risveglia il master via `chat_queue`/`agent_waits`: un nuovo turno del master
   chiama `slave_check` (riga `[done]` in mailbox, mailbox poi vuota) e `slave_show`
   (report completo e stato `succeeded`), con la riga `[model] kind:"subagent"`;
4. stesso giro con `agent: "agy"` e il finto `agy` (argomenti
   `--dangerously-skip-permissions --effort low -p …`, report letto, nessuna riga `[model]`);
5. limiti: il quinto slave è rifiutato con «Limite raggiunto», un report oltre il cap è
   troncato con nota (file e `slave_show`), uno slave non ha i tool master (niente
   ricorsione);
6. `slave_ask` accoda domanda e opzioni, il master è risvegliato, risponde con
   `slave_answer`, lo slave riprende sulla stessa sessione e chiude con `slave_done`.

I pezzi sono coperti anche dai test unitari `slaves.test.ts` (216) e `agy.test.ts` (217);
l'e2e aggiunge il giro vero del master (turno headless che si chiude e viene risvegliato
dalla coda). La suite intera si lancia con `bun test`.
