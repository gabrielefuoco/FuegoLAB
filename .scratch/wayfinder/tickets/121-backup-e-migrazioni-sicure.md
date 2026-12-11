---
id: 121
title: "Backup completo e migrazioni che non uccidono il container all'avvio"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

Il review del senior (Q16, giorno 1) trova due buchi operativi che oggi non si vedono perché
non c'è ancora molto dentro:

1. `scripts/backup.sh` archivia `sessions/` e `covers/`, **non** `uploads/` né `workspaces/`:
   gli allegati e i file prodotti dagli agenti non sono nel backup. In più `sqlite3` non era
   installato sull'host del mate (lo dice `docs/research/deploy-report.md`).
2. Le migration girano sincrone all'avvio dentro `index.ts`, e l'`HEALTHCHECK` ha
   `--start-period=15s`: un rebuild lungo (backfill, `ALTER TABLE` con rebuild) può superare i
   15 s e far uccidere il container a metà migrazione.

## Material

- `scripts/backup.sh`, `scripts/personal-os-backup.service`, `scripts/personal-os-backup.timer`
- `Dockerfile` (`HEALTHCHECK --start-period=15s`), `server/src/core/db/migrate.ts`, `server/src/index.ts`
- `docs/research/deploy-report.md` (sqlite3 assente sull'host)
- Review senior: `docs/reviews/2026-12-11-senior-analisi-codice.pdf`, [Q16 — Quando (e come) uscire da SQLite](../../../docs/reviews/senior-2026-12-11/Q16-quando-e-come-uscire-da-sqlite.txt) §2.1–2.2

## Acceptance / Done when

- il backup include `uploads/` e `workspaces/`, escludendo `lib/`, `node_modules/`, `.cache/`,
  `.local/` (installazioni ricreabili), e **non** include `pi-home/` (contiene `auth.json`);
- `sqlite3` è verificato/installato sull'host e la procedura è scritta in `06-deploy.md`;
- prima di `migrate()` il core fa un backup solo se ci sono migration pendenti
  (`VACUUM INTO '/app/data/pre-migrate-<ts>.db'`), con spazio insufficiente gestito come errore
  esplicito e non come crash;
- `--start-period` portato a 45 s, e per le migration pesanti è documentato
  `docker compose run --rm personal-os bun run db:migrate` prima di `up -d`;
- restore provato su una copia (aprire il DB, contare righe di `books`, `workouts`,
  `attachments`) e il risultato scritto nel ticket.

## Risks

- Il backup raddoppia temporaneamente lo spazio occupato (`VACUUM INTO` + tar): su un disco
  pieno il fallimento deve essere rumoroso, non silenzioso.
- Escludere per pattern è pericoloso: un `lib/` dell'utente legittimo sparirebbe dal backup.
  Le esclusioni vanno elencate come *installazioni note*, non come "qualsiasi cartella".
- Non mettere mai `.env`, `pi-home/` o `app.db-wal` dentro l'archivio remoto.

## Resolution

Commit `47b3a2d`, integrato in master il 2026-12-11. `scripts/backup.sh` archivia `uploads/` e `workspaces/` (escluse le installazioni note), rifiuta `pi-home`/`.env`/`-wal`, richiede `sqlite3`; `VACUUM INTO` pre-migration solo con migration pendenti (estratto in `migrationGuard.ts`); `start-period` 45 s. 9 test.
