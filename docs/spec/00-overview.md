# 00 · Panoramica della piattaforma

## Cos'è

Una **FuegoLAB self-hosted**: una sola PWA installata sul telefono che all'apertura mostra un
**Launcher** con le app disponibili. Ogni app eredita dal Core chat multi-sessione, carosello HITL,
design system e autenticazione, e aggiunge solo: manifest, agenti Pi, viste di dominio e corpo delle
proprie card HITL.

Non è un'app di libri con due app aggiuntive: è **un motore** che istanzia agenti conversazionali con
tool ad hoc, sopra un Core che non va duplicato.

## Le app

| App        | `appId`   | Agenti                              | Bilanciamento chat/UI | Dominio                                        |
| ---------- | --------- | ----------------------------------- | --------------------- | ---------------------------------------------- |
| Libri      | `books`   | `librarian` (Libraio)               | 85% chat / 15% UI     | Registrare letture, voti 1–10, consigli         |
| Fitness    | `fitness` | `gym-coach`, `dietitian`            | 60% chat / 40% UI     | Palestra (1–10 RM, RPE, fatica) + dieta (macro) |
| CLI        | —         | —                                   | —                     | Interfaccia per agenti AI esterni sui domain service |

`diet` non è un'app separata: è un **agente** dentro `fitness`, perché dieta e palestra leggono lo
stesso DB di dominio (peso, BF, deficit, volume di allenamento) tramite tool read-only incrociati.

## I due livelli

**Core** (`server/src/core/`, `web/src/core/`) — infrastruttura, una sola volta:

- Better Auth + inviti + `requireAuth` con iniezione del `userId` nella closure dei tool
- SQLite (Drizzle, WAL) con le tabelle di piattaforma: `chat_sessions`, `chat_messages`, `pending_actions`
- Pi session host: pool con TTL, mutex per chat, `turnRef` mutabile, isolamento su disco per utente
- Streaming SSE con mapping eventi Pi → eventi applicativi
- HITL engine: proposta in `pending_actions`, commit via dispatcher per `action_type`
- Design system Dark Flat, `ChatWorkspace`, `HitlCarousel`, `HistoryDrawer`, `ResponsiveSheet`, `Stepper`

**App** (`server/src/apps/<appId>/`, `web/src/apps/<appId>/`) — dichiarativa:

- schema Drizzle di dominio
- domain service in TypeScript puro (riusato da REST, dai tool Pi e dalla CLI)
- `createTools(ctx)` con i custom tool dell'agente
- `hitlHandlers` per confermare le azioni proposte
- system prompt
- manifest + viste + renderer delle card

Regola: **un'app ha scrittura esclusiva sui propri dati e può esporre soli tool read-only alle altre.**

Regola: **le feature essenziali e condivisibili stanno nel Core**, come servizi riusabili e
componibili (istanze, notifiche, artefatti, slave in background, accesso al web…); un plugin dichiara
solo ciò che è ad hoc per sé e resta leggero, veloce da scrivere e specializzato.

## Modello HITL: Propose & Commit

Vincolo tecnico di Pi SDK: una sessione attiva non accetta nuovi prompt finché il run non termina.
Un tool che resta appeso in attesa del tap dell'utente bloccherebbe la sessione (e al reload della PWA
si perderebbe tutto). Quindi:

1. I tool di scrittura **non toccano il DB di dominio**: inseriscono una riga in `pending_actions`
   (`status = pending`) e rispondono subito all'LLM «proposta creata, in attesa di conferma».
2. Il turno si chiude pulito; via SSE arrivano le card da mostrare.
3. L'utente conferma/modifica/scarta via REST (`POST /api/actions/:id/confirm`), su SQLite, quindi
   **nessuno stato si perde** al reload o alla perdita di rete.
4. Il commit esegue l'handler dell'app, salva `result_json` (usato dalla riga ricevuta in chat).

## Milestone

| # | Milestone | Contenuto                                                                    | Uscita verificabile                                     |
| - | --------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| M0 | Backend   | Core + Libri + test + container sul mate                                      | API testate, login, chat HITL via curl/`bun test`       |
| M1 | Web Libri | design system, Launcher, chat, HITL carousel, viste Libri, PWA installabile    | app usabile dal telefono                                |
| M2 | Fitness   | schema, motori, 16 tool, 2 agenti, viste, CLI                                 | stalli e macro calcolati e verificati da test            |

**Il primo ciclo consegna M0**: backend completo e API testate. La UI React arriva in M1.

## Decisioni già prese

| Tema            | Scelta                                                                 | Fonte                     |
| --------------- | ---------------------------------------------------------------------- | ------------------------- |
| Hosting dati    | Opzione A: tutto sul server personale, SQLite + Drizzle (niente Supabase/Turso ora) | transcript 538–600 |
| Deploy          | container Docker sul **mate**, sviluppo su questo PC                     | sessione corrente         |
| Utenti          | multi-user con Better Auth, registrazione protetta da invito             | transcript 601–716        |
| Chat            | chat multiple archiviabili, non una chat unica; niente compaction       | transcript 275–366        |
| Voto            | intero 1–10 con stepper, `null` ammesso; filtrabile                      | transcript 275–366        |
| Registrazione   | HITL Propose & Commit, mai scrittura diretta dell'agente                 | transcript 71–174         |
| UI              | PWA React + Tailwind v4, Dark Flat, accento selezionabile, Launcher       | transcript 601–1085       |
| Offline gym     | **escluso** esplicitamente                                               | transcript 601–716        |
| Metadati libri  | Google Books, italiano prima, fallback globale, copertine in locale       | transcript 71–174         |
| Metadati cibo   | base locale CREA/BDA + fallback OpenFoodFacts                            | transcript 367–537        |
| Logica numerica | sempre in TypeScript deterministico, mai calcolata dall'LLM               | transcript 7046–8100      |

## Ordine di lettura

1. `01-core-backend.md` — il motore
2. `02-books.md` — la prima app (banco di prova del Core)
3. `05-web.md` — il frontend del Core e delle app (M1)
4. `03-fitness.md` — la seconda app, due agenti, due motori
5. `04-cli.md` — l'interfaccia per agenti esterni
6. `06-deploy.md` — container, mate, Tailscale, backup
7. `90-gaps.md` — cosa manca o è sbagliato nel transcript, e dove viene risolto
