---
id: 254
title: "Fitness VBT: servizio server, coordinamento cattura e collegamento serie"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [253]
milestone: M20
created: 2026-12-27
closed: 2026-12-27
---

## Question

Costruire lato server FuegoLAB l’orchestrazione della misura VBT: un servizio che parla con
`airpods-bridge` (cattura) e con l’analyzer VBT host sul mate, gestisce le fasi della cattura
(handshake → ready → live → closing → analyzing → result), coda e timeout, archivia il CSV,
salva gli snapshot e collega la serie utente. Le rotte sono `/api/fitness/vbt/*`; il browser
non vede mai token né parla direttamente con bridge/analyzer.

Contratto analyzer (altro repo): `airpods-vbt/docs/VBT-ANALYZER.md`; bridge:
`airpods-bridge/server/README.md` (`/status`, `/command`, `/sessions`, `/sessions/<id>.csv`).
Decisioni: coda 2 s e timeout 120 s lato server, `VAI` marker via analyzer `/v1/live/{sid}/mark`,
CSV archiviato senza TTL, sistema/utente mai sovrascritti, note deterministiche.

## Material

- Ticket 253 (schema `vbt_captures`, `vbt_analyses`, `workout_sets.vbt_capture_id`, tipi
  condivisi, mapping profili).
- `airpods-vbt/.scratch/vbt-service/spec.md` e relativi ticket 01–03 (contratto analyzer,
  `/v1/analyze` con CSV nel body, `/v1/live` + `mark`, deploy).
- `airpods-bridge` receiver: `stream_start` `{action:"stream_start", mode:"timer", seconds:120}`,
  `stream_stop`, `GET /status` (`active`, `device_connected`), `GET /sessions/<id>.json` (eventi,
  `status`, `rows`, `end_reason`), `GET /sessions/<id>.csv`.
- `plugins/fitness/server/index.ts` (mount rotte, env), `gymService.ts` (`logSet`),
  `routes/gym.ts`, `routes/schemas.ts`, `plugins/fitness/server/tools/shared.ts` (pattern
  `resolveFitnessService`), test `fitnessRoutes.test.ts`, `gymService.test.ts`.
- Modello di servizi esterni/test: `plugins/fitness/server/foodSources.ts` / `fetchImpl`
  iniettabile; usare fake HTTP iniettati, niente rete nei test.

## Cosa fare

### 1. Configurazione e client
- Env (lette dal server, documentate in `.env.example` dal ticket 257):
  `AIRPODS_BRIDGE_URL`, `AIRPODS_BRIDGE_TOKEN`, `VBT_ANALYZER_URL`, `VBT_ANALYZER_TOKEN`,
  `VBT_DATA_DIR` (default `${DATA_DIR}/vbt`), con default testabili/iniettabili.
- `plugins/fitness/server/vbtService.ts` (o cartella `vbt/`): client `fetch` iniettabile per
  bridge e analyzer, timeout per richieste (es. 2–10 s), auth Bearer, errori tipizzati tradotti
  in messaggi italiani per l’utente; mai esporre token/URL/stack al client.
- Nessuna dipendenza nuova; test con `fetchImpl`/server finti o contratti registrati.

### 2. Rotte `/api/fitness/vbt/*` (in `routes/vbt.ts`, montate da `index.ts`)
Tutte risolvono l’istanza con `requestInstanceId` e verificano ownership (404 se non è
dell’istanza; i segreti restano lato server).

- `GET /api/fitness/vbt/status?workoutExerciseId=...`
  → `{available, reason?, bridge: {deviceConnected}, exercise: {vbtProfile, exerciseId,
  variantId}, heightCm}`. `available` false con motivo tipizzato: `missing_profile`,
  `missing_height`, `bridge_offline`, `capture_active`, `bad_workout_exercise`. Controlla bridge
  `/status` (timeout breve) e profilo/altezza dal DB (`fitnessProfiles.heightCm`).
- `POST /api/fitness/vbt/captures` body `{workoutExerciseId, loadKg?}`
  - valida profilo VBT effettivo, altezza, bridge device connected; un solo capture attivo
    alla volta (globale, perché il bridge ha un solo stream: se c’è un capture attivo →
    409 con id e fase);
  - crea `vbt_captures` (id UUID, snapshot di `vbt_profile`, height, load, workout/exercise),
    invia al bridge `stream_start` `{action:"stream_start", mode:"timer", seconds:120}`;
    salva `bridge_session_id`; avvia analyzer `POST /v1/live` con `{session_id, exercise,
    height_cm, load_kg}`; fase `connecting`; risponde 201 `{capture}`.
  - se il bridge risponde errore: capture in `error` o nessuna riga + errore HTTP pulito.
- `GET /api/fitness/vbt/captures/:id`
  → `{capture: {id, phase, exerciseName?, loadKg, startedAt, error?},
       live: {reps, hz, rows}, codaRemainingS?}`.
  La fase avanza lato server:
  - `connecting`: nessun dato dal bridge (legge `/sessions/<sid>.json` o analyzer
    `/v1/live/<sid>`); quando `rows > 0`/`hz > 0` (primi blocchi stabili, es. ≥20 righe) →
    `ready`.
  - `ready`: attende `POST start` (countdown/beep è nella PWA).
  - `live`: reps/hz dal servizio live dell’analyzer (dopo il marker VAI).
  - `closing`: coda 2 s in corso, `codaRemainingS` calcolato dal server.
  - `analyzing`: stop inviato, download CSV/analisi in corso.
  - `result`: analisi salvata; `error`: errore con messaggio; `cancelled`: annullato.
  - Se il bridge/device si disconnette: la fase resta tracciata e l’errore arriva con messaggio
    recuperabile; niente perdita di dati se la sessione poi si chiude (receiver tiene 90 s).
    Il receiver scrive il CSV a ogni batch (`flush()` per batch) e la sessione resta `streaming`
    fino a `DISCONNECT_FINALIZE_S` (90 s): non aspettare 90 s. Allo scadere dell’attesa breve
    (~10 s) su `done`, il CSV già scaricabile è consistente → si scarica e si analizza come
    parziale, con nota deterministica (stesso ramo del `timed_out`).
- `POST /api/fitness/vbt/captures/:id/start` (fase `ready`): chiama analyzer
  `POST /v1/live/<sid>/mark` (marker `VAI`), registra `start_hint`/timestamp se serve e passa a
  `live`; idempotente se già `live`. Se fase sbagliata → 409.
- `POST /api/fitness/vbt/captures/:id/terminate` (fase `ready`/`live`): imposta marker di fine e
  fase `closing`, **aspetta 2 s lato server** (timer/iniettabile per test), poi invia
  `stream_stop` al bridge; attende che la sessione bridge sia chiusa (`status: done` o timeout
  ~10 s), scarica `/sessions/<sid>.csv` e lo salva in `VBT_DATA_DIR/<instanceId>/<captureId>.csv`;
  chiama `POST /v1/analyze` con CSV nel body + parametri (`exercise: vbtProfile`,
  `height_cm`, `load_kg`, `rom_mode: "auto"`, `smooth_hz: 2.5`); salva `vbt_analyses` con
  `source: "capture"` e i campi summary; fase `result`. Idempotente (chiamate ripetute mentre
  `closing`/`analyzing` non duplicano stop/analisi; se già `result` risponde con il risultato).
- `POST /api/fitness/vbt/captures/:id/cancel` (o `DELETE`): ferma stream se attivo, libera il
  lock, marca `cancelled`; non analizza né elimina snapshot già creati.
- Timeout massimo cattura 120 s: allo scadere il server esegue da solo lo stesso giro di
  `terminate` (senza intervento PWA). Il bridge chiude da sé la sessione (`end_reason: timer`,
  timer del device Android, `BridgeService`): il caso 120 s è quindi normalmente un `done`
  legittimo, non un errore. Se ci sono dati/rep: fase `result` con nota deterministica
  “cattura interrotta al limite di 120 s” e flag `timed_out` nel DTO; CSV archiviato. Se è scaduta
  in `connecting` senza righe: fase `error` con messaggio “nessun segnale entro 120 s” e
  `Riprova`; CSV vuoto archiviato comunque. La PWA può riprendere lo stato con GET.
- `POST /api/fitness/vbt/captures/:id/reanalyze` (per l’agente, può essere solo servizio+tools
  nel ticket 256, ma prevedere qui il metodo di servizio): carica il CSV archiviato, chiama
  `/v1/analyze` con parametri ammessi (`height_cm`, `load_kg`, `rom_mode`, `smooth_hz`, e
  `exercise` solo se profilo valido), inserisce nuova `vbt_analyses source: "reanalyze"`;
  non modifica la snapshot `capture` né `workout_sets`. Ritorna il nuovo `analysisId`.

### 3. Risultato deterministico e legame serie
- Helper `buildVbtNotes(analysis)` deterministico (nessuna LLM): note italiane da ROM/velocità/
  VL/RPE/qualità, es. da `analysis.summary`/`quality`/`reps`; testi in `strings.it.ts` dove
  applicabile o funzione server testata. Include `rom_reliable`/flag anomalie senza badge.
- Risposta capture in `result`: `VbtAnalysisDto` con `systemReps`, `rpeBase`, `rpePersonal`
  (null finché 259 non produce calibrazione), `romAvgCm`, `mcvAvgMs`, `vlPct`,
  `reps[]` (i, romCm, mcvMs, vpeakMs), `notes[]`, `quality` sintetico; nessun campo interno
  di debug/bridge.
- Estendere `logSet`/`LogSetSchema`/`LogSetRequest`: `vbtCaptureId` opzionale. Validazioni:
  capture dell’istanza, stessa `workout_exercise` della serie, fase `result`, non già collegata;
  crea la serie con i valori **utente** (`weightKg`, `reps`, `rpe`) e collega
  `workout_sets.vbt_capture_id`; non tocca `vbt_analyses`. In `WorkoutSetDto` esporre
  `vbt` summary della snapshot `source: "capture"` (reps sistema, RPE base/personale, ROM, MCV,
  VL) per la riga salvata.
- Archivio CSV: path relativo in DB, file in `data/vbt/`; nessun TTL; test che il file esista e
  sia il CSV scaricato.

### 4. Test obbligatori
- Fake bridge/analyzer (HTTP server stub o `fetchImpl`): stato/available con i vari motivi;
  start → connecting → ready → start(mark) → live → terminate(coda 2 s, con tempo iniettato) →
  result; CSV archiviato; analyzer chiamato con i parametri giusti; note deterministiche.
- Timeout 120 s auto-terminate; errori bridge offline/stream occupato/analyzer 500/timeout;
  cancel e idempotenza terminate/start; doppio capture rifiutato.
- `logSet` con `vbtCaptureId`: link corretto, valori utente diversi dal sistema conservati
  entrambi; capture di altra istanza/workoutExercise/già collegata rifiutata; `WorkoutSetDto.vbt`
  esposto; serie senza capture invariata.
- Isolamento istanza su tutte le rotte; nessun token/URL segreto nelle risposte/errori.
- `bun test plugins/fitness`, typecheck, build web verdi.

## Acceptance / Done when

1. Tutte le rotte sopra funzionano con bridge/analyzer finti e sono montate in `index.ts`.
2. Ciclo completo coperto da test automatici senza rete né hardware; coda/timeout iniettati;
   file CSV archiviato e snapshot immutabile; `logSet` collega senza sovrascrivere.
3. Un solo capture attivo globale; errori recuperabili e messaggi italiani; nessun segreto al
   client.
4. `bun run typecheck`, `bun test plugins/fitness` verdi; test esistenti aggiornati solo per i
   nuovi campi/migration.
5. Nessuna UI in questo ticket; il contratto per la PWA è `GET /captures/:id` + start/terminate/
   cancel + `logWorkoutSet`.

## Risks

- Timer e stato in memoria: se il server si riavvia a metà capture, lo stato va riconciliato
  (marcare `error`/riprendere dal bridge se possibile) — almeno non lasciare lock infinito.
- Bridge ha un solo stream globale: il lock deve essere globale e rilasciato su errori/cancel/
  timeout; due istanze FuegoLAB non devono sovrascriversi.
- Attese della coda: non bloccare il thread/event loop con sleep; usare timer/iniezione; i test
  non devono aspettare 2 s reali.
- Errori analyzer/bridge possono includere dettagli interni: filtrare nel mapping verso il client.
- CSV grandi (120 s) e archivio: verificare path/permessi e niente cancellazione dell’originale
  del bridge.

## Resolution

Chiuso il 2026-12-27 (`dd8c707`). `plugins/fitness/server/vbtService.ts` (client bridge/analyzer
con `fetchImpl` e scheduler iniettabili, timeout per richiesta, errori tradotti in italiano
senza URL/token/stack) + `routes/vbt.ts` montate sotto `/api/fitness/vbt`: `GET /status`,
`GET /captures`, `POST /captures`, `GET /captures/:id`, `POST /captures/:id/{start,terminate,cancel,reanalyze}`,
`DELETE /captures/:id`. Fasi server-side con coda 2 s non bloccante (`codaRemainingS`),
watchdog 120 s (auto-terminate anche a PWA chiusa → `result` con nota e `timedOut`, oppure
`error` se in `connecting` senza righe), disconnessione gestita a ~10 s sul CSV già flush-ato
(non i 90 s del receiver), lock globale con riserva `starting` e riconciliazione lazy al
riavvio, CSV archiviato in `VBT_DATA_DIR/<instanceId>/<captureId>.csv` (path relativo, nessun
TTL), `analysis.file`/`quality.events` rimossi prima di salvare `analysis_json`, `reanalyze`
inserisce nuova snapshot `source:"reanalyze"` senza toccare serie né snapshot `capture`.
`buildVbtNotes` deterministico; `logSet` con `vbtCaptureId` (ownership, stessa
`workout_exercise`, fase `result`, link unico); `WorkoutSetDto.vbt` dalla sola snapshot
`source:"capture"`; quando `rom_reliable` è falso `romAvgCm` e `romCm` per rep sono `null`.
Env in `.env.example`. Verifica: typecheck 0, `bun test plugins/fitness` 130 pass, `build:web`
verde. Nessuna UI (ticket 255), nessun tool agente (256), nessun deploy (257).
