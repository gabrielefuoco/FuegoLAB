Sei un ingegnere backend, attento alla sicurezza. Repo: `C:/Users/gabri/APP/multipiagent`.
Bun nel PATH (1.4.5).

OBIETTIVO
Esiste un modo per un agente AI esterno di chiamare l'API **come un utente**, senza la sua password e
revocabile. Chiude il ticket `034` in `.scratch/wayfinder/tickets/034-api-tokens.md`.

PERIMETRO — lavori in parallelo con un altro agente
Tuo: `server/src/core/auth/tokens.ts` (o simile), la rotta dei token, `core/auth/middleware.ts`,
`core/db/schema.ts` (solo per aggiungere la tabella `api_tokens`), la migration, e i test.
Non toccare `apps/fitness/*` (un altro agente ci sta lavorando **ora**), `apps/books/*`, `core/chat/*`,
`core/hitl/*`.
**Sei tu l'unico che genera migration in questo momento**: esegui `bun run db:generate` e committa.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/034-api-tokens.md` — la forma della tabella e i criteri di accettazione.
2. La Resolution del ticket `032` (`Autenticazione della CLI…`): perché i token e non l'accesso diretto.
3. `docs/research/auth-report.md` — com'è fatto `auth.ts`, il middleware, gli errori.
4. `server/src/core/auth/middleware.ts` e `server/src/core/auth/types.ts` — `AppEnv`, `requireAuth`.
5. `docs/spec/01-core-backend.md` §Auth e la mappa degli errori HTTP.

LAVORO
1. **Tabella `api_tokens`** in `core/db/schema.ts`: `id`, `userId→user (on delete cascade)`, `name`,
   `tokenHash` con **indice univoco**, `scopes` (JSON), `lastUsedAt`, `expiresAt`, `revokedAt`, `createdAt`
   (`timestamp_ms`). Migration generata e committata.
2. **Generazione**: token casuale ≥ 32 byte con prefisso `pos_`, restituito **una sola volta**; a DB solo
   l'hash SHA-256. Confronto dell'hash in **tempo costante**.
3. **Route** (autenticate da **sessione**, non da token — un token non deve poterne creare altri):
   `POST /api/tokens` `{name, scopes, expiresInDays?}` · `GET /api/tokens` (senza token né hash, con
   `lastUsedAt`) · `DELETE /api/tokens/:id` (revoca, filtrata per `userId`).
4. **Middleware**: oltre al cookie, accetta `Authorization: Bearer pos_…`. Verifica hash, `revokedAt`,
   `expiresAt`, aggiorna `lastUsedAt`, popola `c.user` come fa la sessione, e applica lo **scope**:
   una richiesta con solo `read` su `POST/PATCH/DELETE` → `403 FORBIDDEN_SCOPE`.
   Se l'header è presente ma il token è invalido → `401`, **non** fallback silenzioso al cookie.
5. **Mai il token nei log**: il logger registra `requestId`, rotta, `userId`, esito — mai l'header.

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → i 100 esistenti verdi, più i nuovi.
- test: creazione → la risposta contiene il token una volta; `GET /api/tokens` **non** lo contiene; l'hash
  nel DB **non** è il token.
- test: `GET /api/books` con `Bearer` valido → `200`; token revocato → `401`; token scaduto → `401`;
  header malformato → `401`.
- test: token con scope `read` su `POST /api/actions/:id/confirm` → `403`, mentre la GET funziona.
- test: `lastUsedAt` aggiornato dopo l'uso.
- test: un token dell'utente A non permette di leggere dati di B (la normalità, ma va dimostrata).
- grep nel codice e nei log: nessuna occorrenza del token in chiaro.

OUTPUT
`docs/research/api-tokens-report.md` (max ~50 righe): schema, forma del token, come si usa con `curl`, la
tabella dei test, e cosa deve fare la CLI (ticket 027) con questo.
Ultima riga: `REPORT: api-tokens — <una riga con l'esito>`, poi stampa solo quella.
