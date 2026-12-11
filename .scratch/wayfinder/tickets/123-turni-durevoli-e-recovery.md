---
id: 123
title: "Turni durevoli: macchina a stati, heartbeat e recovery dopo il riavvio"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [122, 150]
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

Oggi lo stato "sto generando" vive solo in memoria (una mappa di turni attivi) e in una riga
`chat_messages` con contenuto vuoto. Un `SIGKILL`, un deploy o un crash lasciano una bolla vuota
o un turno che il client crede ancora in corso (`activeTurnId` viene dal registro in memoria, quindi al riavvio
è `null`). Non c'è modo di distinguere "interrotto" da "mai iniziato".

Il ticket introduce `chat_turns` come fonte di verità e il recovery all'avvio. La tabella è
creata dalla migrazione del ticket 122.

## Material

- Review senior: [Q4 — Modello di turno durevole (P2, P7)](../../../docs/reviews/senior-2026-12-11/Q4-modello-di-turno-durevole-p2-p7.txt) (schema `chat_turns`, tabella di transizioni, `recoverOrphanedTurns`)
- `server/src/core/chat/routes.ts`, `server/src/core/pi/sessionHost.ts`
  (`getActiveTurnId`, `isBusy`, `release`)
- Ticket *Migrazione 0005: seq monotono, chat_turns e client_message_id*

## Acceptance / Done when

- `POST /messages` crea `chat_turns(status='running')` e il **primo messaggio utente** nella
  stessa transazione; se esiste già un `running` per la chat → `409 CHAT_BUSY`;
- il messaggio dell'assistente **non** viene più inserito vuoto all'inizio: nasce a fine turno
  con `seq` assegnato, e i file consegnati (`deliver_file`) si legano al **turno**, non al
  messaggio (aggiungere `turn_id`/`direction` alla tabella allegati se serve);
- heartbeat ogni 15 s: `UPDATE chat_turns SET last_heartbeat_at = now WHERE id = ? AND status='running'`;
- `activeTurnId` in `GET /messages` viene dal DB, non da una mappa in memoria;
- niente pool: il turno crea la sessione Pi all'inizio e la distrugge alla fine; per `abort` e
  `steer` serve un registro dei turni attivi con il riferimento alla sessione viva (vedi ticket
  *Capacità e saturazione*);
- transizioni esplicite: `running → completed | aborted | failed`, con `error_code`
  (`USER_ABORT`, `TURN_TIMEOUT`, `PROCESS_RESTART`, `PROVIDER_ERROR`);
- all'avvio `recoverOrphanedTurns()` chiude i `running` rimasti con `failed` /
  `PROCESS_RESTART` e sblocca la chat;
- test: crash simulato (chiudi SQLite senza finalizzare, riapri, il turno è chiuso e
  `POST /messages` riparte); doppio `POST` concorrente → un solo turno; turno orfano visibile
  al client come interrotto.

## Risks

- Cambiare il momento di inserimento del messaggio assistente rompe la FK usata da
  `deliver_file`: va rifattorizzato nello stesso ticket, non dopo.
- La PWA installata deve tollerare un `assistantMessageId` che arriva solo a fine turno.
- Heartbeat e recovery devono essere economici: niente scan periodici su tutta la tabella.

## Note da 131/139

- il ramo `PROVIDER_BUSY` del tetto turni (ticket 131) oggi emette solo eventi SSE: quando esiste
  `chat_turns`, deve scrivere `status='failed', error_code='PROVIDER_BUSY'` invece di lasciare
  solo il messaggio utente in cronologia;
- `SessionManager.open` dell'SDK rilegge tutto il JSONL (misurato ~825 ms su 50 MB): il recovery e
  il costo per turno vanno affrontati qui (snapshot/compaction o sessioni più corte), non solo con
  la validazione head/tail.

## Resolution

`chat_turns` è la fonte di verità (`server/src/core/chat/turns.ts`). `POST /messages` apre il turno
e scrive il primo messaggio utente nella stessa transazione `IMMEDIATE` (`startDurableTurn`); il
mutex è l'indice unico parziale, quindi due POST concorrenti danno un solo turno e un `409
CHAT_BUSY`, anche fra processi. Heartbeat di 15 s sul timer SSE già esistente, con `WHERE status =
'running'`. Chiusura nel `finally` (prima del `release()`): `completed`, `aborted`/`USER_ABORT`,
`failed` con `TURN_TIMEOUT` | `PROVIDER_ERROR` | `PROVIDER_BUSY` | `PROCESS_RESTART`;
`steer_count` incrementato dal ramo steer. `activeTurnId` in `GET /messages` viene dalla riga
`running`. `recoverOrphanedTurns()` gira in `createCore` dopo le migrazioni: chiude i `running`
rimasti, riempie il placeholder dell'assistente con «⚠︎ interrotto: il server è stato riavviato…» e
sblocca la chat. Il ramo `PROVIDER_BUSY` ora scrive `failed`/`PROVIDER_BUSY` mantenendo il
messaggio utente (+10 test in `chat/__tests__/durableTurns.test.ts`, caso (c) del caos chiuso).

Resta fuori, con una migrazione dedicata: il messaggio dell'assistente nasce ancora come
placeholder a inizio turno (la FK di `deliver_file` ne ha bisogno) e riceve contenuto e `seq` alla
fine; spostarlo a fine turno richiede `attachments.turn_id` + `direction`. Anche il costo di
`SessionManager.open` (~825 ms su 50 MB di JSONL) resta al ticket sullo snapshot/compaction.
