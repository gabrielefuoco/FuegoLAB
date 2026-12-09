---
id: 016
title: "Schema DB del Core, migration e tipi condivisi"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [006, 014, 015]
milestone: M0
created: 2026-12-08
closed: 2026-12-09
---

## Question

Lo schema di piattaforma esiste, si migra e usa **un solo tipo temporale**.

## Material

- schema definitivo proposto: `docs/source/transcript.txt:9306-9506`
- specifica: `docs/spec/01-core-backend.md` (sezione *Modello dati*)
- correzioni obbligatorie: `docs/spec/90-gaps.md` G-01, G-07

## Lavoro

1. `server/src/core/db/schema.ts`: 4 tabelle Better Auth (dallo schema generato nel ticket 006, non
   copiato a mano) + `relations` richieste + `user.accentColor`; poi `chat_sessions`, `chat_messages`,
   `pending_actions` con gli indici del transcript.
2. **`timestamp_ms` su ogni colonna temporale** (G-01). Nessuna `mode: "timestamp"` (secondi).
3. `session`/`account`/`verification`: aggiungere il `default` su `updatedAt` se il generatore non lo
   mette (G-07).
4. Tipi condivisi in `shared/src/`: `apps.ts` (`AgentMeta`, `ChatSummary`, `ChatMessageDto`,
   `AccentColor`, `AppId`), `hitl.ts` (`PendingAction`, `ConfirmActionRequest`, `BatchConfirmRequest`),
   `sse.ts` (`SseEvent`), `books.ts`. Vedi `transcript.txt:4534-5307`.
5. Generare la migration (`bun run db:generate`) e **committarla** in `server/drizzle/`.
6. `bun run db:migrate` su un DB nuovo: crea tutte le tabelle, indici e foreign key.

## Done when

`sqlite3 data/app.db ".schema"` mostra le 7 tabelle con gli indici attesi; `bun run db:migrate` su DB
vuoto è idempotente (rilanciarlo non fa nulla); `db:generate` a schema invariato non produce diff;
nessuna colonna temporale è in secondi.

## Risks

- Mischiare `timestamp` e `timestamp_ms` non dà errore: l'ordinamento sbaglia e basta. Va guardato
  colonna per colonna.
- Le `relations` di Better Auth sono facili da omettere e l'errore compare solo al login.

## Note dalla review (2026-12-08)

Il ticket 016 deve creare anche il **registry** (`core/registry/types.ts` e
`core/registry/index.ts`): è importato da 017, 018, 019, 020 e 021, ma nessun ticket lo produceva — era
un buco che avrebbe bloccato quattro ticket in parallelo.

Inoltre: lo schema `books` (ticket 021) richiede una seconda migration, quindi il passo `db:generate`
va ripetuto lì; e le `relations` di Better Auth vanno verificate contro lo schema generato (ticket 006),
non copiate dal transcript.

## Da `docs/research/better-auth.md` (2026-12-09)

- Lo schema Auth **non si scrive a mano**: si genera con `bun x --bun auth generate` in
  `server/src/core/db/auth-schema.ts`, e `schema.ts` fa `export * from "./auth-schema"`. Una sola
  generazione con `drizzle-kit`, mai `auth migrate`.
- **G-07 (updatedAt senza default) è un falso allarme**: Better Auth passa i timestamp e `$onUpdate`
  scatta anche su `db.insert()` diretto. Nessuna patch necessaria.
- `relations` servono solo se si abilita `advanced.database.joins: true`; con `joins` disattivato (default)
  non servono a runtime — ma se lo si abilita senza `relations` in `drizzle()`, `getSession` va in 500.
- `accentColor` è **nullable** nello schema generato: `text("accent_color").default("green")` senza
  `.notNull()`.
