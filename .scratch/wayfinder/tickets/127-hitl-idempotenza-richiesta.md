---
id: 127
title: "HITL: idempotenza di richiesta (requestId + payloadHash) e batch esplicito"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [126, 141]
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

L'idempotenza attuale è "se è già `confirmed`, ritorna l'azione": se il telefono conferma con
voto 9 e il PC, con la stessa card aperta, conferma con voto 7, il PC riceve 200 e crede di aver
salvato 7. Manca anche l'idempotenza di **richiesta**: un retry dopo perdita di rete non ha un
identificatore, e il batch non distingue "tutto o niente" da "il meglio possibile".

Il default del batch (atomic o partial) è deciso dal grilling *HITL: scadenza delle proposte e
batch atomic vs partial*; qui si implementano i meccanismi.

## Material

- Review senior: [Q11 — Idempotenza oltre il tap (P6, P7)](../../../docs/reviews/senior-2026-12-11/Q11-idempotenza-oltre-il-tap-p6-p7.txt) (4 regole di idempotenza, `payloadHash`, `currentAction` nel 409,
  `mode: "atomic" | "partial"`)
- `server/src/core/hitl/service.ts` (`confirmAction`, `batchConfirm`, `rejectAction`),
  `server/src/core/hitl/routes.ts`
- Ticket *Motore HITL* (invariante #2 e #3), ticket *HITL plan/commit(tx, plan)*

## Acceptance / Done when

- colonne `request_id` e `payload_hash` su `pending_actions` (migrazione dedicata), con indice
  su `(user_id, request_id)`;
- regole:
  1. stesso `requestId` + stesso `payloadHash` → 200 con la risposta salvata (replay);
  2. stesso `requestId` + `payloadHash` diverso → 409 `IDEMPOTENCY_CONFLICT`;
  3. `requestId` diverso su azione già risolta: stesso hash → 200 (retrocompatibile con il
     doppio tap); hash diverso o stato opposto → 409 `HITL_CONFLICT` con `currentAction` nel
     body, così la UI si riconcilia;
  4. `batch-confirm` accetta `mode` con default `partial` (deciso nel ticket 141); `atomic` = una transazione,
     `partial` = una transazione breve per item, 207 con esito per item;
- `confirm`, `reject` e `batch-confirm` accettano `requestId` opzionale (i client vecchi
  funzionano);
- test: doppio dispositivo con payload diversi; retry dopo commit; batch misto in `partial`;
  batch con un item invalido in `atomic` (rollback totale).

## Risks

- `payloadHash` deve essere stabile: JSON canonico (chiavi ordinate), non `JSON.stringify` del
  body così com'è.
- 207 cambia il contratto della PWA: la UI deve saper mostrare l'esito per card.
- Il replay deve restituire **la stessa** risposta, non ricalcolarla.

## Resolution

Commit `157dfe0`, integrato in master il 2026-12-11. Migrazione `0005` (`request_id`, `payload_hash`, indice); hash canonico; regole replay/409 con `currentAction`; batch `partial` (207) default e `atomic`; web con `requestId` e esito per card. 452 righe di test nuove.
