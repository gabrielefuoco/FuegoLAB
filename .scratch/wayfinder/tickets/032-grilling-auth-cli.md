---
id: 032
title: "Autenticazione della CLI quando il container è remoto"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: M2
created: 2026-12-08
closed: 2026-12-09
---

## Question

Emerso dalla review del red team: `04-cli.md` rimanda a «un ticket di grilling» che non esisteva, e la
CLI è l'unica interfaccia che oggi non ha un modo di dire **chi** sta operando. Senza identità, i
domain service (che prendono `userId` come primo argomento) non hanno un chiamante legittimo.

Da decidere con la persona:

1. **SQLite diretta** — la CLI importa i service e apre il file DB. Semplice, ma gira solo dove c'è il
   file: sul mate, o su un volume montato. Nessuna identità: serve comunque un `--user <email|id>`.
2. **HTTP + token utente** — la CLI parla con l'API. Richiede un token API per utente, che oggi non
   esiste in Better Auth: si aggiunge una tabella `api_tokens` (hash, scopes, scadenza) o un plugin.
   Funziona da qualsiasi macchina, e riusa le stesse regole di autorizzazione dell'app.
3. **Ibrida** — SQLite quando il file è raggiungibile, HTTP altrimenti, stessa interfaccia.

Oltre alla scelta: la CLI deve poter **scrivere** (log di una serie, check-in) o solo leggere/stampare
comandi che l'app esegue? E va auditato chi ha scritto cosa?

## Material

- `docs/spec/04-cli.md` (decisione aperta, già scritta)
- `.scratch/wayfinder/tickets/027-cli.md` (implementazione, bloccata da questo ticket)
- review: `docs/reviews/2026-12-08-red-team.md` §1.5

## Done when

Una riga in *Decisions so far* con: strada scelta, come si identifica l'utente, dove si conservano i
token (se servono), quali scope esistono (read/write), e se le scritture vanno auditate.

## Risks

- Un token API con gli stessi poteri di una sessione browser trasforma il mate in un bersaglio
  interessante anche in caso di leak di un file di configurazione.
- La CLI che bypassa l'autorizzazione (scelta 1 senza `--user`) è una scorciatoia che rende l'isolamento
  multi-utente una formalità solo nell'interfaccia web.

## Resolution

**HTTP con token per utente.**

- Tabella `api_tokens`: `id`, `userId`, `name` (etichetta dell'agente/dispositivo), `tokenHash`
  (SHA-256, **mai** il token in chiaro), `scopes` (`read` | `write` come JSON), `lastUsedAt`,
  `expiresAt`, `revokedAt`.
- Endpoint Core: creazione (autenticata da sessione), lista, revoca; la CLI si autentica con
  `Authorization: Bearer <token>` e il middleware risolve `userId` dal token esattamente come fa dal
  cookie.
- La CLI non vede il DB: parla con l'API. Quindi l'isolamento multi-utente resta **una sola** regola,
  applicata in un solo posto.
- Un agente AI riceve un token con scope `read` se deve solo leggere metriche, e lo si revoca senza
  toccare la password dell'utente.
- `pos auth login` salva il token in `~/.config/pos/credentials.json` con permessi `600`.

Conseguenza: prima del ticket *CLI* serve l'infrastruttura dei token, che nessun ticket copriva.
