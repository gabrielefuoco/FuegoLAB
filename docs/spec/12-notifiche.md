# 12 · Notifiche: avvisi con memoria, presenza, Web Push

Ticket: `.scratch/wayfinder/tickets/189-notifiche-core.md` … `194-notifiche-e2e-docs.md`
(mappa `.scratch/wayfinder/map-8-notifiche.md`).

Le **notifiche** sono un servizio del **Core**: un avviso per persona, con memoria
(letto/non letto), generato da un fatto che la riguarda. Non appartengono a nessun plugin —
i plugin e il resto del Core le creano chiamando `notify()`. Le quattro sorgenti sono punti
di chiamata, non codice di dominio.

| Metodo   | Percorso                                   | Cosa fa                                                          |
| -------- | ------------------------------------------ | ---------------------------------------------------------------- |
| `GET`    | `/api/notifications`                       | le proprie di **oggi** + `unreadCount`; **pota** tutto il resto  |
| `POST`   | `/api/notifications/:id/read`              | segna letta una (idempotente)                                     |
| `POST`   | `/api/notifications/read-all`              | segna lette tutte le proprie                                      |
| `GET`    | `/api/notifications/preferences`           | i quattro interruttori (default: accesi)                          |
| `PUT`    | `/api/notifications/preferences/:type`     | accende/spegne un tipo (`{ enabled }`)                            |
| `POST`   | `/api/presence`                            | il battito del client: dove sta guardando adesso                  |
| `GET`    | `/api/push/public-key`                     | se il Web Push è acceso + chiave pubblica VAPID                   |
| `POST`   | `/api/push/subscriptions`                  | registra **questo** dispositivo (endpoint + chiavi)               |
| `DELETE` | `/api/push/subscriptions?endpoint=…`       | disiscrive il dispositivo                                         |

Tutte sono protette dalla sessione: `recipientId` (e `user_id` degli abbonamenti) è sempre
`user.id`, mai un parametro della richiesta. Una notifica di un altro utente, o di
un'istanza di cui non si è più membri, è un **`404`** — non un `403`: non deve nemmeno
essere possibile indovinare che esiste.

## Il modello

- Una notifica è una **riga** in `notifications` (`instance_id`, `recipient_id`, `type`,
  `title`, `link_kind`/`link_app_id`/`link_chat_id`/`link_artifact_id`, `actor_id`,
  `created_at`, `read_at`), non una vista derivata.
- **Tipi** (`NOTIFICATION_TYPES` in `shared/src/notifications.ts`): `mention`, `artifact`,
  `hitl`, `member`.
- **Collegamento** (`NotificationLink`): variante strutturata `app` · `instance` · `chat` ·
  `artifact`. `appId` c'è sempre; `instanceId` sta sulla notifica, non nel link; `chatId`
  solo per `chat`, `artifactId` solo per `artifact`. Gli URL del launcher li compone il web
  (`web/src/core/notifications/target.ts`), perché solo lui conosce i `basePath` dei plugin.
- **Attore**: `actorId` è chi ha causato il fatto (per una menzione, l'autore del
  messaggio); `null` quando è l'agente (artefatto, proposta HITL).

### Inbox derivato e notifiche

`GET /api/inbox` (ticket 168) resta una **vista derivata** con due sezioni lette al volo —
azioni HITL in attesa e ultimi run di routine — senza stato letto/non letto. Le notifiche
sono un'altra cosa: righe con memoria, letto/non letto e potatura. Dalla 211 il launcher non
mostra più l'inbox derivato: le routine stanno nelle impostazioni, le notifiche (HITL
comprese) in un **popup a schermo intero** aperto dal pulsante delle notifiche. L'inbox
derivato rimane la lettura aggregata che il popup usa per accoppiare a una notifica `hitl`
la sua card da confermare (`GET /api/inbox?limit=…`).

## `notify()` — l'unico modo di scrivere

`server/src/core/notifications/notify.ts`. Prende il `db` (quello del Core o lo scoped db di
un plugin), l'input (`instanceId`, `recipientId`, `type`, `title`, `link`, `actorId`) e
**decide lui** se la notifica nasce. Chi chiama decide *cosa* è successo, non *se* avvisare.

Una notifica **non nasce** quando:

1. **il destinatario è presente** su ciò di cui si parla (vedi *Presenza* sotto);
2. **il tipo è spento** nelle preferenze del destinatario.

Un input malformato (tipo sconosciuto, link senza il suo id, titolo vuoto) **lancia**: è un
bug di chi chiama. `notify()` restituisce il DTO della riga scritta oppure `null`.

La riga si scrive anche se il destinatario non è (più) membro dell'istanza: la
**rimozione** è proprio una notifica per chi non lo è più. Il filtro di appartenenza è in
lettura: chi non è più membro non vede più nulla di quell'istanza nella propria inbox (e la
rimozione gli arriva come Web Push).

## Le quattro sorgenti

| Sorgente   | Quando                                                      | Destinatari                                                        | Link              | Attore         |
| ---------- | ----------------------------------------------------------- | ------------------------------------------------------------------ | ----------------- | -------------- |
| `mention`  | un messaggio in chat contiene `@username` (ticket 173)      | i membri dell'istanza taggati, mai chi scrive                       | `chat`            | autore del messaggio |
| `artifact` | l'agente crea un artefatto (o una persona via rotta, 182) — **solo alla prima creazione** | i membri, tranne chi l'ha causato se è una persona (per l'agente: tutti) | `artifact` | `null` per l'agente |
| `hitl`     | l'agente propone una modifica (ticket 174)                 | tutti i membri dell'istanza, compreso chi l'ha chiesta se non è in quella chat | `chat` | `null` |
| `member`   | una persona viene aggiunta o rimossa da un'istanza (172)    | la persona aggiunta/rimossa, mai chi compie il gesto                 | `instance` (aggiunta) · `app` (rimozione) | chi compie il gesto |

Lo username delle menzioni non è una colonna: è derivato dalla parte locale dell'email
(`alice@example.com` → `@alice`, case-insensitive), stabile fra processi. Il testo del
messaggio non viene riscritto. Collisioni di parte locale → si notificano tutti i membri con
quello username (nessuno si perde la notifica).

## Presenza: zittire ciò che si sta guardando

`server/src/core/presence/**`. Il client manda un **battito** quando la finestra è in primo
piano (`web/src/core/presence`, ogni 20 s), con il contesto della vista:

```json
POST /api/presence
{ "appId": "trips", "instanceId": "…", "chatId": "…", "artifactId": "…" }
→ 200 { "ok": true, "ttlMs": 45000 }
```

I campi oltre `appId` sono opzionali: esserci vuol dire sapere dove si sta guardando.
Lo stato è **in memoria del processo** (`PresenceStore`), niente tabella e niente migration:
a un riavvio la presenza è vuota, che è il default sicuro (si notifica). Due regole:

- **vince l'ultimo battito** — una voce per utente, anche fra dispositivi diversi;
- **scade da sola** — `PRESENCE_TTL_MS` = 45 s, letti al momento della domanda (nessun
  timer); due battiti a 20 s perdonano un battito perso.

La soppressione confronta il **bersaglio giusto**, mai «stessa app»:

| Link della notifica | Zittita se il battito…                          |
| ------------------- | ----------------------------------------------- |
| `chat`              | è sulla **stessa chat** (stessa app)            |
| `artifact`          | è sullo **stesso artefatto** (stessa app)       |
| `instance`          | è nella **stessa istanza** (stessa app)         |
| `app`               | **mai**                                         |

L'asimmetria è voluta: perdere una notifica è peggio che riceverne una di troppo. Per
questo `app` non si sopprime (una rimozione da un'istanza non si può perdere) e, sulla
superficie Artefatti, zittisce solo chi ha **quel documento** aperto (`artifactId`), non chi
ha la lista aperta. In chat, il battito sulla chat zittisce menzioni e proposte HITL di
quella chat; essere in un'altra chat non basta.

## Preferenze per tipo

`notification_preferences` (`user_id`, `type`, `enabled`), una riga per tipo che la persona
ha toccato: **l'assenza di riga vale acceso** (default: tutti e quattro i tipi attivi, una
preferenza nuova non richiede backfill). Spegnere un tipo (`PUT
/api/notifications/preferences/:type` con `{ "enabled": false }`) fa sì che `notify()` non
scriva **nessuna riga** — e quindi non parta nemmeno il push. Non è «una riga già letta»: la
notifica proprio non esiste. Nel web i quattro interruttori stanno nel pannello Notifiche
delle impostazioni (`NotificationPreferencesPanel`), accanto all'interruttore del Web Push
del dispositivo (`PushNotificationsToggle`).

## Inbox di oggi: lista, letto/non letto, potatura

- `GET /api/notifications` filtra per `recipientId = user.id`, per **oggi** e per le istanze
  di cui si è ancora membri; restituisce le righe più recenti prima e `unreadCount` calcolato
  **sulle stesse righe** (il pallino e la lista non possono divergere).
- **Potatura**: ogni `GET` cancella tutto ciò che è precedente alla mezzanotte locale del
  server (letta o no, di chiunque). È una scrittura su lettura ma idempotente; non c'è un
  timer: il giorno lo decide la prima apertura dell'inbox. Non c'è storico oltre il giorno.
- `POST /api/notifications/:id/read` segna letta una notifica (idempotente), `POST
  /api/notifications/read-all` segna tutte le proprie non lette visibili. Entrambe rispondono
  con il nuovo `unreadCount`.

Nel web: il popup del launcher mostra le notifiche di oggi una per pagina; il click la segna
letta e naviga al bersaglio (verificando che esista ancora: se chat/artefatto/istanza sono
spariti dice «non c'è più» senza rompere nulla); «segna tutte» azzera il contatore. I pallini
con il numero delle non lette in rail, istanze e chat nascono dalla stessa lista
(`web/src/core/notifications/badges.ts`).

## Web Push

`server/src/core/push/**`, `web/public/push-sw.js`, `web/src/core/notifications/push.ts`.
Gli **stessi eventi** dell'inbox, con le **stesse preferenze** e la **stessa presenza**: il
push parte solo da `notify()`, dopo che presenza e preferenze hanno detto sì. Non c'è un
altro modo di spedirlo.

- **Chiavi VAPID** da `.env` (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`). Senza
  chiavi il push è **spento** e lo dice una volta nel log; l'inbox funziona identico.
- **Abbonamenti** in `push_subscriptions`, una riga per dispositivo (endpoint https del push
  service + chiavi del dispositivo `p256dh` 65 byte `0x04…` e `auth` 16 byte, validate
  all'ingresso). Lo stesso endpoint riabbonato da un altro utente passa a lui; ogni utente
  vede e cancella solo i propri.
- **Invio**: `dispatchNotificationPush` percorre tutti i dispositivi del destinatario con il
  payload `{ title, body, link, instanceId }` — `title` è quello dell'inbox, `body` una riga
  per tipo, `link` e `instanceId` servono al service worker per aprire il bersaglio al click.
  Un abbonamento scaduto (404/410) si rimuove; un errore di rete lascia stare (si riproverà).
  Un sender rotto non trasforma mai una notifica scritta in un errore.
- Nel test il `PushSender` è **finto** (`setPushHub` / `push` iniettabile in `notify()`):
  niente rete, si guarda se e quante volte è stato chiamato.

Limiti noti: niente email né notifiche di sistema fuori dal Web Push; su iOS il Web Push
esiste solo per la PWA **installata** sulla schermata Home.

## Prova end-to-end (scenario 1–8)

`server/src/core/notifications/__tests__/notificationsE2E.test.ts` — due persone (A
titolare, B membro) sulla stessa istanza dell'app Viaggi, rotte vere del Core, `PushSender`
finto, `FakeAgentSession` che esegue i tool veri (`generate_full_itinerary`,
`save_artifact`), nessuna rete e nessuna chiave LLM:

```bash
bun test server/src/core/notifications/__tests__/notificationsE2E.test.ts
```

| # | Scenario                                                                                                                                      |
| - | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 | **Menzione**: A scrive `@bob` → B ha la notifica non letta (inbox + `unreadCount`), `POST /:id/read` la segna letta, `read-all` azzera il contatore; A non riceve nulla delle proprie menzioni |
| 2 | **Presenza**: B batte sulla chat → la menzione non nasce; scaduto il TTL (46 s) o battito su un'altra chat → la menzione successiva notifica |
| 3 | **Artefatto**: l'agente salva un artefatto → i membri sono notificati; chi guarda *quell'artefatto* no, un altro sì                                  |
| 4 | **HITL**: l'agente propone una modifica → chi non è presente in quella chat ha la notifica; con la presenza sulla chat no                           |
| 5 | **Membro**: A aggiunge B → B notificato in inbox; A rimuove B → B notificato anche della rimozione (riga + push); l'inbox di chi non è più membro non mostra più nulla di quell'istanza |
| 6 | **Potatura**: due notifiche di ieri (una letta, una no) spariscono alla `GET` di oggi; la menzione di oggi resta                          |
| 7 | **Preferenze**: `mention` spento → né riga né push; riacceso → riga + push                                                                     |
| 8 | **Web Push** (servizio finto): con abbonamento e senza presenza parte, payload giusto; con presenza sulla chat nessuna riga e nessun push     |

## Dove sta

| Cosa | File |
| ---- | ---- |
| Vocabolario condiviso (tipi, link, DTO) | `shared/src/notifications.ts` |
| `notify()`, `setPresenceCheck`, rotte | `server/src/core/notifications/{notify,routes,store}.ts` |
| Presenza (store in memoria + rotta) | `server/src/core/presence/{store,routes}.ts` |
| Web Push (VAPID, cifratura, sender, dispatch, rotte) | `server/src/core/push/*.ts` |
| Sorgenti | `server/src/core/chat/mentions.ts` · `server/src/core/artifacts/{store,saveArtifactTool}.ts` · `server/src/core/hitl/propose.ts` · `server/src/core/instances/routes.ts` |
| Cablaggio nel Core | `server/src/core/core.ts` (`PresenceStore`, `createPushService`, `setPresenceCheck`, `setPushHub`, rotte) |
| UI: popup, pallini, preferenze, push | `web/src/core/notifications/**`, `web/src/core/launcher/{NotificationsPopup.tsx,notificationPages.ts}`, `web/public/push-sw.js` |
| Battito del client | `web/src/core/presence/**`, montato da `web/src/core/layout/AppWorkspace.tsx` |
| Prova end-to-end | `server/src/core/notifications/__tests__/notificationsE2E.test.ts` |
