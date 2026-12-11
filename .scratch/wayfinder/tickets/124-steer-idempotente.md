---
id: 124
title: "Steer idempotente: il secondo messaggio è sempre persistito"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [122, 150]
milestone: H1
created: 2026-12-11
closed: 2026-12-11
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

## Resolution

`POST /api/chats/:chatId/steer` (JSON, `shared/src/apps.ts`: `SteerRequest`/`SteerResponse`)
risponde `{ accepted, deduplicated, turnId, userMessageId, seq, disposition }` e delega a
`performIdempotentSteer` (`server/src/core/chat/steer.ts`). Il messaggio utente è **sempre**
persistito — `queued` e `handled` — con `client_message_id`, lo stesso `turn_id` del turno in
corso e il `seq` del repository (122), quindi la risposta dell'assistente resta l'ultima perché
prende il suo `seq` solo al finalize. `steer_count` è incrementato una volta per messaggio
accettato (`bumpTurnSteerCount`, `WHERE status='running'`), mai sui retry.

Idempotenza: `UNIQUE(chat_id, client_message_id)` è l'arbitro, non un `SELECT` preventivo. La
deduplica viene **prima** del controllo del turno attivo, così un retry che arriva dopo la fine
del turno riceve la stessa risposta (`deduplicated: true`) invece di un 409; una corsa fra due
retry fa perdere l'insert a uno dei due, che rilegge la riga del vincitore. La disposizione è
annotata in `tool_summary_json` (`{ steerDisposition }`), che il parser dei tool ignora: nessuna
migrazione. `POST /messages` resta retrocompatibile (SSE `steer_queued`, ora con `seq` e
`clientMessageId` additivi) e delega allo stesso helper quando il turno è attivo; accetta anche
lui `clientMessageId`, quindi il retry della prima richiesta non apre un secondo turno.

Casi limite: nessun turno attivo → 409 `CHAT_BUSY`; chat inesistente o di un altro utente → 404;
contenuto vuoto → 400; `/compact` sull'endpoint di steer → 409 (non si incrocia con uno steer in
corso, il comando vive su `POST /messages` a chat libera); messaggio con soli allegati durante un
turno → 409 (`+6 test` in `chat/__tests__/routes.test.ts`, suite 486 pass + 1 skip).

Resta al client (fuori da questo ticket): generare `clientMessageId` per ogni invio e usare
l'endpoint JSON quando vuole la conferma sincrona; il merge della bolla ottimistica su
`clientMessageId` al refetch è parte di Q3.
