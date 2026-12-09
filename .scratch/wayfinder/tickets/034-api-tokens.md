---
id: 034
title: "Token API per la CLI: schema, endpoint, revoca"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: []
milestone: M2
created: 2026-12-09
closed: 2026-12-09
---

## Question

La CLI ha scelto l'autenticazione **HTTP con token per utente**. L'infrastruttura non esiste: serve prima
della CLI. Blocca il ticket *CLI per agenti AI*.

## Material

- La Resolution del ticket *Autenticazione della CLI quando il container è remoto* (`032`): forma della
  tabella, scope, revoca.
- `docs/spec/01-core-backend.md` §Auth (e il middleware `requireAuth` già implementato, che risolve
  `userId` da `auth.api.getSession`).
- `docs/research/better-auth.md` — per capire cosa Better Auth offre già e cosa va invece aggiunto a mano
  (non ha token API nativi nella configurazione core).

## Lavoro

1. Tabella `api_tokens` nel Core con migration: `id`, `userId→user (cascade)`, `name`, `tokenHash`
   (SHA-256, con indice univoco), `scopes` (JSON `["read"]` o `["read","write"]`), `lastUsedAt`,
   `expiresAt`, `revokedAt`, `createdAt`.
2. Generazione: token casuale ≥ 32 byte, mostrato **una sola volta** nella risposta di creazione; il DB
   conserva solo l'hash. Prefisso leggibile (`pos_`) per riconoscerlo nei log.
3. Endpoint autenticati **da sessione**: `POST /api/tokens {name, scopes, expiresInDays?}`,
   `GET /api/tokens` (senza hash né token), `DELETE /api/tokens/:id` (revoca).
4. Middleware: accanto al cookie, accetta `Authorization: Bearer pos_…`; verifica hash, `revokedAt`,
   `expiresAt`, aggiorna `lastUsedAt`, e applica il controllo di **scope** sulle rotte di scrittura
   (`POST/PATCH/DELETE` richiedono `write`; una richiesta `read` su una rotta di scrittura → `403`).
5. Confronto dell'hash in tempo costante; nessun token nei log (cercalo esplicitamente e dillo nel report).

## Done when

- creando un token, la risposta contiene il token una volta sola; una seconda `GET /api/tokens` non lo
  mostra.
- una richiesta con `Authorization: Bearer …` valido su `GET /api/books` → `200`; con token revocato →
  `401`; con token scaduto → `401`.
- con scope `read`, `POST /api/actions/:id/confirm` → `403`, mentre `GET` funziona.
- il token non compare in nessun log, e l'hash nel DB non è il token.
- `bun test` verde con test dedicati per: revoca, scadenza, scope, `lastUsedAt`.

## Risks

- Un token con scope `write` è equivalente alla password: la UI deve dirlo quando lo si crea.
- Senza indice univoco sull'hash, un token duplicato è impossibile da revocare in modo pulito.

## Resolution (verificato da me)

Tabella `api_tokens` con migration `0003_mushy_slayback.sql`; rotte `/api/tokens` **solo da sessione**
(un token non può creare altri token); middleware che accetta `Authorization: Bearer pos_…` accanto al
cookie.

Nel codice, non solo nel report: `randomBytes` + `createHash("sha256")` per il token, `timingSafeEqual`
per il confronto (`core/auth/tokens.ts`), prefisso `pos_` obbligatorio e header malformato rifiutato.
Scope `read`/`write` con `403 FORBIDDEN_SCOPE` sulle scritture.

Test aggiunti (7): creazione con token mostrato una sola volta, `GET` che non lo espone, revoca,
scadenza, scope, `lastUsedAt`, e nessuna occorrenza del token nei log.
