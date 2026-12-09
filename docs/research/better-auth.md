# Superficie reale di Better Auth 1.x + Drizzle ORM (`bun:sqlite`)

Verificato con codice eseguito e `.d.mts`/`.mjs` su `better-auth@1.7.30`, `auth@1.7.30`, `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11`, `hono@5.0.0`, `bun@1.4.5` (in ambiente isolato `C:\tmp\ba-probe`). Chiude il ticket `006`.

## Transcript vs Realtà

| Punto | Il transcript scrive | La realtà verificata | Fonte / Verifica |
| --- | --- | --- | --- |
| **1. Import adapter & `schema`** | Doppio import (`drizzle-orm/bun-sqlite` vs `better-auth/adapters/drizzle`), `schema` obbligatorio | Esiste solo `better-auth/adapters/drizzle` (`drizzle-orm/bun-sqlite` esporta solo `drizzle` e `BunSQLiteDatabase`). `schema` è opzionale in TS (`schema?: Record<string, any>`) e a runtime usa `config.schema \|\| db._.fullSchema`; senza né l'uno né l'altro fallisce al primo uso con `SchemaMismatchError`. | `node_modules/better-auth/dist/adapters/drizzle-adapter/index.mjs`, `@better-auth/drizzle-adapter/dist/index.mjs:59-64`, `drizzle-orm/bun-sqlite/index.d.ts` |
| **2. CLI & schema generato** | `@better-auth/cli`; `createdAt`/`updatedAt` con `.default(sql...)`; `accentColor` `.notNull()` | `@better-auth/cli@1.4.22` è deprecato (tira `better-sqlite3`). La CLI di v1.7.30 è **`auth@1.7.30`** (`bun x --bun auth generate`). Genera **4 tabelle** (`user`, `session`, `account`, `verification` — quest'ultima **ha** `updatedAt`) + `userRelations`/`sessionRelations`/`accountRelations`; `accentColor` è **nullable** (`default("green")`, senza `.notNull()`); `createdAt`/`updatedAt` non hanno `.default(...)` SQL. | `bun info auth`, `auth generate`, `drizzle-kit generate` |
| **2b. `updatedAt` senza default (G-07)** | Rischio insert fallito con 500 | Con Better Auth + `drizzle-orm@0.45.4` l'INSERT **non fallisce**: Better Auth passa `createdAt`/`updatedAt`, e in Drizzle `$onUpdate(() => new Date())` popola `updatedAt` anche su `db.insert()` diretto senza `updatedAt`. Fallirebbe solo un `INSERT` SQL grezzo fuori da Drizzle. | `probe-runtime.ts` (Test 1 e Test 4: `signUpEmail`/`signInEmail` OK, raw `db.insert(session)` OK) |
| **2c. `relations` Drizzle** | «Richieste da `drizzleAdapter`» | Con il default (`joins: false`) **non servono** a runtime (`db.select()`). Con `advanced.database.joins: true`, se mancano le `relations` nello schema passato a `drizzle()`, `getSession` **va in crash 500** (`TypeError: relation.referencedTable` in `drizzle-orm/relations.js`). | `@better-auth/drizzle-adapter/dist/index.mjs:319-357`, `probe-client-joins.ts` |
| **3. `getSession({ headers })`** | `await auth.api.getSession({ headers: c.req.raw.headers })` → `session.user` | Firma corretta (`requireHeaders: true`). Restituisce `Promise<{ session: Session; user: User & AdditionalFields } \| null>`: `null` se cookie assente/scaduto/invalido, oggetto `{ session, user }` con `accentColor` tipizzato se valido. | `better-auth/dist/api/index.d.mts:237-293`, `probe-runtime.ts`, `probe-types.ts` |
| **4. Gate d'invito & rotte** | Middleware Hono `POST /api/auth/sign-up/*` + `x-invite-code` | `authClient.signUp.email(body, { headers })` invia davvero `x-invite-code`. Però `databaseHooks.user.create.before` è più sicuro perché intercetta **qualunque** creazione utente (anche future rotte plugin/OAuth), purché lanci `new APIError("FORBIDDEN", ...)` (tornare `false` genera `400 FAILED_TO_CREATE_USER`). | `better-auth/dist/api/index.mjs:115-149`, `db/with-hooks.mjs:10-24`, `probe-features.ts` |
| **5. `additionalFields` client** | `createAuthClient({ baseURL })` + cast `as Record<string, unknown>` | A runtime `updateUser({ accentColor })` funziona subito, ma in TypeScript **non compila** senza il plugin `inferAdditionalFields<typeof auth>()` (type-only: zero runtime del server nel bundle client). | `better-auth/dist/plugins/additional-fields/client.mjs`, `probe-types.ts` (`tsc --noEmit` exit 0) |
| **6. Cookie proxy TLS & sessione** | Non specificato per Tailscale | Con `baseURL: "https://..."` Better Auth imposta **automaticamente** prefisso `__Secure-` e attributo `Secure` (`HttpOnly; SameSite=Lax`) anche se Hono riceve HTTP su `127.0.0.1`. Sessione default: `expiresIn: 604800` (7g), `updateAge: 86400` (1g, sliding). | `better-auth/dist/cookies/index.mjs:23-49`, `context/create-context.mjs:147-150`, `probe-features.ts` |
| **7. Password & migrazioni** | `minPasswordLength: 8`; `schema.ts` tutto insieme | Usa `node:crypto` `scrypt` (`N=16384, r=16, p=1, dkLen=64`, formato `saltHex:hashHex` 161 char), pienamente compatibile con Bun 1.4.5. Per evitare conflitti tra CLI Better Auth e `drizzle-kit`: file `auth-schema.ts` separato + re-export in `schema.ts`. | `@better-auth/utils/dist/password.node.mjs`, `probe-runtime.ts`, `drizzle-combined.config.ts` |

## Schema definitivo (`server/src/core/db/auth-schema.ts`)

Comando eseguito (con `auth@1.7.30`; il flag `--bun` evita il fallback a Node 20 su Windows):
```bash
bun x --bun auth generate --config ./server/src/core/auth/auth.ts --output ./server/src/core/db/auth-schema.ts -y
```

```ts
import { relations } from "drizzle-orm";
import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).default(false).notNull(),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).$onUpdate(() => new Date()).notNull(),
  accentColor: text("accent_color").default("green"),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).$onUpdate(() => new Date()).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).$onUpdate(() => new Date()).notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).$onUpdate(() => new Date()).notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const userRelations = relations(user, ({ many }) => ({ sessions: many(session), accounts: many(account) }));
export const sessionRelations = relations(session, ({ one }) => ({ user: one(user, { fields: [session.userId], references: [user.id] }) }));
export const accountRelations = relations(account, ({ one }) => ({ user: one(user, { fields: [account.userId], references: [user.id] }) }));
```

**Convivenza con `drizzle-kit`:** `server/src/core/db/schema.ts` fa `export * from "./auth-schema";` e definisce le tabelle Core; `drizzle.config.ts` punta a `schema.ts` ed emette **tutte** le migration SQL (`drizzle-kit generate`). Rigenerare `auth-schema.ts` con `auth generate` non tocca le tabelle Core/App, e non si usa mai `auth migrate`.

## Configurazione di `auth.ts` e client React

```ts
import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "../db/client"; // drizzle(sqlite, { schema })
import * as schema from "../db/schema";

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL, // es. "https://mate.tailnet.ts.net" in prod, "http://localhost:5173" in dev
  trustedOrigins: (process.env.TRUSTED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  emailAndPassword: { enabled: true, minPasswordLength: 8 },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 }, // estesa a 30g (default 7g / refresh 1g)
  advanced: { useSecureCookies: process.env.BETTER_AUTH_URL?.startsWith("https://") ?? false },
  user: { additionalFields: { accentColor: { type: "string", required: false, defaultValue: "green" } } },
  databaseHooks: {
    user: {
      create: {
        before: async (u, ctx) => {
          const mode = (process.env.SIGNUP_MODE ?? "invite").toLowerCase();
          if (mode === "closed") throw new APIError("FORBIDDEN", { message: "Registrazioni disabilitate su questo server." });
          if (mode === "invite") {
            const expected = process.env.INVITE_CODE?.trim();
            const provided = ctx?.headers?.get("x-invite-code")?.trim();
            if (!expected || !provided || provided !== expected) {
              throw new APIError("FORBIDDEN", { message: "Codice invito non valido." });
            }
          }
          return { data: u };
        },
      },
    },
  },
});
export type SessionUser = typeof auth.$Infer.Session.user;
```

Client (`web/src/core/auth/AuthContext.tsx`): importare `type { auth }` dal server e passare `plugins: [inferAdditionalFields<typeof auth>()]` a `createAuthClient({ baseURL: window.location.origin, plugins: [...] })`. Così `authClient.updateUser({ accentColor })` e `useSession().data?.user.accentColor` sono tipizzati senza `as Record<string, unknown>`.

## Gate d'invito: scelta e rotte esposte

In configurazione core (senza plugin), `getEndpoints()` (`better-auth/dist/api/index.mjs:115-149`) espone: `POST /sign-up/email`, `POST /sign-in/email`, `POST /sign-in/social`, `GET/POST /callback/:id`, `GET /get-session`, `POST /sign-out`, `POST /update-user`, `POST /change-password`, `POST /change-email`, `POST /delete-user`, `GET /delete-user/callback`, `POST /reset-password`, `POST /request-password-reset`, `GET /reset-password/:token`, `POST /verify-password`, `POST /set-password`, `POST /send-verification-email`, `GET /verify-email`, `POST /update-session`, `GET /list-sessions`, `POST /revoke-session`, `POST /revoke-sessions`, `POST /revoke-other-sessions`, `GET /list-accounts`, `POST /link-social`, `POST /unlink-account`, `POST /refresh-token`, `POST /get-access-token`, `GET /account-info`, `GET /ok`, `GET /error`.
Le rotte capaci di **creare** un utente sono: `POST /api/auth/sign-up/email` e (solo se configurati `socialProviders`) `POST /api/auth/sign-in/social` (ramo `idToken`) e `GET/POST /api/auth/callback/:id`; in più ogni futuro plugin (`magicLink`, `emailOTP`, ecc.) aggiunge rotte proprie.

**Scelta: `databaseHooks.user.create.before` con `throw new APIError("FORBIDDEN", ...)`** (eventualmente affiancato da `emailAndPassword.disableSignUp: true` quando `SIGNUP_MODE=closed`). Motivo:
1. Passa dal singolo punto `createWithHooks(..., "user")` indipendentemente da path, trailing slash (`skipTrailingSlashes`), provider social o futuri plugin.
2. Riceve `ctx.headers` (verificato con `authClient.signUp.email(body, { headers: { "x-invite-code": ... } })` → risposta client `{ status: 403, message: "Codice invito non valido." }`).
3. Nota critica: non restituire `false` dall'hook (restituisce HTTP `400 FAILED_TO_CREATE_USER` generico), lanciare sempre `new APIError("FORBIDDEN", { message })`.

## Cookie dietro proxy TLS (Tailscale → Hono su `127.0.0.1`)

- Impostare `BETTER_AUTH_URL="https://<nodo>.<tailnet>.ts.net"`. Better Auth (`cookies/index.mjs:23`) attiva `__Secure-better-auth.session_token` + `Secure; HttpOnly; SameSite=Lax` automaticamente da `baseURL.startsWith("https://")` anche se la richiesta arriva a Hono in HTTP su `127.0.0.1` (verificato via `app.fetch`).
- Non serve `advanced.trustedProxyHeaders: true` se `baseURL` è statico (evita di fidarsi di `X-Forwarded-*` spoofabili). `getTrustedOrigins()` include automaticamente l'origin di `baseURL`; aggiungere in `TRUSTED_ORIGINS` solo eventuali origin extra (es. `http://localhost:5173` in dev).
- Evitare `useSecureCookies: true` fisso in dev HTTP (usare `BETTER_AUTH_URL?.startsWith("https://") ?? false`): `Secure` su `http://` rompe i browser restrittivi/IP LAN.
- Durata sessione: default `expiresIn = 604800`s (7 giorni) con rinnovo sliding ogni `updateAge = 86400`s (1 giorno) su `getSession`; per estendere a 30 giorni impostare `session: { expiresIn: 2592000, updateAge: 86400 }`.

## Cosa non è stato possibile verificare e perché

- Comportamento end-to-end dietro un vero demone `tailscale serve` e invio del cookie `__Secure-` da browser reali (Safari/Chrome): qui è stato verificato solo in locale via `app.fetch` su `127.0.0.1` e ispezione di `cookies/index.mjs` e `origin-check.mjs`.

REPORT: better-auth — La CLI ufficiale per v1.7.30 è `auth` (`bun x --bun auth generate`, non `@better-auth/cli` deprecato); serve `inferAdditionalFields<typeof auth>()` sul client TS, `databaseHooks.user.create.before` (+ `APIError`) per il gate d'invito e `baseURL` `https://` per emettere cookie `__Secure-` dietro Tailscale.
