Sei un ingegnere backend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun è nel PATH (`bun --version` → 1.4.5).

OBIETTIVO
Il server parte, un utente si registra solo con invito, ogni `/api/*` risolve il `userId` dal cookie.
Chiude il ticket `017` in `.scratch/wayfinder/tickets/017-auth-middleware-entrypoint.md`.

PERIMETRO — importante, lavori in parallelo con un altro agente
Tuoi: `server/src/core/auth/*`, `server/src/index.ts`, `server/src/core/http/*` (errori e rate limit se
li vuoi isolare), e i due **stub** `server/src/core/chat/routes.ts` e `server/src/core/hitl/routes.ts`.
Non tuo: `core/pi/*` (ticket 018, in corso ora), `core/hitl/routes.ts` **contenuto** (ticket 020),
`core/db/*` (già fatto), `apps/*`. Se un file non è tuo, non toccarlo.

I due stub sono obbligatori e servono a evitare una dipendenza circolare: `index.ts` deve importare
`chatRoutes` e `hitlRoutes` e montarli, ma i loro contenuti arriveranno nei ticket 019 e 020. Creali così:

```ts
// core/chat/routes.ts  — implementazione nel ticket 019
import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
export const chatRoutes = new Hono<AppEnv>();
```

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/017-auth-middleware-entrypoint.md` — comprese le sezioni in fondo.
2. `docs/research/better-auth.md` — **è la verità**, non il transcript. Contiene la configurazione
   esatta di `auth.ts`, lo schema del gate d'invito e le opzioni cookie. Leggila tutta.
3. `docs/spec/01-core-backend.md` — sezioni *Auth*, *Endpoint REST*, e la mappa degli errori.
4. `docs/spec/06-deploy.md` — variabili, `/api/health`, `idleTimeout`, static + SPA fallback.
5. `server/src/core/env.ts` (già scritto): usa **quello**, non `process.env` sparso.

LAVORO
1. `core/auth/types.ts`: `AppEnv` con `Variables: { user: SessionUser }`.
2. `core/auth/auth.ts`: `betterAuth` con
   - `database: drizzleAdapter(db, { provider: "sqlite", schema })`,
   - `secret`, `baseURL`, `trustedOrigins` da `env`,
   - `emailAndPassword: { enabled: true, minPasswordLength: 8 }`,
   - `session: { expiresIn: 30 giorni, updateAge: 1 giorno }`,
   - `advanced: { useSecureCookies: baseURL.startsWith("https://") }`,
   - `user.additionalFields.accentColor`,
   - **gate d'invito in `databaseHooks.user.create.before`** che legge `SIGNUP_MODE` e l'header
     `x-invite-code`, e lancia `new APIError("FORBIDDEN", { message })` — **non** `return false`
     (produrrebbe un `400` generico). Confronto del codice in **tempo costante** (es. `timingSafeEqual`
     su hash di lunghezza fissa), non `===`.
3. `core/auth/middleware.ts`: `requireAuth` che fa `auth.api.getSession({ headers })`, `401
   { code: "UNAUTHENTICATED" }` se assente, altrimenti `c.set("user", session.user)`.
4. Errori: un `errorHandler` Hono e una tassonomia (`UNAUTHENTICATED`, `NOT_FOUND`, `CHAT_BUSY`,
   `RATE_LIMITED`, `VALIDATION`, `AGENT_ERROR`, `INTERNAL`) mappata su status HTTP. In produzione mai
   stack trace nella risposta; sempre `{ code, message, requestId }`.
5. Log: una riga JSON per richiesta con `requestId`, `method`, `path`, `status`, `ms`, e `userId` se
   noto. **Mai** il contenuto dei messaggi o i segreti.
6. Rate limit semplice per `userId` sull'endpoint dei messaggi (token bucket in memoria: es. 10 messaggi
   al minuto, burst 3). Superato → `429 RATE_LIMITED`. Documenta i numeri nel report.
7. `server/src/index.ts`:
   - `GET /api/health` **fuori** dall'auth, prima di tutto;
   - `/api/auth/*` → `auth.handler(c.req.raw)`;
   - un sotto-router `/api` con `requireAuth` che monta `chatRoutes`, `hitlRoutes` e
     `getBackendApp(id).mountRoutes(api)` iterando su `backendApps` (oggi vuoto, va bene);
   - static dalla directory `PUBLIC_DIR` se esiste, poi fallback SPA su `index.html` che **non**
     intercetta `/api/*`;
   - graceful shutdown su `SIGINT`/`SIGTERM` → `piSessionHost.disposeAll()` (importalo: esiste già?
     se non esiste ancora, importalo comunque e lascia un `// TODO(ticket 018)` solo se il file manca);
   - `export default { port, fetch: app.fetch, idleTimeout: 120 }` — il `idleTimeout` è obbligatorio.
8. Cap sulla lunghezza del messaggio in ingresso (es. 8.000 caratteri) → `413 VALIDATION`.

VERIFICA (con `curl`, server acceso con `bun run dev:server`)
- `GET /api/health` → `200` senza cookie.
- `GET /api/books` senza cookie → `401` con `{ code: "UNAUTHENTICATED" }`.
- `POST /api/auth/sign-up/email` senza `x-invite-code` → `403`; con il codice giusto → `200` + `Set-Cookie`
  (documenta se ha il prefisso `__Secure-`, e in che caso).
- una richiesta con `X-Forwarded-Proto: https` e `BETTER_AUTH_URL` https → cookie `Secure`.
- una richiesta a una rotta inesistente sotto `/api` → `404` JSON, non HTML.
- con `SIGNUP_MODE=closed` la registrazione è `403`.
- log: una riga JSON per richiesta, senza contenuti dei messaggi.

OUTPUT
`docs/research/auth-report.md` (max ~60 righe): cosa hai implementato, la trascrizione dei `curl` di
verifica con gli status, i numeri del rate limit, e come si avvia il server in locale.
Ultima riga: `REPORT: auth — <una riga con l'esito>`, poi stampa a schermo solo quella riga.
