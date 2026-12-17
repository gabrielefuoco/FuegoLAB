---
id: 171
title: "Scope dei dati per istanza: `instanceId` in ogni tabella, guardia, Libri e Fitness convertiti"
label: wayfinder:task
status: open
assignee: slave-171
blocked_by: [170]
milestone: M6
created: 2026-12-16
closed: null
---

## Question

Deciso nel grilling del 2026-12-16: lo scope dei dati è l'istanza, non l'utente. Ogni tabella dei
plugin prende `instanceId` al posto di `userId`; la guardia di confine
(`server/src/core/registry/scopedDb.ts`) non basta più col solo prefisso: deve conoscere l'istanza.
Si convertono subito tutti i plugin esistenti, e i dati vengono spostati nell'istanza di default.

- Schema e servizi di `books` (1 tabella) e `fitness` (14 tabelle) passano da `userId` a
  `instanceId` (FK su `instances.id`, cascade).
- Il contesto che il Core passa ai tool/servizi porta `instanceId`; ogni query del plugin filtra
  l'istanza. La guardia deve rifiutare una scrittura senza istanza e lasciar passare i join solo
  sulle tabelle proprie (e su `crossReadDeps`).
- Migration: backfill dei dati esistenti dall'utente alla sua istanza di default (creata in 170).
- Aggiornare il seed/CLI con l'allowlist (`useLegacyDefaultDb`) e la fixture del gate del quarto
  plugin (`scripts/fixtures/fourth-app/`), che deve usare `instanceId`.

## Material

- `plugins/books/server/schema.ts` (5 occorrenze di `userId`), `plugins/fitness/server/schema.ts`
  (27)
- `server/src/core/registry/scopedDb.ts` — `createScopedPluginDb`, `TableBoundaryError`
- `server/src/core/registry/defineBackendApp.ts` — il ctx dei tool
- `server/src/core/registry/__tests__/tableBoundary.test.ts`
- `scripts/fixtures/fourth-app/` — fixture del gate
- `docs/spec/08-plugins.md` — il confine del plugin

## Acceptance / Done when

- Nessuna tabella di plugin ha più `userId`: tutte hanno `instanceId`.
- Una query di plugin che non porta l'istanza viene rifiutata (test).
- I dati esistenti stanno nell'istanza di default del loro utente; Libri e Fitness si comportano
  come prima per un utente singolo.
- `bun run typecheck && bun test && bun run gate:fourth-app` verdi.

## Risks

- 14 tabelle fitness e le loro giunzioni: il refactor è meccanico ma va fatto per intero (niente
  doppio binario).
- I join con tabelle di altri plugin (bridge in sola lettura) vanno ripensati in chiave istanza.
