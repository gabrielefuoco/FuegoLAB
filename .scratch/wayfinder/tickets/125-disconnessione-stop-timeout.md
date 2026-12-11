---
id: 125
title: "Disconnessione, Stop e timeout: tre esiti distinti e dichiarati"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [123]
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

Oggi convivono due comportamenti senza una regola: chiudere la scheda (`stream.onAbort`) smette
solo di emettere e il turno prosegue e viene salvato; `POST /abort` chiama `session.abort()`.
Un provider muto finisce in timeout a 90 s, ma il client non riceve un codice stabile e il
`busy` deve comunque liberarsi. Serve una politica esplicita, con tre esiti diversi.

## Material

- Review senior: [Q5 — Disconnessione vs Stop](../../../docs/reviews/senior-2026-12-11/Q5-disconnessione-vs-stop.txt) (`onClientDisconnect: "detach" | "abort"`, `USER_ABORT`, `TURN_TIMEOUT`)
- `server/src/core/chat/routes.ts` (`stream.onAbort`, `writeQueue`, `finally`),
  `server/src/core/pi/sessionHost.ts` (`runTurn`, `onTimeout`, `abort`)
- Ticket *Turni durevoli* (stati e `error_code`)
- Decisione già presa: *Politica di modelli, sessioni e token* (stop esplicito = abort;
  disconnessione = il turno prosegue e viene salvato)

## Acceptance / Done when

- `ChatRoutesDeps.disconnectPolicy: "detach" | "abort"`, default `"detach"`, documentata;
- tre esiti distinti e testati:
  1. **detach** (tab chiusa): il turno prosegue, `status=completed`, nessun marcatore;
  2. **Stop** (`POST /abort`): idempotente; se `running` → `session.abort()`,
     `status=aborted`, `error_code=USER_ABORT`, parziale + `⚠︎ interrotto`; se idle →
     `200 { aborted: false, turnId: null }`;
  3. **timeout** (90 s): `session.abort()`, `status=aborted`, `error_code=TURN_TIMEOUT`,
     eventi `error { code }` **e** `turn_end { aborted: true }`, `busy` rilasciato in `finally`;
- il client mostra un messaggio stabile per `TURN_TIMEOUT` e chiude la bolla di streaming;
- test: disconnessione a metà stream con salvataggio completo; abort su turno attivo e su idle;
  `FakeAgentSession({ hangUntilAbort: true })` con timeout breve; nessuna unhandled rejection
  quando la socket è chiusa.

## Risks

- `session.abort()` non rigetta `prompt()`: la gestione errori non deve assumere un'eccezione.
- Salvare il parziale è giusto, ma non deve sovrascrivere un contenuto già finalizzato da un
  `turn_end` arrivato prima.
- Il timeout deve essere configurabile per test (25 ms) senza hardcode.
