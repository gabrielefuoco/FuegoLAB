# API Tokens per agenti AI e CLI (`034`)

## Schema e Migration
- Tabella `api_tokens` in `server/src/core/db/schema.ts` (migration `server/drizzle/0003_mushy_slayback.sql`):
  - `id` (PK), `user_id` → `user.id` (`ON DELETE CASCADE`), `name`, `token_hash` (SHA-256 hex, `UNIQUE INDEX uq_api_tokens_hash`), `scopes` (JSON `["read"]` | `["read","write"]` | `["write"]`), `last_used_at`, `expires_at`, `revoked_at`, `created_at` (`timestamp_ms`).

## Forma del token e sicurezza
- Formato: `pos_` + 32 byte random `base64url` (47 char). Restituito **una sola volta** da `POST /api/tokens`.
- DB conserva solo `token_hash` (SHA-256 hex); verifica con `timingSafeEqual` (`constantTimeHashEqual`).
- `/api/tokens*` accetta **solo sessione cookie** (`403 FORBIDDEN` se chiamato con Bearer token).
- Middleware `createRequireAuth`: se `Authorization` è presente, valida `Bearer pos_…`, controlla `revokedAt`/`expiresAt`, aggiorna `lastUsedAt`, popola `c.user` e verifica scope (`GET/HEAD` → `read`, `POST/PUT/PATCH/DELETE` → `write`, altrimenti `403 FORBIDDEN_SCOPE`). Header malformato/invalido → `401` senza fallback al cookie.
- Audit log (`requestLogger`): registra `requestId`, `method`, `path`, `status`, `userId`; grep su `server/src` e test su log confermano zero occorrenze di token/header in chiaro.

## Uso con `curl`
```bash
# 1. Creazione (con cookie di sessione)
curl -s -b cookies.txt -X POST http://127.0.0.1:3000/api/tokens \
  -H 'content-type: application/json' -d '{"name":"cli","scopes":["read","write"],"expiresInDays":90}'
# 2. Uso su API / lista / revoca
curl -s -H 'Authorization: Bearer pos_...' http://127.0.0.1:3000/api/books
curl -s -b cookies.txt http://127.0.0.1:3000/api/tokens
curl -s -b cookies.txt -X DELETE http://127.0.0.1:3000/api/tokens/<id>
```

## Verifica (`bun run typecheck` exit 0 · `bun test` 107/107 verdi)
| Verifica (`server/src/core/auth/__tests__/tokens.test.ts`) | Esito |
| --- | --- |
| Creazione `pos_` una volta sola, `GET /api/tokens` senza segreti, solo SHA-256 + `UNIQUE` nel DB | PASS |
| Validazione input (`400`) e blocco Bearer su `POST/GET/DELETE /api/tokens` (`403 FORBIDDEN`) | PASS |
| `GET /api/books` Bearer valido (`200`), revocato/scaduto/malformato (`401`), no fallback cookie | PASS |
| Scope `read` su `POST /api/actions/:id/confirm` (`403 FORBIDDEN_SCOPE`), `GET` OK, `read+write` (`200`) | PASS |
| Aggiornamento deterministico di `lastUsedAt` dopo chiamata autenticata | PASS |
| Isolamento A/B su Bearer + revoca e `ON DELETE CASCADE` su utente | PASS |
| `constantTimeHashEqual` + cattura log `requestLogger`: zero token/header nei log, `userId` presente | PASS |

## Note per la CLI (ticket `027`)
- `pos auth login` chiede URL server + token `pos_…` (creato da sessione web) e lo salva in `~/.config/pos/credentials.json` (`0600`).
- Tutte le chiamate HTTP usano `Authorization: Bearer <token>`; su `401` segnalare token revocato/scaduto, su `403 FORBIDDEN_SCOPE` segnalare scope `write` mancante.

REPORT: api-tokens — Tabella api_tokens, migration 0003, rotte session-only /api/tokens, middleware Bearer/scope constant-time e 7 nuovi test verdi (107/107 totali, typecheck exit 0, 0 token nei log).
