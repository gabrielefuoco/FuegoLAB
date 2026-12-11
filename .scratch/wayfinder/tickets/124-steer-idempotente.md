---
id: 124
title: "Steer idempotente: il secondo messaggio è sempre persistito"
label: wayfinder:task
status: open
assignee: null
blocked_by: [122, 150]
milestone: H1
created: 2026-12-11
closed: null
---

## Question

Quando un run è attivo, `POST /messages` instrada con `steer()`. Ma il messaggio utente viene
inserito in `chat_messages` **solo se** la disposizione è `"queued"`: con `"handled"` il testo
sparisce dalla cronologia. Inoltre non c'è idempotenza: un retry del client dopo un timeout di
rete può duplicare il messaggio o perdere il `turnId`.

## Material

- Review senior: [Q6 — Steering idempotente (P2)](../../../docs/reviews/senior-2026-12-11/Q6-steering-idempotente-p2.txt) (`SteerRequest`/`SteerResponse`, `performSteer`, `clientMessageId`)
- `server/src/core/chat/routes.ts` (ramo `steerStatus !== "no_session"`),
  `server/src/core/pi/sessionHost.ts` (`steer`, `getActiveTurnId`)
- Ticket *Migrazione 0005* (colonna `client_message_id`), ticket *Turni durevoli*

## Acceptance / Done when

- endpoint dedicato `POST /api/chats/:chatId/steer` (e `/messages` resta retrocompatibile)
  con body `{ content, clientMessageId? }` e risposta
  `{ accepted, deduplicated, turnId, userMessageId, seq, disposition }`;
- il messaggio utente è **sempre** persistito, qualunque sia `disposition`, con
  `client_message_id` e lo stesso `turn_id`;
- `clientMessageId` è chiave di idempotenza: due richieste con lo stesso id non creano due
  righe e non chiamano `steer()` due volte;
- `steer_count` sul turno incrementato una volta per messaggio accettato;
- test: disposizione `"handled"` → messaggio in cronologia; doppio tap → una sola riga;
  retry dopo timeout → stessa risposta; `steer` su chat idle → 409 `CHAT_BUSY` o 404 coerente.

## Risks

- La semantica `queued|handled` è del SDK: non assumere che `handled` significhi "il modello
  l'ha già letto" senza verificarlo sullo smoke test.
- Due messaggi utente nello stesso turno cambiano l'assunzione "1 turno = 1 messaggio utente"
  usata dal carosello HITL: il ticket *Turni durevoli* deve dire sotto quale messaggio stanno
  le card.
