---
id: 122
title: "Seq monotono, chat_turns e client_message_id"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

La chiave d'ordine dei messaggi è `createdAt`, che **cambia**: il messaggio dell'assistente
nasce vuoto all'inizio del turno (per la FK di `deliver_file`) e riceve `finishedAt` alla fine,
con `max(createdAt)+1`. La paginazione usa il cursore `(createdAt, id)`, quindi una riga può
cambiare posizione sotto il cursore mentre si pagina. Serve una chiave immutabile e monotona
per chat.

Questo ticket fa **solo lo schema e il repository di scrittura**; il comportamento (turni,
steer) sta nei ticket successivi.


> Nota: il numero della migrazione lo assegna `drizzle-kit generate` al momento della
> generazione. `0005` è di 127; questa parte dal numero successivo disponibile.

## Material

- Review senior: [Q3 — Ordinamento e paginazione (P1)](../../../docs/reviews/senior-2026-12-11/Q3-ordinamento-e-paginazione-p1.txt) (migrazione `0005_message_seq_and_turns.sql`, `insertChatMessageWithSeq`)
- `server/src/core/chat/routes.ts` (inserimento bolla assistant vuota, `finishedAt`, cursore
  `(createdAt, id)`), `server/src/core/db/schema.ts`
- Ticket *Integrità dei dati* (timestamp ms, dedupe) e *Chat ed SSE* (paginazione)

## Acceptance / Done when

Migrazione unica e idempotente che aggiunge:

- `chat_sessions.last_seq integer NOT NULL DEFAULT 0` (contatore monotono, mai riuso dopo delete);
- `chat_messages.seq integer` + backfill deterministico
  `ROW_NUMBER() OVER (PARTITION BY chat_id ORDER BY created_at, id)`;
- `chat_messages.client_message_id text` (idempotenza steer, usato dal ticket 124);
- `chat_turns` (id, chat_id, user_id, status running|completed|aborted|failed, started_at,
  last_heartbeat_at, finished_at, assistant_message_id, steer_count, error_code, error_message)
  con indice `(chat_id, status)` e **un solo `running` per chat** (unique parziale);
- `UNIQUE INDEX (chat_id, seq)` dopo il backfill;
- `chat_sessions.last_seq` allineato al `MAX(seq)` di ogni chat.

Codice: `insertChatMessageWithSeq` che in transazione `IMMEDIATE` legge e incrementa
`last_seq` e inserisce il messaggio; nessun `MAX(seq)+1`.

Test:

- applicare la migrazione su una **copia del DB di produzione** (scaricata dal mate) e
  verificare `PRAGMA integrity_check` + `foreign_key_check`;
- cancellare l'ultimo messaggio non ricicla `seq`;
- due inserimenti concorrenti sulla stessa chat ottengono seq distinti;
- due messaggi con lo stesso millisecondo restano ordinati;
- paginazione con `?before=<seq>` (o cursore retrocompatibile) non salta e non duplica.

## Risks

- Il backfill con window function richiede SQLite ≥ 3.25 (Bun 1.4.5 usa 3.45+, ok) ma va
  eseguito **fuori** dalla transazione di Drizzle se il runner la apre: verificarlo.
- L'indice unico su `(chat_id, seq)` fallisce se il backfill produce buchi: va creato dopo.
- La migrazione tocca tabelle grandi: misurare il tempo su una copia realistica prima del deploy.

## Resolution

Commit `3e01e95` + `368cc08`, integrato il 2026-12-11. Migrazione `0008`: `last_seq`, `seq`,
`client_message_id`, backfill `ROW_NUMBER` prima dell'indice unico, `chat_turns` con un solo
`running` per chat. `insertChatMessageWithSeq`/`finalizeChatMessageWithSeq` in transazione
IMMEDIATE (niente `MAX+1`); cursore `?before=<seq>` con traduzione del vecchio `<iso>|<id>` e
tiebreak deterministico su `seq`; client aggiornato. +14 test; corretto anche il `when` del journal
(0008 dopo 0007) e uno script flaky sul cursore legacy (riprodotto 20/20 verde dopo il fix).
