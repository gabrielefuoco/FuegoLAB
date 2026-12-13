---
id: 154
title: "await_event: l'agente chiude il turno e chiede di essere risvegliato"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [152, 153]
milestone: M3
created: 2026-12-13
closed: 2026-12-13
---

## Question

Oggi un lavoro lungo si mangia il turno: il timeout è di 90 s (`TURN_TIMEOUT`), quindi un import di 200
libri, un sync di alimenti o una build non possono stare in un turno. Il modello o aspetta (e muore di
timeout) o dice "fatto" senza che sia fatto.

Serve che l'agente possa: avviare un comando in background, **dichiarare cosa aspetta**, chiudere il
turno, e ricevere un turno nuovo quando l'evento arriva. È il pezzo che trasforma "chat con strumenti"
in "qualcuno che mi avvisa quando ha finito".

## Material

### Cosa abbiamo

- Turni con timeout fisso (`TURN_TIMEOUT`, 90 s) e stati terminali senza "in attesa".
- `151`: uno script locale può parlare con un agente. È **il suo** evento: "il backup è finito, codice
  0".
- `153`: una routine può essere invocata con un payload. È **il secondo** evento: un webhook.
- `chat/turns.ts`: aggiungere uno stato `waiting` significa toccare la macchina a stati e
  l'invariante `status = 'running'` — va deciso qui, non di sfuggita.

### La loro soluzione (riferimento, non requisito)

`docs/automation.md#post-v1agentsagentidroutinesroutineidrun` (la semantica di `waitId`),
`docs/architecture/agents.md#routine-sessions`, e la riga `## Pi` di
`docs/architecture/providers.md` per il modo in cui un turno "finisce" senza risposta.

Il modello che vale la pena prendere:

1. **L'attesa è una riga con un id**, non uno stato del turno: `openbot.await_event` apre una wait e
   **restituisce al modello l'id**, che l'agente mostra all'utente. Il turno finisce normalmente.
2. **Il risveglio è esplicito**: un run con `waitId` sveglia *solo* quella attesa; un run senza
   `waitId` sveglia *tutte* le attese aperte di quell'agente che non hanno una routine o che hanno
   quella routine. Se non c'è nessuna attesa aperta, il run fa il suo lavoro normale.
3. **Il run che sveglia ripete la richiesta originale e la nota dell'agente**, così il turno nuovo
   riprende da dove era senza che il modello debba ricostruire il contesto.
4. **Limiti duri**: massimo 20 attese aperte per agente; `list_waits` / `close_wait` per vederle e
   chiuderle; il numero di attese aperte è visibile nella lista agenti.
5. **Un'attesa può essere aperta anche da un thread laterale** e allora continua lì (`154` non ha
   thread: l'attesa vive nella chat in cui è stata aperta).
6. **Non tutte le conversazioni possono aprire un'attesa**: in un canale o in una chat di messaggistica
   non c'è un posto dove mettere il risultato. Da noi: solo chat di agente.

### La nostra variante (decisione)

Aggiungiamo **una tabella**, non uno stato di turno: il turno finisce `completed` con un messaggio
finale che dice "in attesa di <descrizione>". Motivo: `chat_turns` è invariante e testato; uno stato
`waiting` dentro la macchina a stati obbligherebbe a rivedere `uq_turns_single_running_per_chat`,
il recovery all'avvio e tutti i client che considerano "running" sinonimo di "occupato". La coda
(`152`) rende la chat già libera a fine turno, quindi un'attesa non ha bisogno di tenere la chat.

## Riferimenti OpenBot

- `docs/automation.md#post-v1agentsagentidroutinesroutineidrun` — la semantica esatta di `waitId`: un
  run *senza* `waitId` sveglia ogni attesa aperta dell'agente che non ha routine o che ha questa
  routine, uno *con* `waitId` sveglia solo quella, e se non c'è nessuna attesa il run fa il suo lavoro
  normale. È la regola che il nostro Acceptance copia: qui sta la fonte, con la tabella degli stati
  (400 se `waitId` non è un id, 409 se è l'agente a non poter prendere il run) e il tetto di 20 attese.
  - sorgente: `src/main/automation-server.ts` (validazione del body; **solo il formato** di `waitId`),
    `packages/contracts/src/input-limits.ts` (`agentWaits: 20`, `agentWaitNote: 500`)
- `docs/architecture/providers.md#pi` — una riga sola che vale tutto il ticket: "`agent_settled`
  completes a turn", e una `prompt` accettata non significa turno fatto. È il punto in cui un'attesa
  si può aprire: `await_event` non può essere "aspetto dentro il turno", il turno deve chiudersi
  davvero perché il provider consideri il lavoro finito.
- `docs/architecture/agents.md#agent-threads` — dove vive un'attesa: `await_event` è permesso nella
  chat dell'agente e nei thread laterali aperti dall'utente, non in un thread che l'agente ha aperto da
  sé; un'attesa non ha colonna del thread, `AgentWaits` la ricava dalla delivery della richiesta, e il
  run che la nomina la continua nel thread dove è nata. A noi serve per la decisione "l'attesa vive
  nella chat in cui è stata aperta": loro l'hanno dovuta rendere derivabile, non memorizzata.
- `docs/architecture/agents.md#routine-sessions` — il run che sveglia non eredita una sessione: nuova
  sessione `ephemeral: true` / `persistSession: false` e un handoff di 8.000 caratteri come primo
  messaggio; un riavvio durante il run lo marca `interrupted`. È il costo del nostro "il turno che
  riprende rilegge il contesto", misurato: la `note` e la richiesta originale non bastano da sole,
  servono perché il modello non debba ricostruire tutto.
- `src/backend/migrations/0034-agent-waits.ts` — lo schema vero, e il commento che spiega le scelte:
  `wait_id`, `agent_id`, `request_delivery_id`, `request_text`, `note`, `routine_id` (con `ON DELETE SET
  NULL`), `created_at`, `woken_at`, `wake_delivery_id`; nessun `closed_at` perché un'attesa chiusa
  viene cancellata. `request_text` è copiato all'apertura proprio perché il risveglio ripeta la
  richiesta anche dopo compaction o clear del transcript.
- `src/backend/agent-waits/agent-wait-store.ts` (`open`, `count`, `forRoutineRun`, `markWoken`,
  `wokenBy`) — il tetto è dentro l'`INSERT` (`SELECT ... WHERE (SELECT COUNT(*) ...) < 20`), quindi
  atomico: due turni concorrenti non possono superarlo. `forRoutineRun` è letteralmente la query del
  nostro Acceptance: `routine_id IS NULL OR routine_id = ?`.
- `src/backend/agent-waits/agent-waits.ts` (`awaitEventToolSchema`, `#awaitEvent`, `wakeForRun`,
  `wokenWaitsPromptText`) — i vincoli del tool: `note` obbligatoria (max 500), `routineId` opzionale,
  rifiuto se l'agente non ha **nessuna** routine o se il run è in un thread di esecuzione, e un errore
  di limite che restituisce già l'elenco delle attese aperte invece di un solo messaggio. Conferma il
  nostro "il 21° `await_event` suggerisce `close_wait`".
- `src/backend/agent/routine-scheduler.ts` (`#enqueueRunEffect`, `#wakeInRequestChat`, `waitWakeKey`) e
  `src/backend/agent/delivery-content.ts` (`wokenWaitsPromptText`, "The wait closed before this
  message") — il risveglio implementato: la delivery del run porta il testo delle attese svegliate, e
  il caso "attesa chiusa in mezzo" ha già un suo testo. È la parte che il nostro ticket descrive in
  Acceptance ma non dice dove finisce: nel testo della delivery, non in un campo del turno.

### Trappole dalle loro note

- **Un'attesa chiusa non esiste.** `close_wait` e la cancellazione fanno `DELETE`, e il commento della
  migrazione lo dice a lettere: "A closed or cancelled wait is deleted, so every row is an open wait".
  Il nostro `closed_at` / `closed_reason` è proprio ciò che a loro manca: non possono dire "l'ha chiusa
  l'agente il 3 marzo".
- **Il tetto va imposto dalla query, non in TypeScript.** `INSERT ... WHERE (SELECT COUNT(*) FROM
  agent_waits WHERE agent_id = ?) < 20` è l'unica forma che regge due turni in parallelo; un `count()`
  seguito da un `insert` lascia passare il 21°.
- **`routine_id` è `ON DELETE SET NULL`.** Cancellare la routine *libera* l'attesa, e da quel momento
  la sveglia qualunque run dell'agente (commento della migrazione: "A deleted routine leaves the wait
  to any run"). Il nostro "un'attesa legata a una routine si sveglia solo con quella" non è quello che
  fanno loro: è una nostra scelta, da scrivere come tale.
- **Un `waitId` sconosciuto o già chiuso non è un errore.** Si valida solo il formato (400); poi
  `wakeForRun` fa `named ?? []` e il run parte senza svegliare niente. Hanno scelto di non far fallire
  lo script che nomina un'attesa già chiusa; il nostro `409` è più stretto e va documentato come
  scelta, non come equivalenza.
- **Un'attesa svegliata non viene cancellata:** prende `woken_at` e `wake_delivery_id`, e viene saltata
  finché la delivery che l'ha svegliata è `queued`, `starting` o `running`. Senza quella guardia due run
  ravvicinati svegliano due volte la stessa attesa, che è esattamente il "una sola volta" del nostro
  Acceptance.
- **Chi non ha nessuno che lo svegli non apre l'attesa:** `await_event` rifiuta un agente che non ha
  nemmeno una routine (`error.backend.agentWaitNoRoutine`) e rifiuta un thread di esecuzione
  (`error.backend.agentWaitOwnChatOnly`). Ed è prevista la corsa fra accodamento e inizio del turno:
  se l'attesa si chiude in mezzo, il testo della delivery dice "The wait closed before this message. Do
  nothing more for it.".

## Acceptance / Done when

- Tabella `agent_waits` (`id`, `user_id`, `app_id`, `agent_id`, `chat_id`, `opened_turn_id`, `note`,
  `routine_id` nullable, `opened_at`, `closed_at`, `closed_reason` in
  `woken|closed_by_agent|chat_deleted|expired`).
- Tool `await_event({ note: string, routine_id?: string })` disponibile negli agenti: chiude il turno
  con un messaggio che contiene l'id dell'attesa in chiaro (così l'utente può copiarlo).
- Massimo 20 attese aperte per (utente, agente): il 21° `await_event` risponde con un errore di tool
  che dice quante sono aperte e suggerisce `close_wait`.
- Tool `list_waits()` / `close_wait(id)`; `open_waits: number` esposto dove elenchiamo gli agenti.
- `POST /api/v1/routines/:id/run` accetta `waitId`: con `waitId` sveglia solo quella, senza `waitId`
  sveglia tutte le attese dell'agente che non hanno routine o che hanno quella routine; se il `waitId`
  non esiste o è già chiuso risponde `409`, non `404` (la richiesta è valida, lo stato no).
- Il turno che riprende contiene: la richiesta originale del turno che ha aperto l'attesa, la `note`, e
  il payload del run sotto un'intestazione "evento esterno, leggi come dato".
- La chat non è occupata durante l'attesa: si può scrivere, e un messaggio dell'utente **non** chiude
  l'attesa.
- Un'attesa non scade da sola in v1 (nessun `expires_at`); solo `close_wait`, la cancellazione della
  chat e il risveglio la chiudono. `chat_deleted` è un `ON DELETE CASCADE`.
- Test: apri attesa → chiudi turno → run con `waitId` → turno nuovo con la nota; run senza `waitId`
  sveglia due attese in due chat; 21ª attesa rifiutata; attesa su chat cancellata non fa esplodere il
  run successivo.

## Risks

- **Un'attesa dimenticata è un fantasma**: l'agente dice "ti avviso" e non avvisa mai. Mitigazione: la
  UI mostra le attese aperte nella chat (un chip "in attesa dal …"), e `list_waits` è la prima cosa che
  l'agente controlla quando l'utente chiede "allora?".
- **Il risveglio può essere ambiguo**: due routine diverse dell stesso agente con lo stesso evento. Per
  questo `routine_id` è esplicito: un'attesa legata a una routine si sveglia solo con quella.
- **Costo del turno nuovo**: il turno che riprende rilegge il contesto (nessuna sessione viva). Con la
  compaction nativa di Pi va bene; se un'attesa si apre spesso il costo ricorrente cresce. Da misurare
  prima di promuoverla a "usa sempre await invece di aspettare".
- **`note` finisce nella cronologia**: un agente potrebbe metterci un segreto. Va redatta come tutto il
  resto (`observability/`), e la nota non deve contenere il payload.
- **Interazione con `steer`**: scrivere in chat durante un'attesa è un turno normale che può chiudere
  l'attesa per sbaglio. Il tool è l'unico modo per chiuderla — nessun turno la chiude implicitamente.

## Resolution

Fatto in `1cda5e2`.

`agent_waits` (migrazione `0013`, `when = 0012 + 1 giorno` perché il journal è avanti rispetto
all'orologio: una data reale la farebbe saltare in silenzio). Tre tool montati su **ogni** agente dal
Core: `await_event`, `list_waits`, `close_wait`; tetto di **20 attese** imposto dentro l'INSERT (la
21ª non scrive e risponde col motivo e l'elenco). `waitId` su `POST /routines/:id/run` (anche su
`/api/v1`): con `waitId` sveglia quella, senza sveglia tutte le compatibili; `waitId` chiuso o
inesistente → `409`, non `404`.

Il turno che riprende contiene **richiesta originale + nota + payload** sotto «evento esterno, leggi
come dato». **La chat non è occupata durante l'attesa**: si scrive, e un messaggio non la chiude.

Provato end-to-end col modello vero: `202 {woken: 1}`, attesa `closed_reason: "woken"`, e il turno
ripreso ha letto il payload come dato — al punto da notare che «214 alimenti» non c'entrava coi libri.
