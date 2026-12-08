---
id: 003
title: "Ambiente di sviluppo"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: —
created: 2026-12-08
closed: 2026-12-08
---

## Question

Dove compiliamo? Bun non era installato su questa macchina (c'era Node 20).

## Resolution

**Bun nativo su Windows.**

Fatto durante il charting:

- `winget install Oven-sh.Bun` **fallisce** (`Hash not found for hardlink target`, portable package
  rotto) — non è una strada percorribile.
- Installazione manuale: zip `bun-windows-x64` 1.4.5 estratto in `~/bin/bun.exe`, che è già nel PATH.
  Verificato: `bun --version` → `1.4.5`.
- Node 20.19 resta presente ma non viene usato per il progetto.

Conseguenze:

- niente WSL, niente Docker per lo sviluppo: `bun run dev:server` + `bun run dev:web`.
- attenzione ai percorsi Windows nei file di configurazione (`drizzle.config.ts`, `migrate.ts` usano
  `import.meta.dir`, che funziona su entrambe le piattaforme — ma `DB_PATH` di default è
  `../data/app.db` relativo a `server/`, e su Windows va verificato).
- qualunque comportamento legato a `bun:sqlite`, segnali (`SIGTERM`) o permessi file va verificato
  **di nuovo nel container Linux** prima di considerarlo fatto.
