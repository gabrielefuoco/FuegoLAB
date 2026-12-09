# Mappa — Personal OS multi-agente (Libri · Fitness · Dieta · CLI)

`wayfinder:map` · aperta 2026-12-08 · convenzioni in [TRACKER.md](TRACKER.md) · frontiera:
`bash .scratch/wayfinder/frontier.sh`

## Destination

Il backend della piattaforma è **in funzione sul mate**: un container con login multi-utente e invito,
tre agenti Pi (`librarian`, `gym-coach`, `dietitian`) con i loro tool, HITL Propose & Commit
persistente, app Libri e Fitness usabili via API, CLI per agenti esterni — **con una suite di test che
dimostra isolamento per utente, protocollo SSE e commit HITL**. La UI React arriva dopo, sopra lo stesso
Core, senza riscriverlo.

## Notes

- **Dominio**: personal OS self-hosted. Multi-utente, SQLite + Drizzle, Bun + Hono, Pi SDK, Better Auth.
- **Fonte primaria**: `docs/source/transcript.txt` (108 pagine, codice incluso), indicizzata per riga in
  `docs/source/INDEX.md`. La spec normalizzata sta in `docs/spec/`.
- **Leggi prima di lavorare**: `docs/spec/00-overview.md`, poi il capitolo pertinente di `docs/spec/`,
  poi `docs/spec/90-gaps.md` — il transcript contiene difetti noti: non copiarli.
- **Skill da consultare**: `subagent-orchestration` (deleghe), `backup-drive` (backup del volume sul
  mate), `matebook` (accesso e deploy sul server), `tdd` (ticket di test), `grilling` (ticket HITL),
  `diagnosing-bugs` (quando qualcosa non torna).
- **Il primo ciclo (M0) consegna backend + API testate**: nessuna riga di React in M0. Non aprire
  ticket di UI finché M0 non è chiuso.
- **Esecuzione ammessa dentro la mappa**: i ticket `task` producono codice, non solo decisioni. Questo
  è l'override esplicito al default «plan, don't do».
- **Verifica prima di credere**: ogni chiamata a Pi SDK e a Better Auth nel transcript è marcata
  «da verificare». Il ticket *Superficie API di Pi SDK* esiste per questo e blocca il Core.
- **Review incrociate del piano**: due revisori indipendenti hanno letto spec e ticket il 2026-12-08
  (`docs/reviews/`). Tutti i rilievi sono stati incorporati: i difetti nuovi sono in
  `docs/spec/90-gaps.md` da G-32 a G-50, e le correzioni sono scritte nei ticket interessati sotto
  «Note dalla review». Due buchi sono diventati ticket: *Autenticazione della CLI quando il container è
  remoto* e *Profilo fitness dell'utente e catalogo esercizi iniziale*.
- **I difetti citati in questo repo sono già stati pagati una volta**: leggerli prima di scrivere codice
  costa cinque minuti, scoprirli in produzione costa un giorno.
- **Un ticket per sessione**, tranne i `research`. Claim in `assignee:` prima di iniziare.
- **Convenzione riferimenti**: cita sempre `transcript.txt:<riga>` o `docs/spec/<file>.md#sezione`.

## Decisions so far

- [Scope della mappa](tickets/001-scope-della-mappa.md) — tutto: Libri + Fitness/Dieta + CLI, backend
  per primo, UI dopo.
- [Dove gira in produzione](tickets/002-dove-gira-in-produzione.md) — dev su questo PC, container sul
  mate dove girano già opengym/yaca/karakeep, HTTPS via Tailscale.
- [Ambiente di sviluppo](tickets/003-ambiente-di-sviluppo.md) — Bun nativo su Windows (1.4.5 installato
  in `~/bin`), niente WSL, Docker solo per il deploy.
- [Definizione di «fatto» del primo ciclo](tickets/004-definizione-di-fatto.md) — backend completo e
  API testate; la UI React è il ciclo successivo.
- [Superficie API reale di Pi SDK](tickets/005-ricerca-api-pi-sdk.md) — letta la v1.8.0 installata:
  `noTools: "all"` (non `true`), `systemPromptOverride` + `appendSystemPromptOverride` +
  `await reload()` (non `systemPrompt`), fine turno su `agent_settled` (non `message_end`), token da
  `getContextUsage()`. Dettaglio e tabella degli errori del transcript in `docs/research/pi-sdk-api.md`.
- [Nome e identità del progetto](tickets/010-grilling-nome-e-identita.md) — `personal-os`, scope
  `@personal-os/*`, container e `/srv/personal-os`, CLI `pos`.
- [Forma del deploy sul mate](tickets/011-grilling-forma-del-deploy.md) — tailnet su `:8444`, porta
  interna 3000; **credenziali solo via `OPENCODE_API_KEY`**, nessun `pi-config` nel volume; provider e
  modello pinnati in codice con `ModelRuntime.getModel()` e fail-fast (env `PI_PROVIDER`/`PI_MODEL`
  **non** funzionano nell'SDK, e senza modello esplicito si finisce su `google/gemini`).
- [Politica di modelli, sessioni e token](tickets/013-grilling-politica-modelli-sessioni.md) — secondo
  messaggio = **`steer()`** nel run corrente, un run = un `turnId`; compaction disattivata; timeout di
  turno 90 s; pool LRU 20 sessioni; `thinkingLevel: low`.
- [Contratti di integrità dei dati](tickets/014-grilling-integrita-dati.md) — `timestamp_ms` ovunque +
  ordinamento normalizzato a testo; **`dedupe_key` con indice univoco** contro i libri duplicati;
  copertine con magic bytes/limiti/allowlist; I/O fuori dalla transazione; `pending_actions` senza
  scadenza.
- [Strategia di test](tickets/012-strategia-di-test.md) — interfaccia `AgentSessionLike` + finto
  deterministico, più **un** smoke reale fuori dalla suite; 11 invarianti con un test ciascuna; e2e
  `curl` contro il container sul mate come condizione di chiusura di M0.

## Not yet specified

<!-- in scope, ma non ancora abbastanza nitido per diventare un ticket -->

- **Modello di permessi cross-space** (dieta ↔ palestra): quali tool read-only, e cosa succede quando
  l'utente non ha ancora un profilo fitness. Diventa concreto dopo lo schema di dominio Fitness.
- **Onboarding nutrizionale**: il questionario (passi, lavoro, allenamenti) e la conversazione che
  porta al primo piano. È un flusso HITL, non un form: va progettato quando il dietEngine esiste.
- **Ricerca e stagionalità alimenti**: come si interroga `foods` in italiano, come si segnala «di
  stagione», come si gestisce l'assenza di un alimento.
- **Soglie di deload e ACWR**: i numeri del transcript (1.35, ±1.5%) sono un punto di partenza; con
  dati reali andranno tarati. Serve una regola di dati minimi.
- **Autenticazione della CLI** quando il container è remoto: SQLite diretta o HTTP con token utente.
- **Gestione account**: rotazione dell'invito, reset password, cancellazione utente e dei suoi file
  (JSONL, copertine) — oggi nessun endpoint.
- **Ciclo di vita delle chat**: pulizia dei `pending_actions` vecchi, archiviazione automatica,
  esportazione.
- **Backup e ripristino verificati**: il timer esiste (skill `backup-drive`) ma un restore di prova
  non è mai stato fatto.
- **Quirks PWA iOS**: cookie in modalità standalone, safe-area, 100dvh con tastiera. Si affrontano
  quando c'è la UI.

## Out of scope

<!-- deciso fuori dalla destinazione: non ritorna, non si riapre -->

- **Offline-first in palestra** (IndexedDB + outbox + sync): escluso esplicitamente dall'utente. Senza
  rete il log non funziona, si rimanda.
- **Turso / LibSQL, Postgres, Supabase, Firebase**: si resta sull'Opzione A (SQLite locale). Drizzle
  tiene aperta la porta, ma non è un ticket di questa mappa.
- **App native Kotlin/Flutter**: la PWA basta.
- **MCP server** e integrazioni con agenti esterni via protocollo: solo CLI.
- **Notifiche push** e promemoria.
- **Multilingua**: italiano nella copy, inglese nei metadati dei libri, punto.
