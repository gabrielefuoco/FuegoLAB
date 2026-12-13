---
id: 151
title: "Automazione locale: uno script sulla macchina mette in coda un turno e ne legge l'esito"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M3
created: 2026-12-13
closed: 2026-12-13
---

## Question

Oggi l'unico modo per far partire un turno è una richiesta autenticata con una sessione Better Auth
(la PWA) o con un token API (la CLI `fuego`), e la CLI parla **ai domain service**, non agli agenti:
`fuego books add` scrive una riga, non chiede a `librarian` di lavorarci. Non esiste un modo per dire
"ehi `gym-coach`, guarda questo file e dimmi cosa ne pensi" da un cron, da una GitHub Action, da uno
script bash sul mate o da un webhook.

Serve un canale **locale** stabile, così che un processo esterno possa: elencare gli agenti
disponibili, consegnare un messaggio, attendere l'esito, leggere le richieste che aspettano una
persona (domande HITL e approvazioni) e rispondervi.

Il ticket **non** costruisce lo scheduler: costruisce la porta. Uno script di sistema, un cron di
`mate`, un hook di git o un `curl` in una Action sono già uno scheduler — se c'è una porta.

## Material

### Cosa abbiamo

- `server/src/index.ts` → `createCore` → `Bun.serve`: un solo processo, quindi un listener aggiuntivo
  non richiede discovery.
- `server/src/core/auth/`: Better Auth + `api_tokens` (token utente, già usati dalla CLI).
- `cli/src/config.ts`: la CLI salva la propria config con `mode: 0o600` — il pattern "segreto su file
  leggibile solo dal mio utente" esiste già in casa.
- `server/src/core/chat/routes.ts`: `POST /api/.../messages` apre il turno, e se la chat è occupata
  risponde `409`. Il delivery di un turno **non** ha un id pubblico: si conosce la chat, non il
  lavoro.
- `server/src/core/hitl/`: `pending_actions` con `id`, stato e scadenza. Le domande all'utente oggi
  arrivano solo via SSE alla PWA aperta.

### La loro soluzione (riferimento, non requisito)

`docs/automation.md` (intero: è il documento più trasferibile che hanno) e `docs/architecture/agents.md#local-scripts-api`.

Il modello che vale la pena prendere:

1. **Opt-in per agente**, spento di default, in *Permissions*. Un agente non può accenderlo per sé né
   per un compagno.
2. **Listener su `127.0.0.1`**, porta libera scelta all'avvio, e tre file in
   `<userData>/automation/`: `url`, `token`, `headers` (`Authorization: Bearer …`, per
   `curl -H @headers`). Cartella `0700`, file `0600`. Token e porta **nuovi a ogni avvio**: un comando
   copiato ieri funziona ancora, perché rilegge i file quando gira. Se l'ultimo agente spegne
   l'opzione o l'app esce, il listener si chiude e i file si cancellano.
3. **Difese prima del token**: una richiesta con header `Origin`, o con `Host` diverso da
   `127.0.0.1:<porta>`, riceve `403` *prima* che il token venga letto — è la difesa contro il DNS
   rebinding, che su un listener loopback è l'unico attacco che conta.
4. **Il token non finisce mai negli argomenti di un comando** (`/proc/<pid>/cmdline` è leggibile da
   altri utenti): solo header, e nei documenti solo `-H @headers`.
5. **Il delivery è un id pubblico**: `POST …/messages` risponde `202 { messageId, deliveries: [{ id,
   status, position }] }` e `GET …/deliveries/:id` restituisce `{ status, turnId, error, answer }` con
   `status` in `queued | starting | running | completed | failed | interrupted | cancelled`. La lettura
   non consuma quota.
6. **Idempotenza**: `clientMessageId` (1–128 caratteri) stabile nei retry; la coda restituisce la
   prima ricevuta per quell'agente e quella chiave per 24h, **anche dopo un restart**. Chiave nuova =
   lavoro nuovo.
7. **Richiesta umana, non solo lavoro**: `GET …/pending` restituisce tre array (`prompts`,
   `approvals`, `browserTakeovers`) e due `POST` rispondono. Un `requestId` è opaco, non sopravvive a
   un restart, e una domanda "segreta" (`requiresOpenBot: true`) si risponde solo dentro l'app.
8. **Quota e limiti espliciti**: corpo max 32 KiB, messaggi e run condividono 30 richieste/ora per
   agente (configurabile), le letture non contano. Una risposta `429` dice il limite, non lo nasconde.
9. **Exit code della CLI** documentati e stabili: `0` fatto, `1` turno fallito/rifiutato, `2` uso
   sbagliato, `3` l'agente aspetta una persona, `4` timeout dell'attesa (il lavoro continua), `5` host
   non in esecuzione. È il contratto che rende lo script componibile in una pipeline.

### La nostra variante (decisione)

Non introduciamo un secondo meccanismo di identità. Il listener riusa `api_tokens`:
`Authorization: Bearer <token>` identifica l'utente, l'agente è nel path, e la stessa route funziona
sia su `127.0.0.1` sia in remoto (dove serve `TRUSTED_ORIGINS`). I file `url`/`token`/`headers` di
OpenBot esistono perché il loro token è dell'host, non di un utente; il nostro ce l'ha già la CLI.

Restano nostre le regole 3, 4, 5, 6, 8, 9. La 1 diventa una variabile d'ambiente
(`AUTOMATION=off|on`, default `off`) più una allowlist di agenti, perché un agente che accetta messaggi
da qualunque processo della macchina è una scelta di deployment, non di singolo agente.

## Riferimenti OpenBot

- `docs/automation.md#turn-it-on` — l'opt-in è **per agente**, spento di default, e un agente non può
  accenderlo né per sé né per un compagno: su un host headless lo accende l'owner. È l'argomento con
  cui motiviamo `AUTOMATION=on` + allowlist al posto di un flag che l'agente si scrive da solo: la
  porta si apre da fuori, non da dentro.
  - sorgente: `src/main/automation-server.ts` (`#requireAgent` → `403` se l'opt-in manca);
    `packages/contracts/src/ipc-agents.ts` (`agentAutomationAllowed`, che cade sul default dell'host)
- `docs/automation.md#files` — tre file in `<userData>/automation/` (`url`, `token`, `headers`),
  cartella `0700` e file `0600`, token e porta nuovi a ogni avvio, file cancellati quando l'ultimo
  agente spegne l'opzione o l'app esce. Noi non copiamo i tre file (il token è già quello della CLI),
  ma resta nostra regola la ragione per cui funzionano: il client **rilegge la config a ogni
  esecuzione**, quindi un comando copiato ieri gira anche dopo un riavvio.
  - sorgente: `src/main/automation-server.ts` (`#start`: `randomBytes(32)`, `mkdir` con `0o700`,
    `writeAutomationFile`; `#close`: `rm` dei tre file)
- `docs/automation.md#routes` — il contratto della lettura d'esito: `GET …/deliveries/:id` risponde
  `{ status, turnId, error, answer }`, `404` per il delivery di un altro agente, `answer` nullo
  finché il delivery non è finito, e la lettura **non** consuma la quota oraria. È riga per riga la
  nostra acceptance di `GET /api/v1/deliveries/:deliveryId`.
  - sorgente: `src/main/automation-server.ts` (`#deliveryResult`, `ENDED_DELIVERY_STATUSES`);
    `packages/contracts/src/ipc-queue.ts` (`QUEUE_DELIVERY_STATUSES`, `QueuedMessageReceipt`)
- `docs/automation.md#security` — le quattro difese, nell'ordine in cui vanno implementate: bind su
  `127.0.0.1`; `403` **prima** di leggere il token se c'è `Origin` o se `Host` non è
  `127.0.0.1:<porta>`; token redatto dai log e mai in un prompt; token mai negli argomenti di un
  comando (`-H @headers`, perché `/proc/<pid>/cmdline` è leggibile). Il documento ammette anche il
  limite che va nel nostro README: un processo dello stesso utente OS può leggere il token, quindi
  `AUTOMATION=on` significa "mi fido di ogni processo di questo utente".
  - sorgente: `src/main/automation-server.ts` (`#handle`: `headers.host !== 127.0.0.1:<porta> ||
    headers.origin !== undefined` → `403` prima di `#authorized`); `src/main/listen-loopback.ts`
    (`listenLoopback`, `server.listen(port, "127.0.0.1")`)
- `docs/automation.md#command-line` — metà del nostro `fuego agent run` è già scritta lì: senza
  `--wait` il comando esce quando il messaggio è in coda, `--timeout` ferma **solo l'attesa**, `--id`
  è la retry key, `--json` produce un oggetto solo anche sul fallimento, e la tabella degli exit code
  `0…5` (con `3` = l'agente aspetta una persona e `5` = host non in esecuzione) è ciò che rende lo
  script componibile in una pipeline.
  - sorgente: non individuato nel sorgente: la CLI sta in `resources/cli/openbot-cli.mjs`, fuori dai
    path del clone sparse; il documento è l'unica descrizione disponibile.
- `docs/architecture/agents.md#local-scripts-api` — perché il listener non deve reimplementare niente:
  i messaggi passano da `AgentService.sendMessage` con le retry key persistite, le richieste a una
  persona ricevono da `AttentionRegistry` un handle opaco che vale per una sola richiesta e un solo
  agente, e uno script risponde **come non-owner** (niente bottoni privilegiati, niente approvazioni
  owner-only). È la ragione per cui le nostre route chiamano `pending_actions` e `chat_turns` invece
  di introdurre un secondo store.
  - sorgente: `src/backend/agent/attention-registry.ts` (`localAttention`,
    `respondToLocalAttention`, `#localHandle`); `src/backend/agent-service.ts`
    (`getLocalAttention`, `sendMessage`, `USER_SEND_RETRY_WINDOW_MS`)
- `docs/architecture/events.md#ownership` — la tabella è sui webhook (trigger, secret cifrato e URL in
  host SQLite, solo i metadati di route su D1), ma il trasferimento è la regola sotto: l'ingresso
  **non ha stato proprio**, ogni ricevuta atterra in una tabella dell'host. Il nostro listener non
  deve diventare una seconda verità.
  - sorgente: `src/main/automation-server.ts` (`#options.delivery`, `#options.turnAnswer`: legge lo
    stato del delivery, non lo tiene); `src/backend/migrations/0072-mailbox-idempotency.ts`
    (`projection_mailbox_idempotency`: anche la chiave di idempotenza è una tabella, non una mappa)

### Trappole dalle loro note

- **Il flag cresce.** Nato per le sole routine, l'accesso è stato esteso a messaggi, domande e
  approvazioni con un'eccezione esplicita e nessun nuovo opt-in (#1720), quindi il significato del
  flag è cambiato sotto client che continuavano a descriverlo come "routine". Da noi `AUTOMATION`
  deve nascere con il significato che avrà, non con quello del primo giorno.
- **`requiresOpenBot: true` torna con `questions: []`** (domande segrete e browser takeover): un
  client che legge l'array vuoto crede che non ci sia niente da chiedere. Se una `pending_action` non
  è rispondibile da uno script, la nostra risposta deve dirlo con un campo, non con un array vuoto.
- **Il `requestId` è un `randomUUID` in una `Map`**: non sopravvive al riavvio, e una richiesta
  scaduta risponde `409`, non `500`. È già la nostra acceptance, e nel loro documento la regola è
  esplicita: «Expired requests return `409`; refresh the pending list instead of retrying».
- **La chiave va spaziata**: il server antepone `automation:` al `clientMessageId` prima di passarlo a
  `sendMessage`, così la chiave di uno script non collidisce con quella di un client nello stesso
  archivio 24h. Il nostro vincolo unico `(user_id, key)` ha lo stesso bisogno.
- **La scadenza delle 24h è pigra**: `forgetIdempotencyKeys("user-send:", now - 24h)` gira a ogni
  invio, non esiste una colonna TTL. Il test che "fa scadere" la chiave deve poter muovere quella
  soglia, non aspettare un giorno.

## Acceptance / Done when

- `POST /api/v1/agents/:appId/:agentId/messages` (Bearer token utente) accoda un messaggio e risponde
  `202` con `messageId` e `deliveryId`; con la chat occupata risponde `409` con
  `{ code: "CHAT_BUSY", retryAfterMs }` (il `202` anche a chat occupata arriva col ticket `152`).
- `GET /api/v1/deliveries/:deliveryId` restituisce lo stato del turno e, a fine turno, `answer` (l'ultimo
  messaggio dell'assistente) oppure `error`; `404` per un delivery di un altro utente.
- `clientMessageId` ripetuto → stesso `deliveryId`, anche dopo un riavvio del server; la tabella di
  idempotenza ha una scadenza (24h) e un test che la fa scadere.
- `GET /api/v1/pending` elenca le `pending_actions` non scadute dell'utente e `POST
  /api/v1/pending/:id/answer` le chiude; una azione scaduta risponde `409`, non `500`.
- Il listener rifiuta con `403` una richiesta con `Origin` o con `Host` non ammesso, *senza* leggere il
  token (test con `Host: evil.example` sulla stessa porta).
- Il server rifiuta un corpo > 32 KiB (`413`) e più di N richieste/ora per token (`429` con
  `Retry-After`).
- `AUTOMATION=off` (default) → le route rispondono `404`, e nessun documento le pubblicizza.
- `fuego agent run "<app>/<agente>" "testo" --wait` stampa l'answer ed esce con gli exit code
  documentati; `--json` produce un oggetto solo, anche in caso di errore; `--id <chiave>` è il retry
  key; `--timeout` scade l'attesa e **non** il lavoro.
- Le route non introducono un secondo store: tutto passa da `chat_turns` e `pending_actions`.

## Risks

- **È la porta, quindi è la superficie d'attacco.** Un processo dello stesso utente OS che legge il
  token può far parlare l'agente: va scritto nel README (`AUTOMATION=on` = "fidati di ogni processo di
  questo utente"), non solo nel ticket.
- **Il token in chiaro nei log**: `observability/` logga già con redazione, ma un token in un messaggio
  d'errore Hono può finire in una risposta. Serve un test che cerchi la stringa del token nei log.
- **`answer` è "l'ultimo messaggio dell'assistente"**, non "la risposta a questo messaggio": con
  `152` (più messaggi accodati) due delivery possono ricevere la stessa answer. Va deciso lì, e questo
  ticket non deve promettere di più.
- **Idempotenza senza transazione = doppio lavoro**: la riga va inserita con un vincolo unico
  `(user_id, key)` e l'insert deve essere l'unico punto di decisione.
- **Riusare `api_tokens` significa che uno script può fare tutto ciò che fa l'utente**, incluse le
  route dei libri e della palestra. Se non va bene, la mitigazione è un `scope` sul token (una
  migrazione), non un token nuovo.

## Resolution

Fatto in `fd91d44`.

**Le rotte** (`/api/v1`): `POST /agents/:appId/:agentId/messages` → `202 {messageId, deliveryId}`;
`GET /deliveries/:id` → `{status, turnId, error, answer}` (non consuma quota, `404` se non è tua);
`GET /pending` + `POST /pending/:id/answer`. Bearer con gli stessi `api_tokens` della CLI: nessuna
identità nuova.

**Difese prima del token**: `Host` o `Origin` non ammessi → `403` senza leggere `Authorization`
(DNS rebinding). `AUTOMATION=off` (default) → `404`. Verificato a mano sul server vero: 403 con
`Host: evil.example`, 403 con `Origin`, 401 senza token, 413 oltre 32 KiB, 429 con `Retry-After`.

**L'idempotenza senza una tabella nuova** (la tensione del ticket): `deliveryId` **è** `chat_turns.id`,
e la ricevuta è una query su `chat_messages.client_message_id` (indice unico parziale dal ticket 122),
con prefisso `automation:` e scadenza **pigra** a 24h. Due router sullo stesso file SQLite restituiscono
lo stesso delivery: è un test.

**CLI**: `fuego agent run "<app>/<agente>" "<testo>"` con exit code stabili `0…5` — `3` = aspetta una
persona, `4` = timeout dell'attesa (il lavoro continua), `5` = host non in esecuzione.

**Non fatto**: la coda (era il 152) e nessun `Origin` ammesso, nemmeno il proprio server.
