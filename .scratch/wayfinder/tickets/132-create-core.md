---
id: 132
title: "createCore(config): togliere gli effetti collaterali all'import"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

`env.ts` chiama `process.exit(1)` all'import, `db/client.ts` apre SQLite all'import,
`piSessionHost` è un singleton costruito all'import e `chatRoutes` è istanziato a livello
modulo. Non esiste un composition root: i test aggirano il problema con helper che risolvono
`DATA_DIR` da soli e con deps iniettate rotta per rotta. Aggiungere un test di integrazione
"vero" (o un comando CLI) oggi richiede di importare mezzo processo.

## Material

- Review senior: [Q2 — Composition root vs singleton](../../../docs/reviews/senior-2026-12-11/Q2-composition-root-vs-singleton.txt) (`parseEnvResult`, `openCoreDatabase`, `createCore(config)`, `main()`,
  shutdown)
- `server/src/core/env.ts`, `server/src/core/db/client.ts`, `server/src/index.ts`,
  `server/src/core/pi/sessionHost.ts`, `server/src/core/registry/index.ts`
- Test esistenti che iniettano `db`/`sessionHost`/`getApp` per rotta

## Acceptance / Done when

- `parseEnv(source): { ok: true; value: Env } | { ok: false; errors: string[] }`; nessun
  `process.exit` fuori da `main()`;
- `openCoreDatabase(config)` restituisce `{ db, sqlite, close() }` senza aprire file all'import;
- `createCore(config)` costruisce DB, auth, session host, registry e rotte e restituisce un
  oggetto con `app`, `shutdown()`, `metrics` (quando esiste);
- `index.ts` si riduce a: parse env → `createCore` → `Bun.serve` → handler di `SIGTERM`;
- i test possono costruire due core su DB temporanei diversi nello stesso processo;
- `bun run typecheck` e i 244 test restano verdi; `docker compose up` parte e `/api/health`
  risponde.

## Risks

- Toccare `env.ts` rompe ogni test che importa il modulo: prevedere un export compatibile
  (`env` valutato pigramente) o aggiornare gli import in un colpo solo.
- `createCore` non deve diventare un container DI: solo dipendenze esplicite, niente service
  locator.
- Il `disposeAll()` allo shutdown deve restare: è ciò che chiude i JSONL in modo pulito.

## Resolution

Commit `06e9c19`, integrato in master il 2026-12-11. `createCore(config)` come composition root: `parseEnv` Result, DB lazy, `index.ts` 152→64 righe, `applyGuardedMigrations` condivisa con `migrate.ts`, due core su DB distinti nei test. 7 test nuovi.
