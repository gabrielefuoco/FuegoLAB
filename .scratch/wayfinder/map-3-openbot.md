# Mappa 3 — Motore persistente e automazione (lezioni da OpenBot)

`wayfinder:map` · aperta 2026-12-13 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `15x`

Nasce dallo studio di [github.com/nightly-labs/openbot](https://github.com/nightly-labs/openbot)
(~7k commit, stesso problema: un host di sessioni di agenti che devono lavorare senza un umano
davanti). Non è un piano di migrazione: è un **prelievo selettivo** di ciò che il loro codice ha già
pagato.

## Destination

FuegoLAB smette di essere "una chat con degli strumenti" e diventa **un host che accetta lavoro da
qualunque sorgente**: uno script sulla macchina, un cron, un webhook, un altro turno dello stesso
agente. Concretamente: un turno può essere **messo in coda** invece di essere rifiutato con `409`, un
processo esterno può parlare con un agente via HTTP su loopback, una **routine** può far lavorare un
agente a orario, e un agente può **chiudere il turno e chiedere di essere risvegliato** quando un
evento arriva. Il Core nel frattempo smette di sapere "come funziona Pi" e comincia a sapere "di cosa
ha bisogno un provider".

## Notes

- **Core ↔ plugin**: tutto ciò che questa mappa prende (coda dei turni, automazione HTTP su loopback,
  routine, waits/wake, astrazione del provider) è **servizio del Core** — nessun plugin lo
  reimplementa: lo chiama.
- **Fonte di riferimento**: clone sparse del repo OpenBot (la copia locale è in `/tmp/openbot-ref`,
  ma non è un reperto del prodotto: rigenerala con
  `git clone --depth 1 --filter=blob:none --no-checkout https://github.com/nightly-labs/openbot /tmp/openbot-ref && cd /tmp/openbot-ref && git sparse-checkout init --cone && git sparse-checkout set docs src/backend src/main src/preload packages/contracts && git checkout main`).
  Da lì leggono gli slave: `docs/architecture/*.md` per il *perché*, `src/backend/*` per il *come*.
- **Convenzione riferimenti**: ogni ticket ha una sezione `## Riferimenti OpenBot` con
  `docs/…md#sezione` (il documento è citabile a sé) e `src/backend/…ts` (dove vederlo scritto).
  Un riferimento senza file di origine non è verificato: le loro doc descrivono anche cose che
  esistono in tre posti diversi.
- **Cosa NON si prende da loro**: vedi *Out of scope*. La mappa studia un prodotto desktop/multi-tenant
  con Cloudflare, Electron e mobile; noi restiamo un Core Bun+Hono+SQLite self-hosted.
- **Ordine consigliato**: `151` (nessuna dipendenza, valore immediato e verifica empirica del bisogno)
  → `152` (il primato della coda) → `157` (prima che i contratti si espandano) → `153` → `154`.
  `155` e `156` sono trasversali: `155` prima di qualunque secondo provider, `156` quando un turno
  lascerà processi dietro.
- **Regola di lavoro**: ogni ticket deve restare valido *senza* OpenBot. Le loro scelte si citano come
  alternativa già provata, non come requisito: se una riga comincia con "perché OpenBot fa così",
  va riscritta come motivo nostro.
- Skill da consultare: `subagent-orchestration` (deleghe di ricerca), `grilling` per `154` (il ticket
  più ambiguo), `tdd` per `152` (la coda si scrive rosso-verde), `ponytail` per `157`.

## Decisions so far

- **Escluso l'handoff a budget di caratteri** (il loro "riparti dal contesto quando cambi provider o
  ruoti la sessione", 32k suddivisi in 4 bucket + `history_search`/`history_read`). Complesso e
  inutile finché abbiamo un provider solo e la compaction nativa di Pi fa il suo lavoro. Decisione
  dell'utente, 2026-12-13.
- **Escluso il mailbox agent-to-agent** (consegne, `expectsReply`, `interrupt_agent`, attese multiple).
  È la parte in cui `docs/architecture/agents.md` è più lunga e più sanguinosa: centinaia di righe di
  bug risolti. Non ci serve: i nostri agenti sono per dominio, non una squadra che si delega lavoro.
  Decisione dell'utente, 2026-12-13.
- **Escluso il thread per agente (side thread + branch)** per ora: cambia la forma del prodotto e il
  nostro caso d'uso (tre agenti specializzati che non devono elaborare in parallelo lo stesso dominio)
  non lo chiede. Sta in *Not yet specified* con una condizione di rientro.
- **Il local scripts API non introduce un token nuovo**: riusa `api_tokens` e l'autenticazione della
  CLI `fuego`. Il valore di OpenBot (file `url`/`token`/`headers`, 0600) resta come regola di
  sicurezza, non come meccanismo parallelo di identità.
- [Il debito rimasto](tickets/159-debito-rimasto.md) — **chiuso il 2026-12-16**: l'elenco chat è in
  React Query con mutazioni (`139df57`) e la pagina recente è separata dalle pagine vecchie (un
  refetch costa 1 richiesta, non 5); la voce sui processi nel container con `SANDBOX_MODE=agent`
  vive in [215](tickets/215-processi-container-per-agente.md) — **chiuso il 2026-12-17**
  (`1b0537d`).

## Not yet specified

<!-- vuota: nebbia chiusa il 2026-12-17, le voci sono in Out of scope -->

## Out of scope

- **Electron**: lo split `main`/`preload`/`renderer`, la firma, gli updater, il packaging. Noi siamo
  server + PWA.
- **Cloudflare / D1 / Stripe / Signal / WebRTC / marketplace / app mobile**: sono tre prodotti, non
  un'architettura. Nessuna delle loro feature multi-tenant entra qui.
- **`effect@4.0`** per i service workflow: restiamo su funzioni async con errori tipizzati.
- **Multi-provider come obiettivo**: `155` rende il seam esplicito, non aggiunge Claude Code. Un
  secondo runtime si apre come ticket quando serve, e allora `155` è la sua precondizione.
- **Copiare la loro forma documentale**: 190k caratteri in `providers.md` in cui il 70% è storia di
  bug specifici. Il contenuto è oro, la forma è debito.
- **Importazione automatica delle loro fixture/e2e**: i loro test presuppongono 13 CLI installate.

- **Nebbia chiusa il 2026-12-17** (deciso: queste voci non si fanno; restano qui per memoria).
- **Thread per agente (side thread) e branch**: un agente con una chat principale e N corsie di lavoro
  parallele, ognuna con sessione, coda e progresso propri; più "prova da qui", che duplica il
  transcript fino a un turno per tentare un'altra strada. **Condizione di rientro**: quando un agente
  deve continuare a rispondere mentre lavora su un job lungo, o quando serve provare due strade sulla
  stessa conversazione senza perderne una. Costo alto: schema `chat_sessions`, route, UI a tab.
- **Tool `history_search` / `history_read`** (i due tool "deferred" che restano utili anche senza
  handoff): l'agente cerca da solo nelle proprie conversazioni passate, senza chiamate al modello di
  ricerca e senza gonfiare il contesto. Da valutare come ticket a sé quando esiste più di una chat per
  agente (oggi ce n'è più d'una solo se l'utente la crea: verificare se basta).
- **Review della memoria in background**: un turno economico, senza tool, che a ogni N turni propone
  `add`/`update`/`forget` sulle memorie dell'agente. Noi non abbiamo un sistema di memorie: prima
  quello, poi la review.
- **Standard Agent Skills (agentskills.io)**: le loro skill vivono in `<workspace>/.agents/skills/<nome>/SKILL.md`
  e ogni CLI le legge dalla propria cartella. Noi abbiamo `workspace/skills.ts` e `SKILL.md` già
  scritti: manca la decisione se adottare la spec (frontmatter, discovery multi-cartella) o restare
  sulla nostra forma.
- **Nota di ripresa dopo un restart** (`SESSION_RELOAD_NOTE`): quando una sessione riprende dopo che il
  server è ripartito, dire all'agente che *nessun* server è ripartito, così non annuncia ai suoi
  strumenti una perdita che non c'è. Piccolo, si aggancia a `156` se questo si apre.
