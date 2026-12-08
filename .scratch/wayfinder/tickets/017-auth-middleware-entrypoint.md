---
id: 017
title: "Auth, gate d'invito, middleware e entrypoint Hono"
label: wayfinder:task
status: open
assignee: null
blocked_by: [006, 016]
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Un utente può registrarsi solo con invito, fare login, e ogni chiamata `/api/*` risolve il suo `userId`
dal cookie. Il server espone `/api/health` e regge SSE e SPA.

## Material

- `docs/source/transcript.txt:5311-5400` (`auth.ts`, `middleware.ts`)
- `docs/source/transcript.txt:6900-7045` (`server/src/index.ts`)
- `docs/spec/01-core-backend.md` (sezione *Auth*), `docs/spec/90-gaps.md` G-10, G-22, G-23

## Lavoro

1. `core/auth/auth.ts`: Better Auth con `drizzleAdapter`, `emailAndPassword`, `additionalFields`
   `accentColor`, `trustedOrigins`, `baseURL`, `secret` — tutti letti da `env.ts`.
2. `core/auth/middleware.ts`: `signupGate` (o l'alternativa scelta nel ticket 006, con il motivo in un
   commento) e `requireAuth` che fa `c.set("user", …)`. Tipizzare `AppEnv`.
3. `src/index.ts`: `/api/health` **fuori** dall'auth; `/api/auth/*` con il gate sul sign-up; un
   sotto-router `/api` con `requireAuth` che monta chat, hitl e le app; `serveStatic` + fallback SPA
   che **non** intercetta `/api/*`; `export default { port, fetch, idleTimeout: 120 }` (G-10).
4. Graceful shutdown: `SIGINT`/`SIGTERM` → dispose del pool Pi → exit.
5. Log strutturato minimo + `requestId` per richiesta (G-22); tassonomia errori (`UNAUTHENTICATED`,
   `NOT_FOUND`, `CHAT_BUSY`, `RATE_LIMITED`, `AGENT_ERROR`) e un `errorHandler` Hono che non fa mai
   trapelare stack trace in produzione.
6. Cap sulla lunghezza del prompt e rate limit semplice per `userId` (G-23).

## Done when

- `curl /api/health` → 200 senza cookie; `curl /api/books` senza cookie → 401.
- sign-up senza `x-invite-code` → 403 con `SIGNUP_MODE=invite`; con il codice → 200 e cookie `Secure`
  quando la richiesta arriva con `X-Forwarded-Proto: https`.
- refresh su `/books` in produzione restituisce `index.html`, non 404.
- un errore interno produce `{ code, message, requestId }` e una riga JSON nei log.

## Risks

- Il gate come middleware può essere aggirato se Better Auth espone altre rotte di sign-up: elencarle.
- `idleTimeout` dimenticato = SSE che muore a 10 s. È il bug più difficile da attribuire.

## Note dalla review (2026-12-08)

La review dell'architetto ha trovato una **dipendenza circolare**:
`index.ts` importa `chatRoutes` (019), `hitlRoutes` (020) e `backendApps` (021), ma 019 e 020 dipendono
da 017. Soluzione da adottare: 017 crea `chat/routes.ts` e `hitl/routes.ts` come **router vuoti** e li
monta; 019 e 020 riempiono i rispettivi file senza toccare `index.ts`.

Altri due punti da fissare nel ticket: la **mappa errore → status HTTP** (`UNAUTHENTICATED` 401,
`NOT_FOUND` 404, `CHAT_BUSY` 409, `RATE_LIMITED` 429, `AGENT_ERROR` 502) e i parametri del rate limit
(soglia, finestra, storage in memoria o su DB) — erano citati senza numeri.
