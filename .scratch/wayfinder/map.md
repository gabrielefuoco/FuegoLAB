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

- **Core ↔ plugin** (regola generale, `docs/spec/00-overview.md` §I due livelli): le feature
  essenziali e condivisibili stanno nel **Core** come servizi riusabili e componibili; il plugin
  dichiara solo ciò che è ad hoc per sé e resta leggero.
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
- [Banche dati alimentari](tickets/008-ricerca-banche-dati-alimentari.md) — **CREA** è primaria ma si
  importa via script (non si committa); seed committato da **USDA (CC0)**; OpenFoodFacts **solo per
  barcode**, perché la ricerca per nome è chiusa agli anonimi. Schema `foods` esteso con `prepState`,
  `densityGPerMl`, `displayUnit`, `fetchedAt`.
- [Motori Fitness](tickets/024-motori-fitness.md) — 13 tabelle, `gymEngine`/`dietEngine` puri. **NEAT**
  `steps · 0.00045 · kg` (+ base per tipo di lavoro); **ACWR** risponde `insufficient_data` senza ≥3
  sessioni, ≥1 serie in `[7,28)` e carico cronico ≥1 serie/settimana.
- [Seed alimenti](tickets/026-dati-alimentari.md) — 900 alimenti CREA importati (0 `NaN`, 73 `"tr"`→0),
  65 USDA committati, cache barcode con TTL 30 giorni e throttle 15 req/min.
- [Autenticazione della CLI](tickets/032-grilling-auth-cli.md) — **HTTP con token per utente**, non
  accesso diretto al DB: l'isolamento multi-utente resta una regola applicata in un punto solo.
- [PWA e backup](tickets/031-pwa-e-backup.md) — PWA installabile con workbox `NetworkOnly` su `/api/`;
  timer systemd giornaliero alle 04:18 con `sqlite3 .backup` e **restore provato** aprendo il file.

- [Sandbox: fiducia](tickets/140-grilling-sandbox-fiducia.md) — confermato il modello del ticket
  *Agenti che installano*: root, `apt`, egress aperto, supervisor con `docker.sock`, skills
  `readwrite`. Le contromisure del review (egress chiuso, non-root, `WITH_TOOLS`, ruolo admin,
  skills readonly) sono **respinte consapevolmente**: il rischio di prompt injection via allegato
  è accettato; restano `SANDBOX_BASH=off` come interruttore e l'auth firmata (ticket 137).

- [HITL: scadenza e batch](tickets/141-grilling-hitl-scadenza-batch.md) — **niente TTL**: le
  proposte scadono quando archivi la chat o quando parte un nuovo turno; restano visibili come
  "Scaduta" (grigie, non confermabili). Batch `partial` con `207`, conflitto `409` con lo stato
  attuale.
- [Capacità e saturazione](tickets/142-grilling-capacita-saturazione.md) — **niente pool**: una
  sessione Pi per turno, creata e chiusa dal turno; compaction nativa (auto + `/compact`); la
  saturazione è un turno `failed` con `PROVIDER_BUSY` mostrato in chat. Supera il pool 20 e la
  compaction disattivata del ticket *Politica di modelli, sessioni e token*.
- [Storage](tickets/143-grilling-storage-quota.md) — **nessun limite**: via la quota aggregata e
  quella per workspace (`SANDBOX_QUOTA_MB`); resta la cifra "spazio usato" nel pannello File;
  `inbox/` si svuota alla cancellazione della chat.
- [Brand FuegoLAB](tickets/120-grilling-brand-fuegolab.md) — scope `@fuegolab/*`, CLI `fuego`
  (`FUEGO_TOKEN`, `~/.config/fuegolab`, prefisso `fuego_` con migrazione), rename completo di
  container/path `/srv/fuegolab`/systemd, accento brand `fuego` `#f02030`, icone dal logo.
  Implementazione: ticket 148.

- [Backup e migrazioni sicure](tickets/121-backup-e-migrazioni-sicure.md) — `uploads/` e
  `workspaces/` nel backup, `sqlite3` obbligatorio, `VACUUM INTO` pre-migration, `start-period` 45 s.
- [HITL plan/commit](tickets/126-hitl-plan-commit.md) — `plan` async fuori transazione,
  `commit(tx, plan)` sync, 8 handler, via `Bun.peek`.
- [createCore](tickets/132-create-core.md) — composition root, niente effetti collaterali
  all'import, guardia migrazioni condivisa con `migrate.ts`.
- [defineRoute e split fitness](tickets/135-define-route-e-split-fitness.md) — helper tipizzato
  e `fitness/index.ts` da 956 a 189 righe.
- [Auth firmata sandbox](tickets/137-auth-firmata-sandbox.md) — `/exec` con HMAC, timestamp,
  nonce e binding `cwd`; `/reset` manuale resta sul token statico.
- [Confine SQLite](tickets/145-niente-sqlite-specifico.md) — soglie di uscita documentate e
  guardia sul dialetto fuori da `core/db`.
- [Niente pool](tickets/150-niente-pool-sessione-per-turno.md) — una sessione Pi per turno,
  registro dei turni attivi per `steer`/`abort`.
- [HITL idempotenza](tickets/127-hitl-idempotenza-richiesta.md) — `requestId`/`payloadHash`,
  409 con `currentAction`, batch `partial` 207 e `atomic`.

- [Harness di test](tickets/139-harness-test-sdk-sse-chaos.md) — contract Pi SDK gated,
  golden transcript SSE, property-based sul reducer, caos disconnessione/timeout; P4 chiuso con
  `SSE_EVENT_MAP`.

- [Ricerca e FTS5](tickets/144-ricerca-service-fts5.md) — soglia 5.000 alimenti, FTS5
  external-content con trigger e fallback LIKE; migrazione `0006`.
- [Backpressure SSE](tickets/131-memoria-pool-backpressure.md) — `BoundedSseWriter`, JSONL
  head/tail, `workspaceUsage` async, tetto 4 turni con `PROVIDER_BUSY`.
- [ToolPolicy fail-closed](tickets/130-tool-policy-symlink.md) — policy per agente, `assertRealPathUnder`
  symlink-safe, `write` rifiutata oltre 5 MB, `inbox/` in sola lettura, diagnostica
  `/api/apps/:appId/agents/:agentId/capabilities`.

- [ToolPolicy](tickets/130-tool-policy-symlink.md) — policy fail-closed per agente,
  `assertRealPathUnder` symlink-safe, limite 5 MB per `write`, diagnostica dei tool.

- [Confine plugin](tickets/133-define-backend-app-registry.md) — capability validate,
  `defineBackendApp`, registry generato e runner di migrazioni per plugin; gate "quarta app".

- [HITL dedupe_key](tickets/128-hitl-dedupe-key.md) — chiave generica e indice unico parziale,
  deduplica O(log n) senza scansione; corretta l'invariante `when` del journal.
- [Compaction nativa](tickets/147-compaction-nativa.md) — `setAutoCompactionEnabled(true)`, eventi
  `compaction_start/end` (critici in SSE), `/compact [istruzioni]`, timeout del turno sospeso durante
  la compaction.
- [Confine tabelle](tickets/134-confine-tabelle.md) — `createScopedPluginDb` (insert/update/
  delete fuori confine → `TABLE_BOUNDARY_VIOLATION`), plugin istanziati dal core con lo
  scoped db, test statico sull'import graph (`Bun.Transpiler.scanImports`).

- [Seq e chat_turns](tickets/122-migrazione-0005-seq-e-turni.md) — chiave d'ordine immutabile,
  cursore numerico con fallback legacy, tabella `chat_turns` (schema) e `client_message_id`.
- [Turni durevoli](tickets/123-turni-durevoli-e-recovery.md) — `chat_turns` come fonte di verità,
  mutex nel DB (un solo `running` per chat), heartbeat 15 s, transizioni con `error_code`,
  `recoverOrphanedTurns()` all'avvio, `activeTurnId` dal DB.

- [FK composite](tickets/136-fk-composite-ownership.md) — ownership strutturale su
  `workout_exercises`/`nutrition_logs`, rebuild con backup della figlia per evitare la CASCADE
  del DROP.

- [Steer idempotente](tickets/124-steer-idempotente.md) — `/steer` con `clientMessageId`,
  messaggio sempre persistito, dedupe prima del controllo del turno.

- [Disconnessione, Stop e timeout](tickets/125-disconnessione-stop-timeout.md) —
  `disconnectPolicy: "detach" | "abort"` (default `detach`), `POST /abort` idempotente con
  `turnId`, timeout con `error { code: TURN_TIMEOUT }` prima di `turn_end { aborted: true }`
  e chat riusabile subito.

- [Metriche](tickets/138-metriche-core.md) — registro in memoria e `GET /api/metrics`
  (turni, tool, SSE, turni attivi, RSS).

- [HITL expired](tickets/146-hitl-expired-su-eventi.md) — scadenza su archiviazione e nuovo
  turno, card grigia non confermabile, `409` con lo stato attuale.

- [Storage](tickets/149-storage-senza-quota.md) — nessuna quota, `inbox/` pulita con la chat,
  cifra "spazio usato" nel pannello File.

## Not yet specified

<!-- vuota: nebbia chiusa il 2026-12-17, le voci sono in Out of scope -->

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

---

- **Nebbia chiusa il 2026-12-17** (deciso: queste voci non si fanno; restano qui per memoria).
- **Aggiornamento del deploy**: il repo sul mate è una **copia `tar`**, non un clone, quindi `git pull`
  non funziona. Va deciso: aggiungere un remote (e un branch di produzione) oppure rendere ufficiale la
  procedura `tar` con uno script `scripts/deploy.sh`. Diventa urgente al primo cambiamento da pubblicare.
- **Backup fuori sede**: il timer funziona e il restore è verificato, ma `rclone` non ha remote
  configurati: oggi il backup è **solo locale**, protegge da un errore applicativo e non dalla morte del
  disco. Serve configurare il remote (skill `backup-drive`) e poi attivare il blocco già scritto.
- **Modello di permessi cross-space** (dieta ↔ palestra): i 16 tool sono definiti, ma il confine fine —
  cosa succede se l'utente non ha un profilo fitness, quali letture servono al coach in deficit — va
  tarato sui dati reali.
- **Onboarding nutrizionale**: il questionario (passi, lavoro, allenamenti, BF stimata) e la
  conversazione che porta al primo piano. Diventa un ticket quando esistono i tool (ora ci sono).
- **Ricerca e stagionalità alimenti**: la ricerca per nome è **locale** (OpenFoodFacts per nome è chiuso
  agli anonimi). Come si comporta quando l'alimento non c'è, e come si segnala «di stagione».
- **Soglie di deload e ACWR**: i numeri del transcript (1.35, ±1.5%) sono un punto di partenza; con
  dati reali andranno tarati. Serve una regola di dati minimi.
- **Autenticazione della CLI** quando il container è remoto: SQLite diretta o HTTP con token utente.
- **Gestione account**: rotazione dell'invito, reset password, cancellazione utente e dei suoi file
  (JSONL, copertine) — oggi nessun endpoint. I token API esistono, ma la cancellazione di un utente no.
- **Ciclo di vita delle chat**: pulizia dei `pending_actions` vecchi, archiviazione automatica,
  esportazione.
- **Quirks PWA iOS**: cookie in modalità standalone, safe-area, 100dvh con tastiera. Si affrontano
  quando c'è la UI.

## Stato: completata il 2026-12-09

Tutti i **34 ticket** sono chiusi, la frontiera è vuota e il servizio gira in produzione sul mate.
La destinazione è raggiunta: backend testato e deployato, due app usabili dal telefono, CLI autenticata
con token, PWA installabile, backup con restore provato.

**Ciò che resta non è un ticket: è un passo dell'utente** (messo in *Not yet specified*, perché non si può
decidere al posto suo):

1. la chiave `GOOGLE_BOOKS_API_KEY` in `/srv/personal-os/.env` — senza, `search_books` risponde con un
   errore esplicito e la libreria resta vuota;
2. un remote `rclone` per portare il backup fuori sede — oggi il backup è solo locale;
3. la scelta tra remote git e script di deploy `tar` — il repo sul mate è una copia;
4. installazione della PWA sul telefono (Aggiungi a schermata Home).

Se uno di questi diventa lavoro, è un **nuovo** effort con una nuova mappa: questa ha finito il suo tratto.
