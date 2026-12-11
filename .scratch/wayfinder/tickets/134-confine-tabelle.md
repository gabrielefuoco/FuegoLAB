---
id: 134
title: "Confine tabelle verificabile: scoped db + test sull'import graph"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [133]
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

"Un'app scrive solo le sue tabelle" oggi è una convenzione: nulla impedisce a `booksService` di
importare lo schema fitness, e un `WHERE` dimenticato passa il typecheck. Con 3 app e 4 tabelle
di core il rischio è basso; con 6 app diventa una revisione manuale a ogni PR.

## Material

- Review senior: [Q13 — Il confine delle tabelle è verificabile?](../../../docs/reviews/senior-2026-12-11/Q13-il-confine-delle-tabelle-e-verificabile.txt) (`createScopedPluginDb`, guardia runtime su `insert/update/delete`,
  `Bun.Transpiler.scanImports` per l'import graph, test `tableBoundary.test.ts`)
- `server/src/core/registry/*`, `plugins/*/server/schema.ts`, `server/drizzle.config.ts`
- Ticket *defineBackendApp, registry generato e migrazioni per plugin*

## Acceptance / Done when

- `createScopedPluginDb(db, pluginId, allowedTables)` che avvolge `insert/update/delete` e
  lancia `TABLE_BOUNDARY_VIOLATION` su tabelle non dichiarate (le letture cross-plugin restano
  possibili solo se in `crossReadDeps`, e sono documentate);
- `defineBackendApp` passa lo scoped db ai service, non il `db` globale;
- test statico `tableBoundary.test.ts` che usa `Bun.Transpiler.scanImports` su ogni
  `plugins/<id>/server/**`: fallisce se un plugin importa lo schema di un altro plugin o tabelle
  core non consentite;
- test runtime: un service che prova a scrivere su una tabella altrui riceve l'errore, non un
  `SQLITE_CONSTRAINT`;
- nessuna modifica ai service di dominio oltre alla firma del db.

## Risks

- La guardia runtime costa su ogni scrittura: va tenuta a livello di factory, non per query.
- L'import graph può avere falsi positivi su import di tipo: escludere `import type` o
  permettere un'allowlist esplicita.
- Non trasformare il confine in un ORM: le query restano Drizzle.

## Resolution

Due strati, entrambi verificabili in `bun test`.

**Statico** — `server/src/core/registry/__tests__/tableBoundary.test.ts` scandisce
`plugins/<id>/server/**` con `Bun.Transpiler.scanImports` e fallisce se un plugin importa un
altro plugin (pacchetto o `@plugins/*`) o `@core/db/schema` fuori da `schema.ts`. `import type`
esclusi; allowlist esplicita per i seed CLI (`plugins/fitness/server/seed/exercisesCatalog.ts`,
che gira con `useLegacyDefaultDb`). Violazioni iniziali: nessuna (i plugin erano già disciplinati).

**Runtime** — `createScopedPluginDb(db, pluginId, { tables, readTables })`: un `Proxy`
sull'istanza Drizzle esistente che rifiuta `insert`/`update`/`delete` fuori dalle tabelle
dichiarate (anche dentro `db.transaction`) e le letture fuori da sé + `crossReadDeps`.
`TableBoundaryError` con `code: TABLE_BOUNDARY_VIOLATION`. Costo: un lookup su `Set` per
builder, zero per query.

**Wiring** — `generated.ts` ora produce `backendPluginSources` (coppie dichiarazione + factory):
`createCore` valida le dichiarazioni, risolve i `crossReadDeps` in nomi di tabella via
`tableOwners` e istanzia ogni plugin con lo scoped db (`registry/scope.ts`). I tre plugin
(books, files, fitness) sono convertiti; `files` non ha tabelle e ignora il db. Il fixture del
gate "quarta app" è stato riscritto con la stessa forma (`createNotesBackendApp({ db })`).

Test: 424 pass + 2 skip (415 prima: +8 in `tableBoundary.test.ts`, +1 in
`scopedPluginApp.test.ts`, dove l'app fitness vera gira dietro lo scoped db).
Residui: SQL grezzo e transazioni HITL (`withTx(tx)`, possedute dal core) non passano dalla
guardia; i service tengono `defaultDb` come fallback, quindi il confine vale quando l'app la
costruisce il core (sempre, in produzione e nei test che la montano).
