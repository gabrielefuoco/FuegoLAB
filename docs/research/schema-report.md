# Report Schema Core, Migration, Registry e Tipi Condivisi (`ticket 016`)

## Albero dei file (creati / aggiornati)
- `server/src/core/db/`: `auth-schema.ts` (4 tabelle Better Auth + 3 `relations`), `schema.ts` (re-export + `chat_sessions`, `chat_messages`, `pending_actions`)
- `server/src/apps/books/schema.ts`: tabella `books` con `dedupe_key`, `uq_books_user_dedupe`, `uq_books_user_external`
- `server/src/core/registry/`: `types.ts` (`ToolContext`, `HitlHandler`, `BackendAgentDefinition`, `BackendAppDefinition`), `index.ts` (`backendApps = []`, `getBackendApp`)
- `server/drizzle/`: `0000_medical_dragon_lord.sql`, `meta/{_journal.json,0000_snapshot.json}`
- `shared/src/`: `apps.ts` (`AppId = string`, `lastContextTokens: number | null`), `sse.ts` (`contextTokens: number | null`, `aborted?`), `hitl.ts`, `books.ts`, `index.ts`

## Tabelle su `/tmp/schema-check.db` (ispezionate via `bun:sqlite`)
`__drizzle_migrations, account, books, chat_messages, chat_sessions, pending_actions, session, user, verification`

## Estratto `.schema books`
```sql
CREATE TABLE `books` (
  ..., `dedupe_key` text NOT NULL, `status` text NOT NULL, `rating` integer,
  `notes` text, `read_at` text, `created_at` integer NOT NULL, `updated_at` integer NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `idx_books_user_read_order` ON `books` (`user_id`,`status`,`read_at`,`created_at`);
CREATE INDEX `idx_books_user_rating` ON `books` (`user_id`,`status`,`rating`);
CREATE UNIQUE INDEX `uq_books_user_dedupe` ON `books` (`user_id`,`dedupe_key`);
CREATE UNIQUE INDEX `uq_books_user_external` ON `books` (`user_id`,`external_id`);
```

## Verifiche
- `bun run typecheck`: exit 0 su tutti e 4 i workspace (`shared`, `server`, `web`, `cli`).
- Unità temporali: tutte le colonne timestamp in `auth-schema.ts`, `schema.ts` e `books/schema.ts` usano `mode: "timestamp_ms"` (generano `INTEGER` in millisecondi); `books.read_at` è `TEXT` ISO `YYYY-MM-DD`. Nessun `mode: "timestamp"`.
- Idempotenza: `bun run db:migrate` rilanciato due volte su `DB_PATH=/tmp/schema-check.db` completa con exit 0 senza errori; `bun run db:generate` successivo riporta `No schema changes, nothing to migrate`.

## Stub rimasti (`// TODO(ticket NN)`)
- `017`: `server/src/index.ts`, `server/src/core/auth/{auth.ts,middleware.ts}`
- `018`: `server/src/core/pi/{sessionHost.ts,paths.ts}`
- `019`: `server/src/core/chat/routes.ts`
- `020`: `server/src/core/hitl/routes.ts`
- `021`: `server/src/apps/books/index.ts`
- `027`: `cli/src/index.ts`
- `028`: `web/src/{main.tsx,App.tsx}`

REPORT: schema — 8 tabelle (Auth+Core+books) migrate idempotentemente con timestamp_ms, dedupe_key, registry vuoto, shared AppId=string e typecheck exit 0.
