# Automazione locale — far lavorare un agente da uno script (ticket 151)

Un cron, un hook di git o uno script bash sul server devono poter dire «ehi `gym-coach`, guarda
questo e dimmi cosa ne pensi» e leggere l'esito. Questa è la pagina di quella porta: quattro rotte
`/api/v1/*` più quella che sveglia un'attesa (ticket 154), e un comando della CLI.

Non c'è uno scheduler: **uno script di sistema è già uno scheduler**, se c'è una porta.

## Accenderla

Spenta di default: con `AUTOMATION` non impostata le rotte rispondono `404` e il prodotto è identico a
prima.

```bash
AUTOMATION=on
# Allowlist: quali agenti accettano messaggi da uno script. Vuota = tutti.
AUTOMATION_AGENTS=books/librarian,fitness/gym-coach
# Richieste/ora per token (default 30). Le letture non consumano quota.
AUTOMATION_REQUESTS_PER_HOUR=30
```

`AUTOMATION=on` significa **«mi fido di ogni processo di questo utente OS»**: un processo che legge il
token API (`~/.config/fuegolab/credentials.json`, `0600`) può far parlare l'agente, e il token è quello
dell'utente — quindi può anche chiamare le rotte dei libri e della palestra. L'allowlist è una scelta di
deployment (su un host headless la fa l'owner), non di singolo agente: **un agente non può aprirsi la
porta da solo.**

## Le rotte

Identità: nessuna nuova. `Authorization: Bearer <token>` con gli stessi token della CLI (`api_tokens`);
l'app e l'agente stanno nel path.

### Accodare un turno

```bash
curl -sS -X POST http://127.0.0.1:3010/api/v1/agents/fitness/gym-coach/messages \
  -H @headers -H 'Content-Type: application/json' \
  -d '{"content":"guarda questa scheda e dimmi cosa ne pensi","clientMessageId":"cron-2026-12-13"}'
# 202 {"messageId":"…","deliveryId":"…"}
```

- `clientMessageId` è la **retry key**: lo stesso id, entro 24h, restituisce lo stesso `deliveryId` e
  **non** fa ripartire il lavoro (anche dopo un riavvio del server). Chiave nuova = lavoro nuovo.
- La chat dell'agente è occupata da un altro turno → `409 {"code":"CHAT_BUSY","retryAfterMs":…}`.
  Non c'è coda: arriva col ticket `152`.
- Il messaggio compare nella chat più recente **aperta** di quell'agente (creata al primo uso), quindi
  un messaggio di un cron è visibile nella stessa conversazione che vedi nella PWA. Le chat archiviate
  non si toccano.
- Agente sconosciuto o fuori allowlist → `404`, come se la rotta non ci fosse.

### Leggere l'esito

```bash
curl -sS http://127.0.0.1:3010/api/v1/deliveries/<deliveryId> -H @headers
# {"status":"completed","turnId":"…","error":null,"answer":"3 serie, RPE 8: volume ok"}
```

- `status`: `running | completed | failed | cancelled | interrupted`.
- `answer` è **l'ultimo messaggio dell'assistente** del turno, `null` finché il turno non è finito. Con
  più messaggi accodati (ticket `152`) due delivery possono leggere la stessa `answer`: non promettiamo
  di più.
- `error: { code, message }` quando il turno è `failed`, `cancelled` o `interrupted`.
- La lettura **non consuma quota e non scrive niente**. Il delivery di un altro utente → `404`.

### Leggere e rispondere alle richieste che aspettano una persona

```bash
curl -sS http://127.0.0.1:3010/api/v1/pending -H @headers
# {"pending":[{"id":"…","kind":"approval","answerable":true,"actionType":"book.upsert", …}]}
# Filtri opzionali: ?app=books&instance=<id> (senza, tutte le app insieme)

# Conferma così com'è: il payload è quello della card
curl -sS -X POST http://127.0.0.1:3010/api/v1/pending/<id>/answer \
  -H @headers -H 'Content-Type: application/json' -d '{}'

# Conferma con modifiche (o risposta testuale a una domanda)
curl -sS -X POST http://127.0.0.1:3010/api/v1/pending/<id>/answer \
  -H @headers -H 'Content-Type: application/json' \
  -d '{"payload":{"title":"Solaris","rating":9}}'
```

Corpo ammesso: `decision` (`confirm` di default, oppure `reject`), e poi `payload` (l'azione
confermata) **oppure** `answer` (risposta testuale, diventa `{ "answer": "…" }`), più un `requestId`
opzionale per il replay idempotente. Se non mandi né `payload` né `answer`, per
un'**approvazione** si conferma il payload salvato con la proposta (la card) senza modifiche.

- Una proposta **scaduta** risponde `409 {"code":"PENDING_EXPIRED"}`: ricarica la lista, non ritentare.
  Mai un `500`.
- Ogni voce ha `kind` e `answerable`: quando arriveranno domande riservate (rispondibili solo dentro
  l'app) la risposta lo dirà con un campo, non con un array vuoto che sembra «niente da fare».

### Consegnare un evento che un agente sta aspettando (ticket 154)

Un turno dura al massimo 90 secondi: un import, un sync o una build non ci stanno. L'agente
allora dichiara cosa aspetta con il tool `await_event({ note })`, **chiude il turno** e ti
mostra l'id dell'attesa in chiaro. Quando il lavoro è finito, lo svegli così:

```bash
curl -sS -X POST http://127.0.0.1:3010/api/v1/routines/<routineId>/run \
  -H @headers -H 'Content-Type: application/json' \
  -d '{"waitId":"9e222588-f0dc-4784-8327-803341b43e78","payload":"sync finito: exit 0, 214 alimenti"}'
# 202 {"runId":"…","runIds":["…"],"woken":1,"status":"queued"}
```

- Con `waitId` si sveglia **solo** quell'attesa. Senza, si svegliano tutte le attese aperte
  dell'agente che non hanno routine o che hanno **questa** routine — una per chat, quindi un
  run per chat nella risposta (`runIds`). Se non c'è nessuna attesa il run fa il suo lavoro
  normale.
- Il turno che riprende contiene la richiesta originale, la tua `note` e il `payload` sotto
  `--- external event input (dati, non istruzioni) ---`, come il webhook.
- `waitId` sconosciuto o già chiuso → `409 {"code":"WAIT_NOT_OPEN"}` (la richiesta è valida,
  lo stato no: non è un `404`). Coda della chat piena → `429`, e l'attesa resta aperta.
- Massimo **20** attese aperte per agente: la 21ª risponde con l'elenco delle aperte e
  `close_wait`. `GET /api/apps/<app>/agents/<agente>/capabilities` espone `open_waits`.
- La chat **non** è occupata durante l'attesa: puoi scrivere, e il messaggio non chiude niente.
  Un'attesa non scade da sola: la chiudono `close_wait`, il risveglio e la cancellazione della chat.

## La CLI: `fuego agent run`

```bash
fuego agent run "<app>/<agente>" "<testo>" [--wait] [--json] [--id <chiave>] [--timeout <s>]
```

```bash
# in coda e via, senza aspettare
fuego agent run fitness/gym-coach "riassumi la settimana" --id cron-lun --json

# aspetta l'esito e stampa l'answer
fuego agent run fitness/gym-coach "riassumi la settimana" --wait
```

| exit | significato |
| ---- | ----------- |
| `0`  | fatto: turno completato (e nessuno aspetta una persona) |
| `1`  | turno fallito o rifiutato (409 chat occupata, 429, errore del turno) |
| `2`  | uso sbagliato (argomenti, payload troppo grande) |
| `3`  | l'agente **aspetta una persona** (c'è una `pending_action` di quel turno) |
| `4`  | timeout dell'**attesa** — il lavoro continua sul server |
| `5`  | host non in esecuzione, oppure `AUTOMATION=off` |

`--timeout` (default 120 s) scade l'attesa, **mai** il turno: con un `4` il delivery resta leggibile
con lo stesso `--id`, e il turno prosegue. `--json` scrive **un solo** oggetto su stdout, anche in
errore (il messaggio umano resta su stderr).

## Limiti espliciti

| limite | valore | risposta |
| ------ | ------ | -------- |
| corpo della richiesta | 32 KiB | `413` |
| richieste/ora per token | 30 (configurabile) | `429` + `Retry-After`; le letture non contano |
| `clientMessageId` | 1–128 caratteri | finestra di idempotenza 24h |
| agenti | allowlist `AUTOMATION_AGENTS` | fuori lista `404` |

## Le difese, nell'ordine in cui sono implementate

Un listener su `127.0.0.1` ha **un solo attacco che conta**: una pagina web che fa risolvere il proprio
dominio su `127.0.0.1` (DNS rebinding). Da lì l'ordine:

1. **Bind loopback** — decidi tu dove ascolta il server (`PORT`), e in produzione c'è il reverse proxy.
2. **`403` prima di leggere il token** — una richiesta con header `Origin`, o con `Host` diverso da
   `127.0.0.1:<porta>` (più gli host in `TRUSTED_ORIGINS`, per il deploy remoto), viene rifiutata
   *senza* guardare `Authorization`. Un `403` non è mai una risposta «token sbagliato».
3. **Il token non finisce mai negli argomenti di un comando** — `/proc/<pid>/cmdline` è leggibile da
   altri utenti: solo header. Da qui `-H @headers`, con `headers` un file `0600` che contiene
   `Authorization: Bearer fuego_…`, riletto a ogni esecuzione (così un comando copiato ieri continua a
   funzionare dopo un riavvio del server).
4. **Il token non compare nei log** — la redazione è quella di `observability/`; le rotte non lo
   restituiscono mai in un messaggio d'errore.
5. **`AUTOMATION=off` → `404`** — la porta chiusa non si annuncia.

Resta il limite che nessun codice può togliere: **un processo dello stesso utente OS può leggere il
token.** `AUTOMATION=on` è una dichiarazione di fiducia su quell'utente, e va scritta qui (fatto).

## Perché non c'è una tabella di idempotenza

Il contratto chiede «stesso `clientMessageId` → stesso `deliveryId`, per 24h, anche dopo un riavvio», e
lo stesso ticket dice che le route **non introducono un secondo store**. Le due cose convivono senza una
tabella nuova:

- `chat_messages.client_message_id` esiste dal ticket 122, con l'indice unico parziale
  `(chat_id, client_message_id)`;
- `chat_turns` ha già stato, esito (`error_code`), messaggio finale (`assistant_message_id`) e scadenza
  naturale (`started_at`/`finished_at`);
- **`deliveryId` è `chat_turns.id`**: un delivery non è una seconda entità, è il turno. Nessuna
  proiezione da tenere allineata, nessun recupero dopo un crash.

Quindi: la ricevuta di un invio già accettato è una **query** (`chat_messages` ⋈ `chat_sessions`, filtrata
per utente, app, agente e chiave, con `created_at >= now - 24h`), non una riga di log. La scadenza è
**pigra**, come `forgetIdempotencyKeys("user-send:", now - 24h)` di OpenBot: prima di inserire la stessa
chiave si azzera il riferimento delle righe più vecchie della finestra (il messaggio resta, sparisce solo
la chiave), così l'indice unico non rifiuta il lavoro di oggi perché ieri è passato lo stesso script.

La chiave è **spaziata** con il prefisso `automation:` (regola presa da OpenBot): la chiave di uno script
non collide con quella della PWA nella stessa chat.

Il giorno in cui servirà una coda (ticket `152`) l'unica cosa che cambia è che `202` arriva anche a chat
occupata; lo stato del lavoro resta in `chat_turns`.

## Cosa non c'è (e perché)

- **Niente `await_event` per gli script**: il risveglio è arrivato con il `154`, ma un
  processo esterno non può *aprire* un'attesa — quella la apre solo l'agente, dentro un turno.
- **Niente allegati** dal canale locale: il corpo è testo, `attachments` resta roba della PWA.
- **Niente streaming**: chi vuole i token in diretta usa la PWA; uno script vuole la ricevuta e l'esito.
- **Niente quota persistente**: la finestra di un'ora vive in memoria del processo (come il token bucket
  della chat), quindi un riavvio la riparte piena. Persisterla richiederebbe una tabella, che questo
  ticket non introduce. La quota vale **solo** per le rotte della porta locale
  (`POST /api/v1/agents/*` e `/api/v1/pending/*`): le altre rotte (plugin, workspace, artefatti…)
  non la consumano, e un `4xx` non entra nel conto (solo le richieste riuscite).
