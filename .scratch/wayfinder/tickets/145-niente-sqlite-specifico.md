---
id: 145
title: "Niente SQLite-specifico fuori da core/db (guardia + soglie di uscita documentate)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H3
created: 2026-12-11
closed: 2026-12-11
---

## Question

Il senior raccomanda di restare su SQLite (con soglie oggettive per uscirne) e di rendere
economico un eventuale passaggio a Postgres. Oggi però ci sono specificità SQLite sparse:
`tdb.sqlite.exec(...)` nei test/service, `sql\`...\`` con dialetto SQLite nei service di dominio,
`PRAGMA` fuori da `core/db/`. Sono proprio queste a rendere costoso il passaggio.

In più le soglie di uscita (Q16 §1) non sono scritte da nessuna parte: senza numeri, "quando
serve Postgres" diventa un'opinione.

## Material

- Review senior: [Q16 — Quando (e come) uscire da SQLite](../../../docs/reviews/senior-2026-12-11/Q16-quando-e-come-uscire-da-sqlite.txt) §1 (tabella delle soglie: `SQLITE_BUSY`, p95 scrittura, dimensione DB,
  utenti concorrenti, durata migrazioni) e §2.4 (regola "mai SQLite-specifiche fuori da
  `core/db/` e dalle migrazioni")
- `server/src/core/db/*`, `plugins/*/server/*Service.ts` (query `sql\`\``), test che usano
  `sqlite.exec`
- Ticket *Metriche del Core* (le metriche che alimentano le soglie)

## Acceptance / Done when

- le soglie di Q16 §1 sono scritte in `docs/spec/` (zona sicura, guardia, uscita) e collegate a
  `GET /api/metrics`;
- una guardia automatica (test `bun test` o script) fallisce se compare `sqlite`/`PRAGMA`/
  `sqliteTable` fuori da `server/src/core/db/`, `plugins/*/server/schema.ts`, migrazioni e test;
- le eccezioni legittime (FTS5 del ticket 144, `VACUUM INTO` del backup) sono elencate in una
  allowlist esplicita e motivata;
- i service di dominio usano Drizzle (o un'interfaccia) senza dialetto SQLite nei punti in cui
  il passaggio a Postgres richiederebbe una riscrittura.

## Risks

- Una guardia troppo rigida blocca lavoro legittimo (es. test che creano DB temporanei):
  l'allowlist va per path, non per parole chiave.
- Le soglie cambiano con l'uso: vanno riviste, non scolpite.
- Non anticipare l'astrazione Postgres: la regola serve a non peggiorare, non a migrare ora.

## Resolution

Commit `b3611f1`, integrato in master il 2026-12-11. `docs/spec/09-soglie-sqlite.md` (soglie Q16 §1 + regola §2.4) e guardia `sqliteBoundary.test.ts`: 98 occorrenze iniziali tutte in allowlist, 0 violazioni; fallisce con `file:line` se il dialetto esce da `core/db`. 5 test.
