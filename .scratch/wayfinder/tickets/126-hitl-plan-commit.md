---
id: 126
title: "HITL plan/commit(tx, plan): rendere impossibile il confirm asincrono"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

`HitlHandler.confirm` è tipato `Promise<{ result }>` ma **deve** risolversi senza sospendere:
`bun:sqlite` ha transazioni sincrone. Il runtime lo scopre con `Bun.peek.status()` e lancia 500
alla prima conferma di un handler distratto. In più l'handler non riceve la transazione: esegue
query sul `db` della closure, quindi l'atomicità dipende dall'implementazione, non dal contratto.

Il ticket separa **pianificazione** (async, I/O) da **commit** (sync, SQLite) e migra gli 8
handler esistenti (2 libri, 6 fitness).

## Material

- Review senior: [Q10 — Rendere impossibile il confirm asincrono (P6)](../../../docs/reviews/senior-2026-12-11/Q10-rendere-impossibile-il-confirm-asincrono-p6.txt) (`defineHitlHandler`, `HitlTransaction`, `SyncResult`,
  `afterCommit`, `abortPlan`)
- `server/src/core/hitl/service.ts` (`runSyncConfirmHandler`, `confirmAction`),
  `server/src/core/registry/types.ts` (`HitlHandler`)
- `plugins/books/server/hitlHandlers.ts`, `plugins/fitness/server/hitlHandlers.ts`
- `plugins/books/server/booksService.ts` (download copertina + magic bytes)

## Acceptance / Done when

- nuovo contratto:
  `defineHitlHandler({ payloadSchema, plan(payload, ctx): Promise<Plan|null>, commit(tx, plan): SyncResult<Result>, afterCommit?, abortPlan? })`;
- `commit` riceve la transazione e il tipo esclude i thenable: un `async commit` **non compila**
  (test di tipo con `@ts-expect-error`);
- `plan` fa tutto l'I/O (fetch copertina, barcode, validazioni che leggono il DB fuori tx);
  `commit` contiene solo query Drizzle sincrone; `afterCommit` fa `unlink`/cleanup;
  `abortPlan` pulisce i file temporanei se la transazione fallisce;
- `Bun.peek` rimosso da `service.ts`; errori mappati come oggi (`409`, `VALIDATION`,
  `NOT_FOUND`);
- i 2 handler libri e i 6 fitness migrati, con i test esistenti verdi e un test nuovo:
  `plan` scarica la copertina, `commit` inserisce, un errore in `commit` non lascia file orfani.

## Risks

- È un cambio di contratto per ogni plugin futuro: va fatto ora, non dopo la quarta app.
- Gli handler oggi usano `db` della closure: la migrazione deve passare `tx` ovunque, altrimenti
  l'atomicità resta finta.
- Il download copertina non deve finire in `commit` per nessun motivo: se serve un dato
  scaricato, sta nel `Plan`.

## Resolution

Commit `98c36dd`, integrato in master il 2026-12-11. Contratto `plan` (async, I/O fuori tx) / `commit(tx, plan)` (sync) / `afterCommit` / `abortPlan`; `Bun.peek` rimosso; 8 handler migrati (copertina nel plan). 3 test nuovi.
