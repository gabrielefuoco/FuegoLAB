---
id: 229
title: "Core: svegliare un agente da un evento — battito del plugin, turno senza bolla, notifica `agent`"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: 2026-12-23
---

## Question

La sessione di allenamento dimenticata (oltre 4 ore) va chiusa da sola e l'agente va svegliato per
stimare RPE e durata **senza che nel thread dell'utente compaia un messaggio**: l'utente vede solo
una notifica in inbox (che porta alla chat del Coach per correggere). Oggi: lo scheduler delle
routine parte solo da cron; la porta locale delle automazioni accoda un turno in una chat visibile
e il turno headless scrive in chat; `notify()` ha 4 tipi (`mention`, `artifact`, `hitl`, `member`) e
nessuno è «lo ha fatto l'agente».

## Material

- Timer unico del processo: `server/src/core/routines/scheduler.ts` (tick 30 s); contratti in
  `server/src/core/registry/types.ts` (`BackendAppDefinition`, `PluginDefaultRoutine`).
- Automazione/headless: `server/src/core/automation/{turns,routes}.ts`
  (`POST /api/v1/agents/:appId/:agentId/messages`, `findOrCreateAutomationChat`),
  `server/src/core/chat/{headlessTurn.ts,queueDrain.ts}`.
- Risvegli: `server/src/core/waits/wake.ts` (`wakeWaitWithMessage`, `externalEventBlock`,
  `clientMessageId`).
- Notifiche: `server/src/core/notifications/{notify,store,routes}.ts`, `shared/src/notifications.ts`
  (`NOTIFICATION_TYPES`, `NotificationLink`, preferenze per tipo).
- Fitness: `plugins/fitness/server/gymService.ts` (`getActiveWorkout`).

## Acceptance / Done when

1. **Battito del plugin**: l'app dichiara un tick periodico (es. `tick?: { intervalMs, run }` in
   `BackendAppDefinition`) e il Core lo chiama dal timer che già esiste; niente esecuzioni
   sovrapposte, errori isolati e loggati, test con orologio iniettato.
2. **Evento → agente**: un servizio del Core ammette di far partire un turno dell'agente da un
   evento (`{ appId, agentId, instanceId, userId, text }`), con l'evento passato come **dato**
   (`externalEventBlock` / custom type), **senza bolla visibile** nel thread dell'utente (chat
   tecnica non elencata, oppure turno headless che non persiste la bolla) — l'agente ha i suoi tool
   e la sua sessione.
3. **Notifica di tipo `agent`** in `NOTIFICATION_TYPES`: titolo scritto da chi chiama, `link`
   struttura (chat del Coach o app), preferenza per tipo (default acceso), resa in inbox come le
   altre; passa da `notify()` (presenza e preferenze restano lì).
4. Nessun secondo meccanismo parallelo: riusa coda, sessioni dei provider e contabilità turni
   esistenti (`headlessTurn` / `queueDrain`) — niente motore nuovo.
5. Test: tick; evento → turno senza bolla visibile; notifica `agent` creata e rispettata (presenza,
   preferenza, link); un evento già consumato non si ripete.
6. `bun run typecheck`, `bun test`, `bun run build:web` verdi.

## Risks

- Un turno in una chat tecnica: attenzione a `workspaceKeyForChat`, titolo, `chat_sessions` in
  lista (deve restare fuori dal rail) e a `GET /api/notifications` che pota le notifiche di ieri.
- Chi scrive il titolo della notifica — l'agente (tool) o il chiamante? Una via sola, scritta.
- Due strade già convivono (porta locale e routine): non aggiungerne una terza.

## Resolution

Chiuso il 2026-12-23.

Cosa è cambiato:

1. **Battito del plugin** — `BackendAppTick` (`{ intervalMs, run({ now }) }`) in
   `BackendAppDefinition` / `BackendAppConfig`; `defineBackendApp` valida (`intervalMs` ≥ 1 s,
   `run` funzione) e lo passa nell'app registrata. `server/src/core/ticks/pluginTicks.ts`:
   `createPluginTicker` (orologio iniettato, primo giro subito, niente giri sovrapposti per la
   stessa app, errori isolati e loggati `[tick:<app>] battito fallito: …`) e `startPluginTicks`
   (timer unico nel processo, `unref`). `createCore` lo avvia dopo lo scheduler delle routine e
   lo ferma nello shutdown.
2. **Evento → agente** — `server/src/core/events/agentEvent.ts`:
   `raiseAgentEvent(deps, { appId, agentId, instanceId, userId, text, eventKey })`. Il testo
   arriva come **dato** (`externalEventBlock`, con la riga «[sistema] Evento del sistema, non una
   richiesta della persona.») in coda alla chat dell'agente per quell'istanza (la più recente, o
   una nuova: `findOrCreateAutomationChat`), con `clientMessageId = event:<eventKey>` (stessa
   chiave = stesso evento, finestra 24 h della coda). `queueDrain` tratta `event:` come un
   risveglio (`keepPending`, niente titolo dal testo, messaggio `hidden`) e passa `hidden: true`
   anche al turno headless: **né la richiesta né la risposta dell'agente** compaiono nel thread
   (`chat_messages.hidden = true`); `runHeadlessTurn` accetta `hidden` e salva la bolla
   dell'assistente nascosta. Riusa coda, sessioni e contabilità dei turni esistenti.
3. **Notifica `agent`** — `NOTIFICATION_TYPES` += `agent` (schema Drizzle aggiornato, nessuna
   migration: `type` è `text` senza CHECK); `notify()` la tratta come le altre (presenza e
   preferenze restano lì), corpo push in `push/dispatch.ts`, etichetta in `NotificationsPopup`
   (`notifications.typeAgent`) e interruttore nelle preferenze (`notifications.prefAgent` /
   `prefAgentHint`, default acceso).
4. **Test** — `server/src/core/ticks/__tests__/pluginTicks.test.ts` (5: battito a intervallo con
   orologio iniettato, errore isolato + log, niente sovrapposizioni, `stop`, validazione di
   `defineBackendApp`); `server/src/core/events/__tests__/agentEvent.test.ts` (3: evento come
   dato con turno completato e **entrambe** le bolle `hidden` + titolo intatto, stessa `eventKey`
   non ripete, notifica `agent` scritta e zittita dall'interruttore); aggiornati gli elenchi
   esatti delle preferenze nei test esistenti (`notifications`, `notificationsE2E`,
   `artifactsShell`, `settingsDialog`: 5 tipi + switch push).

Verifica: `bun run typecheck` verde; test verdi su `core/ticks`, `core/events`, `core/notifications`,
`core/chat`, `core/presence`, `core/routines` (170 + 94 pass), web notifications/launcher/settings.

Limite noto: gli eventi non hanno un endpoint pubblico (li alza solo il server, es. il battito
del plugin in 235); un `eventKey` riusato dopo 24 h è un evento nuovo (finestra della coda).
