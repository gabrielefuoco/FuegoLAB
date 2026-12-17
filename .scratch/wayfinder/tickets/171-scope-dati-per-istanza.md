---
id: 171
title: "Scope dei dati per istanza: `instanceId` in ogni tabella, guardia, Libri e Fitness convertiti"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170]
milestone: M6
created: 2026-12-16
closed: 2026-12-17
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

## Resolution

Risolto il 2026-12-17 (slave pi, commit `55c8c24`): tutte le tabelle di Libri (1) e Fitness (13,
`workout_sets` eredita dal padre) hanno `instance_id` con FK `instances.id` cascade; migration Core
`0016_instance_scope` con backfill nelle istanze di default (`inst-books-<userId>`,
`inst-fitness-<userId>`), rebuild delle FK composite di ownership sui `instance_id`, trigger di
ownership/FTS soffiati, copertine spostate (`core/db/instanceCovers.ts`, `covers/<userId>` →
`covers/<instanceId>`); `ToolContext` e `HitlActionContext` portano `instanceId`;
`scopedDb.ts` rifiuta scritture senza istanza (insert/update/delete, controllo sulla AST
Drizzle) e lascia i join su tabelle proprie + `crossReadDeps`; service, tool, rotte, seed, CLI e
handler HITL di Libri/Fitness su `instanceId`; fixture `fourth-app` aggiornata.
**Rotte**: nuovo modulo `core/instances/request.ts` — `?instance=`/`?instanceId=` se si è
membri (`assertMember`, altrimenti **404**), altrimenti l'istanza di default dell'utente
(`ensureDefaultInstance`, idempotente); app senza istanza di default e senza parametro → 404.
Test: `instanceScopeMigration.test.ts` (backfill su tutte le tabelle, copertine, FK, idempotenza,
cascade), `request.test.ts`, `tableBoundary.test.ts`. Su master: `bun run typecheck && bun test &&
bun run gate:fourth-app` verdi (1081 pass, 8 skip, 0 fail).
