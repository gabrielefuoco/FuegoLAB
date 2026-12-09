Sei un ingegnere che implementa lo schema dati. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Lo schema di piattaforma esiste, si migra, e i tipi condivisi sono in `shared/`. Chiude il ticket `016`
in `.scratch/wayfinder/tickets/016-schema-core.md`.

PERIMETRO
Solo schema + tipi + registry. **Non** scrivere `auth.ts` (ticket 017), **non** implementare route
(019/020), **non** scrivere `sessionHost` (018, che userà i tipi che scrivi tu). Se un file di 017/018/019
esiste come stub, lascialo stare.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/016-schema-core.md` — comprese le sezioni in fondo («Da docs/research/…»).
2. `docs/research/better-auth.md` — contiene la sezione **«Schema definitivo»** con il codice esatto,
   già generato dalla CLI ufficiale. **Copia quello**, non riscriverlo a memoria e non inventare campi.
3. `docs/spec/01-core-backend.md`, sezione *Modello dati di piattaforma* (le tre tabelle Core).
4. `docs/spec/02-books.md`, sezione *Schema* (tabella `books`, con `dedupeKey`).
5. `docs/source/transcript.txt` righe 9306-9506 solo per confronto.

LAVORO
1. `server/src/core/db/auth-schema.ts`: le 4 tabelle Better Auth + le `relations`, **identiche** a
   `docs/research/better-auth.md` (sono state generate da `auth generate`, non improvvisarle). Nota in
   testa al file: «generato con `bun x --bun auth generate`, rigenerabile quando esiste
   `core/auth/auth.ts` (ticket 017)».
2. `server/src/core/db/schema.ts`: `export * from "./auth-schema"` + le tre tabelle Core
   (`chat_sessions`, `chat_messages`, `pending_actions`) con indici e foreign key come in
   `docs/spec/01-core-backend.md`. **Ogni colonna temporale è `mode: "timestamp_ms"`** — nessuna
   eccezione, nessun `mode: "timestamp"`.
3. `server/src/apps/books/schema.ts`: tabella `books` con `dedupeKey` e i due indici univoci
   (`uq(userId, dedupeKey)` e `uq(userId, externalId)`), tutto `timestamp_ms`, `read_at` come `text`.
4. `shared/src/`: `apps.ts`, `hitl.ts`, `sse.ts`, `books.ts` — le interfacce del contratto, prendendo le
   forme da `docs/source/transcript.txt:4534-5307`. Aggiungi `export * from` in un `shared/src/index.ts`
   se serve al typecheck. **Niente `AppId` letterale**: usa `string` (vedi la decisione nel ticket 014).
5. `server/src/core/registry/types.ts` e `registry/index.ts`: `ToolContext`, `HitlHandler`,
   `BackendAgentDefinition`, `BackendAppDefinition`, `backendApps`, `getBackendApp`. Firma completa in
   `docs/spec/01-core-backend.md` §Registry. In `HitlHandler` includi i campi decisi nel ticket 014:
   `payloadSchema`, `resolveAssets?`, `cleanup?`. Registry **vuoto** (`backendApps: []`) con un commento.
6. Esegui `bun run db:generate` e **committa** la migration in `server/drizzle/`. Poi `bun run db:migrate`
   su un DB temporaneo (`DB_PATH=/tmp/schema-check.db`) e verifica.

VERIFICA
- `bun run typecheck` → exit 0.
- `sqlite3 /tmp/schema-check.db ".tables"` mostra 7 tabelle (user, session, account, verification,
  chat_sessions, chat_messages, pending_actions) **più** `books` e le tabelle di drizzle.
- `sqlite3 … ".schema books"` contiene `dedupe_key` e l'indice univoco.
- nessuna colonna temporale in secondi: controlla che i tipi generati siano `integer` e documenta in che
  unità sono (ms).
- `bun run db:migrate` rilanciato è idempotente.

OUTPUT
`docs/research/schema-report.md` (max ~50 righe): albero dei file, output di `.tables`, estratto di
`.schema books`, conferma dell'idempotenza, e l'elenco di ciò che è rimasto stub.
Ultima riga: `REPORT: schema — <una riga con l'esito>`, poi stampa a schermo solo quella riga.
