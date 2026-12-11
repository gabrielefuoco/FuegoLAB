---
id: 128
title: "HITL: dedupe_key generica e deduplica O(log n)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

`proposePendingAction` deduplica solo se il payload ha un `bookId`, e lo fa **scorrendo in
memoria** tutti i candidati pending della chat/turno/azione, parsando il JSON di ognuno. Per il
resto dei domini (dieta, palestra, ricette) la deduplica non esiste, e con 100k righe storiche
la query degrada.


> Nota: il numero della migrazione lo assegna `drizzle-kit generate` al momento della
> generazione. `0005` è di 127; questa parte dal numero successivo disponibile.

## Material

- Review senior: [Q12 — Ciclo di vita delle proposte](../../../docs/reviews/senior-2026-12-11/Q12-ciclo-di-vita-delle-proposte.txt) (parte `dedupe_key` + indice unico parziale)
- `server/src/core/hitl/propose.ts` (`extractEntityIdFromPayload`, scan dei candidati)
- `plugins/books/server/tools.ts`, `plugins/fitness/server/tools/*` (cosa propongono)

## Acceptance / Done when

- `pending_actions.dedupe_key text` nullable + `UNIQUE INDEX ... (chat_id, turn_id, action_type,
  dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL`;
- `HitlHandler.computeDedupeKey?(payload): string | null` (opzionale, default `null`);
- `proposePendingAction` calcola la chiave e fa `INSERT ... ON CONFLICT DO NOTHING` o
  `SELECT` sull'indice: **nessuna scansione in memoria**, nessun parse di payload altrui;
- chiavi dichiarate per i domini esistenti (es. libro: `userId + externalId` o
  `title+autore` normalizzati; dieta: data + slot; workout: data + esercizio);
- test: 10k pending sulla stessa chat restano O(log n) (misurare con `EXPLAIN QUERY PLAN`),
  doppia proposta identica → una riga, proposta con payload diverso → due righe.

## Nota

La scadenza non è a tempo (ticket 141): niente `expires_at` né sweep. Questo ticket fa solo la
chiave di deduplica; lo stato `expired` e i suoi trigger stanno nel ticket 146.

## Risks

- Una chiave sbagliata **nasconde** proposte legittime: meglio `null` che una chiave ambigua.
- La migrazione deve lasciare `dedupe_key` nullo sulle righe esistenti (indice parziale).
- Il `dedupe_key` non sostituisce l'idempotenza di conferma (ticket 127): sono due livelli.

## Resolution

Commit `6fad5c0`, integrato il 2026-12-11. `pending_actions.dedupe_key` nullable + indice unico
parziale `(chat_id, turn_id, action_type, dedupe_key) WHERE status='pending'` (migrazione `0007`);
`computeDedupeKey` sul contratto handler; chiavi pure per plugin in `dedupeKeys.ts` (usate da
handler e tool, senza il ciclo `registry → plugin → propose`); `proposePendingAction` usa l'indice,
niente scansione in memoria. +14 test (10k pending, `EXPLAIN`, upgrade da 0006).
Trovato e corretto un bug del journal: `0006` aveva un `when` nel futuro e `0007` sarebbe stata
saltata; ora l'invariante `when` crescente è testata.
