---
id: 152
title: "Coda persistente per chat: il secondo messaggio aspetta invece di ricevere un 409"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M3
created: 2026-12-13
closed: 2026-12-13
---

## Question

Oggi un messaggio su una chat occupata riceve `409 PROVIDER_BUSY`, e il turno nasce `failed` con quel
codice. È una scelta difendibile finché davanti c'è una persona che riprova: diventa un vicolo cieco
appena il lavoro arriva da un altro turno, da una routine (`153`) o da uno script (`151`), perché
nessuno di quelli può "riprovare più tardi" senza perdere l'ordine o duplicare l'effetto.

Serve una **coda durevole per chat**: i messaggi in arrivo quando la chat lavora si accodano, il
drain parte a fine turno, e ogni elemento ha uno stato pubblico, una posizione, un motivo di attesa e
un `deliveryId` con cui leggerne l'esito. Con pause, ripresa, cancellazione e idempotenza, e senza
perdere nulla se il processo muore fra l'insert e il drain.

## Material

### Cosa abbiamo (e cosa teniamo)

- `server/src/core/chat/turns.ts`: `chat_turns` è la fonte di verità dello stato di un turno; il mutex
  è **nel DB** (`uq_turns_single_running_per_chat`, indice unico parziale su `chat_id WHERE status =
  'running'`), e turno + primo messaggio nascono nella stessa transazione `IMMEDIATE`. Questo
  invariante **non va indebolito**: la coda mette in fila i *desideri di turno*, non i turni.
- Macchina a stati esistente: `running → {completed, aborted, failed}` con `error_code` in
  `USER_ABORT | TURN_TIMEOUT | PROVIDER_ERROR | PROCESS_RESTART | PROVIDER_BUSY | CHAT_BUSY`.
- `server/src/core/chat/steer.ts`: `steer` entra **nel** turno vivo. È un concetto diverso dalla coda
  e deve restare diverso.
- Ticket `150`: una sessione Pi per turno, niente pool. La coda quindi non riusa sessioni, riusa il
  turno.

### La loro soluzione (riferimento, non requisito)

`docs/architecture/structure.md#state-ownership` (la coda è nella fonte di verità), e
`docs/architecture/channels-and-messaging.md#mobile-chat-queue`, `docs/architecture/agents.md#agent-threads`.

Il modello che vale la pena prendere:

1. **Stati pubblici del delivery**: `queued | starting | running | completed | failed | interrupted |
   cancelled`. `interrupted` esiste perché un restart interrompe senza far fallire.
2. **`hold` con motivo, non errore**: un elemento che non può partire resta `queued` con
   `hold.reason` in `task-limit | agent-restarting | usage-limit | server-busy | agent-busy | one-turn`.
   **Il primo elemento in hold blocca il dispatch automatico** di quelli dietro: è il modo per non
   scavalcarsi.
3. **Idempotenza con cache 24h** su `clientMessageId`, che sopravvive al restart (la coda e la cache
   sono la stessa tabella).
4. **`clientMessageId` ≠ posizione**: il retry di un messaggio già accodato restituisce la prima
   ricevuta; una chiave nuova è lavoro nuovo.
5. **Messaggi che aspettano insieme possono partire in un turno solo**, e allora ogni delivery di
   quel turno riceve la risposta di quel turno. È il comportamento che evita "un turno per ogni
   ritocco dell'utente".
6. **Recovery all'avvio**: gli elementi `queued`/`starting` vengono ri-registrati e il drain riparte.
7. **Edit-hold**: mentre qualcuno modifica un elemento trattenuto, il dispatch resta fermo; la modifica
   non è nel transcript e sopravvive al restart finché non viene inviata o scartata. `queue-edit-v1`
   è la loro ability di protocollo, cioè un client vecchio non la vede.

### Cosa NON prendiamo

- La coda **non** è per-thread ma per-chat: i thread non esistono (vedi `map-3` *Not yet specified*).
- La coda **non** gestisce allegati in questa iterazione: un elemento in coda è testo; un messaggio con
  allegati su chat occupata riceve ancora `409` e il client lo scrive. Motivo: gli allegati hanno già
  una transazione propria (`attachments.turn_id`, FK di `deliver_file`) e mescolarla con la coda
  raddoppia il rischio in un colpo solo.
- Niente `steer` nella coda: `steer` resta l'ingresso nel turno vivo, e il chiamante sceglie.

## Riferimenti OpenBot

- `docs/architecture/structure.md#state-ownership` — la coda è **dentro la fonte di verità**
  (`openbot.db`), non in memoria del processo: `MailboxStore` possiede i commit della mailbox e
  `AttachmentFiles` i file, e un allegato generato diventa visibile solo dopo che conversazione e
  commit della mailbox sono riusciti. È la regola che `chat_queue` deve rispettare: lo stato che il
  client vede è quello dopo il commit, mai quello scritto prima.
  - sorgente: `src/backend/database/mailbox-projection.ts` (`projection_mailbox_messages`,
    `projection_deliveries`, `projection_queue_state`); `src/backend/mailbox-store.ts`
    (`MailboxStore.markStarting`: `queued → starting` con la lista degli stati di partenza ammessi;
    `markRunning`: `starting | running → running` con il `turnId`)
- `docs/architecture/channels-and-messaging.md#mobile-chat-queue` — il client legge la coda dell'host
  e applica snapshot `queue-changed`, **senza un secondo loop di consegna**: i delivery `queued` e
  `cancelled` restano fuori dal transcript. Due vincoli nostri vengono da qui: lo snapshot SSE è una
  fotografia con posizioni e stati, e un elemento non ancora partito non deve comparire come
  messaggio.
  - sorgente: `packages/contracts/src/ipc-agent-events.ts` (`queue-changed`, `queue-invalidated`);
    `src/backend/agent/mailbox-sync.ts` (`emitQueue`, che emette la `QueueSnapshot` letta dalla
    mailbox)
- `docs/architecture/agents.md#agent-threads` — `DrainScheduler` è l'autorità del lavoro e ogni
  corsia ha i suoi `hold` (`task-limit`, `agent-busy`, `server-busy`, `usage-limit`, `one-turn`,
  `agent-restarting`): un elemento che non può partire **resta `queued` con un motivo**, non diventa
  un turno fallito. La doc dice anche che i limiti dell'host si cambiano a runtime, che un salvataggio
  ri-drena le code, e che al boot le corsie vengono ri-registrate e quelle in coda ripartono: è
  esattamente il caso `queue_held` e il recovery all'avvio dei nostri criteri di accettazione.
  - sorgente: `src/backend/agent/drain-scheduler.ts` (`DrainScheduler`, `#drainLane`,
    `OTHER_WORK_HOLDS`); `src/backend/agent/boot-recovery.ts` (`BootRecovery.recoverPersistedTurns`,
    `MailboxStore.requeueAfterRestart`); `packages/contracts/src/ipc-queue.ts`
    (`QUEUE_DELIVERY_STATUSES`, incluso `interrupted`; `QueueSnapshot`; `QueueDelivery.position`)
- `docs/architecture/agents.md#agent-communication-policy` — `steer` e coda sono due ingressi
  distinti: il default è `steer`, e un messaggio **non** entra nel turno che sta eseguendo la
  richiesta di un altro agente, ma resta in coda con `steer-failed` e parte come turno proprio. È la
  conferma della nostra scelta "niente `steer` nella coda" e spiega perché l'ordine non si scavalca.
  - sorgente: `src/backend/agent/queue-controls.ts` (`QueueControls.steer`,
    `SteerUnsupportedError`); `packages/contracts/src/ipc-queue.ts` (`BUSY_MESSAGE_MODES`,
    `DEFAULT_BUSY_MESSAGE_MODE`, `QUEUE_STEER_FALLBACKS`)
- `docs/automation.md#routes` — la promessa di idempotenza che dobbiamo eguagliare, scritta per
  esteso: «the normal queue returns the first receipt for that agent and key for 24 hours, including
  after a restart», e una chiave nuova è lavoro nuovo. Da lì viene il nostro `(chat_id,
  client_message_id)` unico e la scadenza, con la differenza che loro la chiave la mettono in una
  tabella (`projection_mailbox_idempotency`), non in una cache del processo.
  - sorgente: `src/backend/agent-service.ts` (`sendMessage`, `USER_SEND_RETRY_WINDOW_MS`,
    `forgetIdempotencyKeys`); `src/backend/migrations/0072-mailbox-idempotency.ts`
- `docs/architecture/change-rules.md#change-rules` — la regola 9 è la condizione da rispettare per il
  `409` retrocompatibile: nessun percorso di compatibilità temporaneo senza una condizione di
  rimozione e un test su quella condizione. Il vecchio comportamento dietro un flag esiste, ma è un
  debito con una data, non una modalità.
  - sorgente: non individuato nel sorgente: è una regola di processo, e il documento stesso è
    l'implementazione (la verifica sta nei `docs/development-checks.md`).

### Trappole dalle loro note

- **Claimato non vuol dire consumato** (#15062): uno `steer` che il turno non ha letto viene rimesso
  in coda (`MailboxStore.restoreUnsteered`, chiamato da `TurnLifecycle` alla fine del turno) invece di
  essere marcato fallito. Il nostro "elemento `starting` senza turno" è la stessa forma: deve tornare
  `queued`, mai `failed`.
- **Un turno non si allarga a un altro mittente** (#20454): un messaggio utente non entra in un turno
  che sta eseguendo una richiesta di un altro agente, perché l'agente può rispondere solo a quello.
  Per noi: una `pending_action` aperta, o un turno che sta rispondendo a un altro, è un motivo di
  `hold`, non un `steer` implicito.
- **Approval o domanda aperta = coda ferma**: mentre una carta è aperta il messaggio aspetta, perché
  un nuovo prompt la chiuderebbe. La nostra coda deve tenere `queued` con un `hold_reason`, non aprire
  un turno che uccide la domanda in attesa.
- **Il rifiuto non è mai silenzioso** (#26353): ai limiti di coda il messaggio non si perde — si
  fonde con la richiesta più recente della stessa persona ancora in attesa e il rifiuto vero arriva
  solo quando non c'è niente con cui fondersi, con una nota nel thread. Il nostro tetto per chat deve
  rispondere `429` con il numero, non troncare.
- **Il primo elemento in hold blocca il dispatch di quelli dietro** (mobile chat queue): è la ragione
  per cui la coda si legge dalla testa (`MailboxStore.nextQueued`) e non "dal primo elemento
  partibile". Senza quella regola due elementi si scavalcano e l'ordine promesso al client è falso.
- **La pausa di chat non esiste nel loro codice**: `pausedAgentIds` in `projection_queue_state` è solo
  un campo legacy che la migrazione porta avanti, nessun metodo lo valorizza. Il nostro
  `POST /queue/pause` non ha quindi un modello da copiare: va progettato qui (drain che non parte +
  `hold_reason = "paused"`), e non c'è un comportamento loro da ereditare.

## Acceptance / Done when

- Nuova tabella `chat_queue` (migrazione `0011`): `id`, `chat_id`, `user_id`, `text`,
  `client_message_id`, `status`, `hold_reason`, `position`, `turn_id` (nullable), `error_code`,
  `created_at`, `updated_at`, `expires_at`. Vincolo unico `(chat_id, client_message_id)`.
- `POST /messages` non risponde più `409 CHAT_BUSY`: risponde `202 { messageId, delivery }` con
  `delivery.status = queued` e `position`, e la chat resta libera o occupata a seconda del caso.
- **Un solo punto di claim**: il passaggio `queued → starting` è un `UPDATE … WHERE status = 'queued'
  RETURNING …` (o la stessa transazione `IMMEDIATE` che apre il turno). Il test di concorrenza lancia
  10 drain simultanei e pretende 1 turno.
- A fine turno il drain parte senza polling (chiamata esplicita in `finally`, come il `release` di
  oggi) e all'avvio del server riprende gli elementi `queued`/`starting`.
- `POST /chats/:id/queue/pause` e `/resume`: in pausa il drain non parte e gli elementi restano
  `queued` con `hold_reason = "paused"`; `DELETE /chats/:id/queue/:itemId` cancella un elemento non
  ancora partito e **non** crea un turno.
- Eventi SSE nuovi: `queue_changed` (snapshot con posizioni e stati) e `delivery_updated`. Il client
  esistente che non li conosce continua a funzionare (ignora i tipi nuovi: verificare che il parser
  `shared/src/sse.ts` sia esaustivo e che aggiungere un tipo non rompa `typecheck`).
- UI minima in PWA: il numero di elementi in coda e un pulsante "ferma la coda". Niente editor di
  coda, niente riordino (arriva dopo, se serve).
- `PROVIDER_BUSY` resta solo per il tetto di turni simultanei **globali** (`MAX_CONCURRENT_TURNS`):
  quando è quello il limite, l'elemento resta `queued` con `hold_reason = "server-busy"` e nessun
  turno nasce `failed`.
- I test di `chat/__tests__/durableTurns.test.ts` restano verdi senza modifiche alle loro asserzioni
  sul mutex.

## Risks

- **Due verità sulla coda.** `chat_turns` dice "chi lavora", `chat_queue` dice "chi aspetta". Il rischio
  è un elemento `starting` senza turno (crash in mezzo) o un turno senza elemento. Mitigazione: il
  passaggio `queued → starting` e la creazione del turno nella stessa transazione, e un test che uccide
  il processo fra insert e drain.
- **SSE e ordine**: `queue_changed` dopo `turn_end` può arrivare prima che il client abbia finito di
  applicare `turn_end`. Il writer ha già un buffer (`sseWriter.ts`); il test deve verificare che la
  snapshot contenga lo stato *dopo* il drain, non quello letto prima del commit.
- **La coda che non drena mai**: se un `hold` non viene mai rilasciato (limite di turni cambiato a
  runtime), la chat si blocca silenziosamente. Serve una métrica (`queue_depth`, `queue_held`) e un
  log a ogni drain che non ha potuto partire.
- **Il 409 era anche una protezione**: con la coda, un client impazzito può accumulare N messaggi.
  Serve un tetto per chat (es. 50) che risponda `429`, non una crescita illimitata.
- **Retrocompatibilità della CLI**: `fuego` e la PWA devono continuare a mostrare l'errore "chat
  occupata" finché non vengono aggiornati. Il campo `delivery` nella risposta è additivo; il vecchio
  comportamento resta dietro un flag finché la PWA non è aggiornata (con condizione di rimozione e
  test, come prescrive la regola 9 del loro `change-rules.md`).

## Resolution

Fatto in `3b784eb`.

`chat_queue` (migrazione `0011`) con **un solo punto di claim**: `UPDATE … WHERE status='queued'
RETURNING` in transazione `IMMEDIATE`. Il test lancia **10 drain simultanei e pretende 1 turno**.
Drain a fine turno nel `finally` che già chiudeva il turno, e ripresa all'avvio degli elementi
`queued`/`starting`.

`POST /messages` → `202 {status:"queued", position, holdReason}`; `pause`/`resume`/`DELETE` di un
elemento non partito (che non crea un turno). SSE `queue_changed` e `delivery_updated`, additivi.

**`PROVIDER_BUSY` resta solo per il tetto globale**: in quel caso l'elemento aspetta con
`holdReason: "server-busy"` e nessun turno nasce `failed`. Una chat occupata è un caso normale, il
server saturo no.

Verificato da me: due POST su una chat senza slot → `queued` pos 1 e 2; a fine turno la coda si
svuota da sola e le righe diventano `completed` col loro `turn_id`.

**Lasciato (dichiarato)**: l'elenco chat resta stato locale (`pendingCount` si decrementa a mano, il
titolo arriva dall'SSE); e un refetch di `useInfiniteQuery` rifà tutte le pagine caricate.
