---
id: 241
title: "Fitness: sessione dimenticata chiusa dalla guardia — anche l'evento e la stima"
label: wayfinder:task
status: open
assignee: null
blocked_by: [235]
milestone: M18
created: 2026-12-23
closed: null
---

## Question

Il ticket 235 ha due strade per chiudere una sessione `active` più vecchia di 4 ore: il **battito**
del plugin (ogni 5 minuti, alza l'evento al Coach che stima RPE/durata e notifica) e la **guardia**
in `gymService.startOrCreateWorkoutSync` (una sola `active` per istanza). La guardia chiude la
sessione stantia chiamando `closeStaleActiveWorkouts(db, instanceId, timestamp)` ma **scarta i
fatti restituiti**: quella sessione finisce `completed` + `auto_closed` + nota, senza evento,
quindi senza stima dell'agente e senza notifica. Se l'utente riapre l'app dopo più di 4 ore e
avvia subito una nuova sessione, la vecchia resta muta. La Resolution del 235 lo dichiara come
limite noto.

## Material

- `plugins/fitness/server/gymService.ts` (intorno a `startOrCreateWorkoutSync`, riga ~1013),
  `plugins/fitness/server/staleSessions.ts` (`closeStaleActiveWorkouts`, `staleSessionEventText`),
  `plugins/fitness/server/index.ts` (il battito che chiama `raiseAgentEvent`).
- `server/src/core/events/agentEvent.ts` (`raiseAgentEvent`, dedup per `eventKey`
  `stale-session:<workoutId>`).
- `plugins/fitness/server/__tests__/staleSession.test.ts`.

## Acceptance / Done when

1. Anche quando la sessione stantia viene chiusa dalla **guardia** (all'avvio di una nuova
   sessione), il Coach riceve lo stesso evento del battito, con la stessa chiave
   (`stale-session:<workoutId>`): se il battito l'aveva già alzato non si duplica.
2. La stima arriva come per il battito: `gym_set_session_estimate` + `notify_user`.
3. Test: avvio di una nuova sessione con una `active` di oltre 4 ore in un'altra istanza/utente →
   sessione chiusa **e** evento in coda alla chat del Coach una sola volta (idempotente con il
   battito).
4. `bun run typecheck`, `bun test` verdi.

## Risks

- La guardia vive in una funzione **sincrona** chiamata dentro il servizio: `raiseAgentEvent` è
  asincrono (accoda e risveglia). Serve o un hook asincrono dopo la transazione, o far fare alla
  guardia solo la chiusura e delegare l'evento a un passaggio successivo — non introdurre un
  `await` in un percorso sync senza rivedere i chiamanti.
- L'evento non deve mai far fallire l'avvio della nuova sessione: un errore dell'agente si isola.
