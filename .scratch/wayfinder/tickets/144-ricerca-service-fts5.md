---
id: 144
title: "Ricerca dietro un'interfaccia di service e FTS5 oltre le 5.000 righe"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H3
created: 2026-12-11
closed: 2026-12-11
---

## Question

Oggi `booksService.listSync` carica **tutti** i libri dell'utente in RAM e filtra con
`.includes()`, e `foodSources.searchFoods` fa `LIKE '%token%'` (full scan). Con 900 alimenti
CREA va bene; con 50.000 alimenti o 5.000 libri no. Il problema non è la query di oggi: è che
la ricerca è **sparsa** nei service, quindi cambiarla domani significa toccare API, tool e UI.

## Material

- Review senior: [Q16 — Quando (e come) uscire da SQLite](../../../docs/reviews/senior-2026-12-11/Q16-quando-e-come-uscire-da-sqlite.txt) §3 (interfaccia di ricerca nel service, FTS5 con tabella `foods_fts` e
  trigger, domani `tsvector` + GIN su Postgres)
- `plugins/books/server/booksService.ts` (`listSync`, filtro `.includes`),
  `plugins/fitness/server/foodSources.ts` (`searchFoods`, `LIKE`)
- `plugins/books/server/tools.ts`, `plugins/fitness/server/tools/dietTools.ts` (consumatori)
- `docs/spec/03-fitness.md` (ricerca alimenti), `docs/spec/02-books.md` (filtri libreria)

## Acceptance / Done when

- la ricerca è un metodo del service (`searchFoods(query, filters)`, `list(userId, filters)`)
  con contratto stabile: nessun chiamante costruisce SQL;
- soglia misurata e documentata (es. 5.000 righe) oltre la quale si attiva FTS5;
- se attiva: `foods_fts USING fts5(name, category, content='foods')` + trigger di
  sincronizzazione, e la stessa interfaccia risponde con ranking;
- test: risultati identici (o migliori, documentati) prima/dopo; query con accenti e token
  parziali; `EXPLAIN QUERY PLAN` senza full scan oltre soglia; nessuna regressione sui tool.

## Risks

- FTS5 in SQLite è una dipendenza specifica: va confinata in `core/db/` o nel plugin, mai
  sparsa nei service (regola del ticket 145).
- Il ranking cambia l'ordine dei risultati: la UI potrebbe mostrare alimenti diversi.
- La tokenizzazione italiana non è banale (`unicode61` + rimozione accenti): provarla sui dati
  reali CREA.

## Resolution

Commit `6b2fb7c`, integrato il 2026-12-11. Ricerca dietro il service; soglia 5.000 righe in `foods`; FTS5 external-content con trigger e backfill nella migrazione `0006_foods_fts.sql` (journal, nessuno snapshot: Drizzle non vede FTS5); fallback LIKE sotto soglia e completamento per sottostringhe. +26 test, misure LIKE vs FTS5 a 1k/5k/50k.
