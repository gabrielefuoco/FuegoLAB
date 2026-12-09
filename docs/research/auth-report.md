# Auth, Middleware e Entrypoint Hono (`017`)

## Cosa è stato implementato
- `server/src/core/auth/types.ts`: `AppEnv` (`Variables: { user: SessionUser; requestId?: string }`).
- `server/src/core/auth/auth.ts`: `betterAuth` con `drizzleAdapter(db, { provider: "sqlite", schema })`, `env` (`secret`, `baseURL`, `trustedOrigins`), `emailAndPassword` (`minPasswordLength: 8`), `session` (`30g` / `1g`), `useSecureCookies: baseURL.startsWith("https://")`, `additionalFields.accentColor`, gate d'invito in `databaseHooks.user.create.before` con `APIError("FORBIDDEN")` e confronto SHA-256 + `timingSafeEqual`.
- `server/src/core/auth/middleware.ts`: `requireAuth` (`auth.api.getSession` -> `401 UNAUTHENTICATED` o `c.set("user", session.user)`).
- `server/src/core/http/errors.ts`: `AppError` + `errorHandler`/`notFoundHandler` (`UNAUTHENTICATED` 401, `NOT_FOUND` 404, `CHAT_BUSY` 409, `RATE_LIMITED` 429, `VALIDATION` 400/413, `AGENT_ERROR` 502, `INTERNAL` 500; risposta `{ code, message, requestId }`, zero stack trace HTTP).
- `server/src/core/http/logger.ts`: log JSON per richiesta (`ts`, `requestId`, `method`, `path`, `status`, `ms`, `userId` se autenticato), mai body/segreti.
- `server/src/core/http/rateLimit.ts`: token bucket in memoria per `userId` su `POST /api/chats/:chatId/messages` (**burst `3`**, **refill `10` msg/min** -> `429 RATE_LIMITED` + `Retry-After`) e cap lunghezza testo (**`8000` caratteri** -> `413 VALIDATION`).
- `server/src/core/chat/routes.ts`, `server/src/core/hitl/routes.ts`: stub Hono`<AppEnv>` vuoti (ticket 019/020).
- `server/src/index.ts`: migration all'avvio, `/api/health`, `/api/auth/*`, sub-router `/api` protetto da `requireAuth` (chat, hitl, `backendApps`, catch-all `404` JSON), static + SPA fallback da `PUBLIC_DIR` (esclude `/api/*`), shutdown `SIGINT`/`SIGTERM` (chiude DB e `piSessionHost.disposeAll()` quando esportato), `export default { port, fetch, idleTimeout: 120 }`.

## Verifica `curl` (`bun run dev:server`)
- `GET /api/health` (no cookie) → `200` `{"ok":true}`
- `GET /api/books` (no cookie) → `401` `{"code":"UNAUTHENTICATED","message":"Autenticazione richiesta","requestId":"..."}`
- `POST /api/auth/sign-up/email` senza `x-invite-code` → `403` `{"message":"Codice invito non valido."}`
- `POST /api/auth/sign-up/email` con `x-invite-code` errato → `403` `{"message":"Codice invito non valido."}`
- `POST /api/auth/sign-up/email` con `x-invite-code` valido (`BETTER_AUTH_URL=http://127.0.0.1:3456`) → `200`, `set-cookie: better-auth.session_token=...; Max-Age=2592000; HttpOnly; SameSite=Lax` (**senza** prefisso `__Secure-` perché `baseURL` è `http://`).
- `POST /api/auth/sign-up/email` con `BETTER_AUTH_URL=https://mate.hyena-alphard.ts.net:8444` + `X-Forwarded-Proto: https` → `200`, `set-cookie: __Secure-better-auth.session_token=...; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax` (prefisso `__Secure-` e attributo `Secure` attivi quando `BETTER_AUTH_URL` inizia con `https://`).
- `GET /api/books` e `GET /api/nonexistent` con cookie valido → `404` JSON `{"code":"NOT_FOUND",...}` (mai HTML) e `userId` nel log JSON.
- `GET /books` con `PUBLIC_DIR` valorizzato → `200` `text/html` (`index.html`).
- `POST /api/chats/c1/messages`: primi 3 `404` (stub), 4° → `429` `RATE_LIMITED`; testo 8001 char → `413` `VALIDATION`.
- `SIGNUP_MODE=closed` con invito valido → `403` `{"message":"Registrazioni disabilitate su questo server."}`.

## Avvio locale
Copiare `.env.example` in `.env` (in dev impostare `BETTER_AUTH_URL=http://127.0.0.1:3000` e `TRUSTED_ORIGINS=http://127.0.0.1:3000,http://localhost:5173`), poi eseguire `bun run dev:server` (o `bun run start`).

REPORT: auth — Server Hono avviato con Better Auth, invite gate constant-time, requireAuth, error/log JSON, rate limit (10/min burst 3), cap 8k char, SPA fallback e shutdown verificati via curl e typecheck.
