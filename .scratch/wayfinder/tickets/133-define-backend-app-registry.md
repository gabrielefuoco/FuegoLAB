---
id: 133
title: "defineBackendApp, registry generato e migrazioni per plugin"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [132]
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

Aggiungere un'app oggi richiede: un import statico in `server/src/core/registry/index.ts`, uno in
`web/src/apps/registry.ts`, una riga in `server/drizzle.config.ts` (schema glob) e la
generazione di **una** cartella di migrazioni che mescola core e domini. Non c'è discovery, non
c'è verifica, non c'è modo di aggiungere un plugin senza toccare il core.

La decisione *La cornice la rende il core: AppWorkspace e plugin come pacchetti npm* resta
valida: il confine deve restare **statico** (niente loader runtime), ma va reso dichiarativo e
generato.

## Material

- Review senior: [Q1 — Il confine del plugin regge?](../../../docs/reviews/senior-2026-12-11/Q1-il-confine-del-plugin-regge.txt) (`PluginCapabilities`, `defineBackendApp`, `createScopedPluginDb`,
  `scripts/gen-plugin-registry.ts`, migrazioni separate per plugin)
- `shared/src/plugin.ts`, `shared/src/pluginValidation.ts`,
  `server/src/core/registry/{index,types}.ts`, `web/src/apps/registry.ts`,
  `server/drizzle.config.ts`, `server/drizzle/`
- Ticket *La cornice la rende il core* (decisione: plugin = pacchetti npm, statici)

## Acceptance / Done when

- `PluginCapabilities { tablePrefix, routePrefix, crossReadDeps? }` obbligatorie e validate da
  `definePlugin` (id/route coerenti, prefisso tabelle non vuoto);
- `defineBackendApp({ id, capabilities, agents, hitlHandlers, mountRoutes })` con validazione
  all'avvio (agenti, handler, prefissi);
- `scripts/gen-plugin-registry.ts` genera i due registry (server e web) da un unico elenco
  (workspace `plugins/*`), così aggiungere un plugin = `bun add` + rigenerare; il file generato
  è committato e c'è un test che fallisce se è disallineato;
- migrazioni separate per plugin: `plugins/<id>/server/drizzle/` + un runner che applica in
  ordine core e plugin, con baseline per i DB esistenti;
- test "quarta app": un plugin `notes` minimale in un branch, `bun run plugins:gen &&
  bun run typecheck && bun test` passano **senza modificare** `server/src/core/` o
  `web/src/core/` (è il gate del senior, giorno 15).

## Risks

- La separazione delle migrazioni su un DB esistente è il punto delicato: serve una baseline che
  non ri-esegua le migrazioni già applicate.
- `tablePrefix` retroattivo sui plugin esistenti significa rinominare tabelle: da fare con
  rebuild e backup, oppure dichiarare il prefisso attuale come eccezione documentata.
- La generazione non deve introdurre un passo di build obbligatorio in dev: `bun --watch` deve
  continuare a funzionare.

## Resolution

Commit `7d8be31`, integrato il 2026-12-11. `PluginCapabilities` (tablePrefix/routePrefix/
crossReadDeps) validate da `definePlugin`; `defineBackendApp` con validazione di agenti, handler,
tabelle e rotte al mount; `scripts/gen-plugin-registry.ts` (`bun run plugins:gen`) genera i due
registry committati, con test di allineamento; `pluginMigrations.ts` con runner e baseline per i DB
esistenti; gate "quarta app" (`bun run gate:fourth-app`) verde senza toccare il core. 415 pass +
2 skip su master. Residui documentati: `bun add` nei due package, `drizzle.config.ts` tiene il glob
finché non si rigenera lo snapshot, i plugin storici non hanno ancora una cartella `drizzle/`
propria.
