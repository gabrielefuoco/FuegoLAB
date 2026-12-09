---
id: 006
title: "Better Auth 1.x su Drizzle SQLite: superficie reale"
label: wayfinder:research
status: open
assignee: "agy:006-better-auth"
blocked_by: []
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Come si configura Better Auth su Hono + Drizzle + `bun:sqlite` **davvero**, e quanto dello schema del
transcript è corretto?

Punti da verificare sul pacchetto installato:

1. `drizzleAdapter(db, { provider: "sqlite", schema })` — percorso di import corretto
   (`better-auth/adapters/drizzle` vs `drizzle-orm/bun-sqlite`), e se `schema` è obbligatorio.
2. **Schema generato**: le 4 tabelle (`user`, `session`, `account`, `verification`) corrispondono a
   quelle del transcript (`transcript.txt:9306-9506`)? In particolare: `session.updatedAt` e
   `account.updatedAt` hanno un **default** o solo `$onUpdate` (rischio insert fallito)?
   `verification` ha `updatedAt`? Servono davvero le `relations` per l'adapter?
   Comando ufficiale: `bunx @better-auth/cli generate --config …`.
3. `auth.api.getSession({ headers })` dentro un middleware Hono — è la firma giusta? Restituisce
   `{ session, user } | null`?
4. **Gate d'invito**: intercettare `POST /api/auth/sign-up/*` con un middleware Hono funziona, e
   `authClient.signUp.email(body, { headers })` passa davvero header custom alla richiesta?
   Alternativa più solida: `databaseHooks.user.create.before` lato server. Confrontare le due strade.
5. **`additionalFields`**: `accentColor` come campo utente; `authClient.updateUser({ accentColor })`
   lo accetta? Serve dichiararlo anche lato client con il plugin `inferAdditionalFields`?
6. **Cookie dietro proxy TLS**: quali opzioni (`advanced.useSecureCookies`, `trustedOrigins`,
   `baseURL`) servono perché il cookie sia `Secure` quando TLS termina su Tailscale e Hono vede HTTP
   da `127.0.0.1`? Quanto dura la sessione di default?
7. **Password**: `minPasswordLength`, hash usato, e se l'hash è compatibile con l'ambiente Bun.
8. Migrazioni: le tabelle Auth vanno generate da CLI o scritte a mano? Come convivono con
   `drizzle-kit generate` sul resto dello schema?

## Material

- `docs/spec/01-core-backend.md` (sezioni *Modello dati* e *Auth*)
- `docs/source/transcript.txt:9306-9506` (schema proposto), `:5311-5400` (auth + middleware),
  `:4534-5307` (`AuthContext` con `x-invite-code`)
- pacchetto `better-auth` installato + la sua documentazione

## Done when

`docs/research/better-auth.md` con: lo schema definitivo verificato (con il comando che l'ha
generato), la configurazione esatta di `auth.ts`, la strada scelta per il gate d'invito **con il
motivo**, e le opzioni cookie per il deploy dietro Tailscale.

## Risks

- Il gate d'invito fatto a middleware è aggirabile se Better Auth monta altre rotte di sign-up: va
  verificato l'elenco delle route esposte.
- Un `updatedAt` senza default rompe la registrazione, e l'errore arriva come 500 generico.
