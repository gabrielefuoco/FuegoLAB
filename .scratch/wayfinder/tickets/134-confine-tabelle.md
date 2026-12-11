---
id: 134
title: "Confine tabelle verificabile: scoped db + test sull'import graph"
label: wayfinder:task
status: open
assignee: null
blocked_by: [133]
milestone: H2
created: 2026-12-11
closed: null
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
