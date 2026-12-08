---
id: 020
title: "Motore HITL: propose, confirm, reject, batch transazionale"
label: wayfinder:task
status: open
assignee: null
blocked_by: [014, 016]
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Un'azione proposta si conferma una e una sola volta, con il draft modificato dall'utente, e un
«Conferma tutti» è atomico.

## Material

- `docs/source/transcript.txt:6400-6700` (`hitl/routes.ts` completo)
- `docs/spec/01-core-backend.md` (sezione *HITL engine*), `docs/spec/90-gaps.md` G-03, G-15

## Lavoro

1. `POST /api/actions/:id/confirm`: ownership su `userId`, `status !== pending` → ritorna la riga
   (idempotenza contro il doppio tap), altrimenti risolve `hitlHandlers[actionType]` dell'app,
   esegue `confirm({ userId, action, editedPayload })`, salva `payloadJson` (il draft **modificato**),
   `resultJson`, `status`, `resolvedAt`.
2. `POST /api/actions/:id/reject` con `reject?` opzionale dell'handler.
3. `POST /api/actions/batch-confirm` **dentro `db.transaction`** (G-03): o tutte o nessuna. Risposta
   con l'esito per item. Se una fallisce, rollback e 409 con quale item ha fallito e perché.
4. Handler mancante per un `actionType` → 500 con messaggio esplicito, mai silenzioso.
5. Deduplica e ciclo di vita delle pending secondo la regola decisa nel ticket 014 (G-15).
6. `emitHitlProposed` non deve poter scrivere su uno stream già chiuso: guardia sul flag.

## Done when

- confermare due volte la stessa azione non duplica il libro e la seconda risposta è identica.
- `batch-confirm` con un item invalido in mezzo: **nessuna** riga cambia stato.
- confermare l'azione di un altro utente → 404, e nessuna informazione sull'esistenza.
- `payloadJson` dopo la conferma contiene il draft modificato (voto corretto dallo stepper), non quello
  proposto dall'LLM.

## Risks

- `db.transaction` con `bun:sqlite` e Drizzle va verificato: se non è disponibile in modo sincrono, la
  atomicità va ottenuta diversamente (e va documentato).
- Un handler che lancia dopo aver scritto su DB non fa rollback da solo: serve la transazione anche
  dentro `confirm` quando tocca più di una tabella.
