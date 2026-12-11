---
id: 146
title: "HITL: stato expired su eventi (archiviazione e nuovo turno) e card grigia"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [123]
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

La decisione *HITL: scadenza e batch* ha stabilito che le proposte non scadono a tempo ma **per
evento**: quando la chat viene archiviata o quando parte un nuovo turno nella chat. Oggi
`PendingActionStatus` è `pending | confirmed | rejected`, non esiste `expired`, e le card vecchie
restano confermabili per sempre.

## Material

- Review senior: Q12 (parte `expired`; **senza** `expires_at`/sweep, deciso diversamente nel 141)
- `shared/src/hitl.ts` (`PendingActionStatus`), `server/src/core/db/schema.ts` (enum della colonna),
  `server/src/core/hitl/service.ts`, `server/src/core/chat/routes.ts` (`PATCH /chats/:id`,
  `POST /messages`), `web/src/core/hitl/HitlCarousel.tsx`
- Ticket *HITL: scadenza e batch* (decisione), ticket *Turni durevoli* (`turnId`)

## Acceptance / Done when

- `expired` aggiunto a `PendingActionStatus` e all'enum SQLite (migrazione; i valori esistenti
  restano validi);
- **archiviazione**: `PATCH /chats/:id { archived: true }` porta a `expired` tutte le `pending`
  della chat nella stessa transazione; il ripristino non le riapre;
- **nuovo turno**: quando `POST /messages` crea un turno nuovo, le `pending` con `turnId`
  diverso diventano `expired` (stessa transazione del turno, prima del prompt);
- **`steer` non fa scadere nulla** (stesso turno);
- `pendingCount` continua a contare solo `status = 'pending'`;
- UI: la card scaduta è **tutta grigia**, non modificabile, senza pulsante di conferma né di
  scarto, con etichetta "Scaduta"; resta nella posizione in cui è nata;
- `confirm`/`reject` su una scaduta → `409 HITL_CONFLICT` con `currentAction`;
- test: archiviazione; nuovo messaggio; `steer` che non scade; conferma su scaduta; rendering
  grigio (test puro sul componente/utility).

## Risks

- La gara "conferma da un dispositivo / nuovo turno dall'altro" deve finire in `409` o `expired`,
  mai in uno stato intermedio: la transazione del turno e quella della conferma vanno ordinate.
- Se la UI mostra le scadute come normali, l'utente crede di poterle confermare: il colore e
  l'assenza dei pulsanti sono parte del contratto, non estetica.
- Non aggiungere un timer: sarebbe una seconda semantica da spiegare.

## Resolution

Commit `f555b30`, integrato il 2026-12-11. `expired` in `PendingActionStatus` e nell'enum della
colonna (nessuna migration: TEXT senza CHECK, verificato con `db:generate` e con un test sul DDL);
scadenza su archiviazione e su nuovo turno nella stessa transazione, `steer` non scade; `409
HITL_CONFLICT` con `currentAction` anche con la stessa `requestId`; card grigia non modificabile
con etichetta "Scaduta" e `pendingCount` invariato. +12 test (server + rendering SSR).
