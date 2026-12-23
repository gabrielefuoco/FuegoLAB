---
id: 229
title: "Core: svegliare un agente da un evento — battito del plugin, turno senza bolla, notifica `agent`"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: null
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
