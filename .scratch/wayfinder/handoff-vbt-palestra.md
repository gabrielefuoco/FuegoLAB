# Handoff — Fitness VBT con AirPods (`Misura` in Palestra)

Data: 2026-12-27 · per chi lavora in `multipiagent` (FuegoLAB) su questa feature.
Mappa e ticket: [map-14-vbt-palestra.md](map-14-vbt-palestra.md) · ticket `253`–`259` in
`.scratch/wayfinder/tickets/`.

---

## 1. Cosa si deve ottenere

In una sessione di allenamento attiva della PWA FuegoLAB, accanto a `Serie fatta` compare
`Misura`. Apre una schermata a schermo pieno dentro il pannello Palestra (la **B** approvata)
che:

1. aggancia le AirPods tramite `airpods-bridge`;
2. mostra la frequenza di cattura reale (Hz) e le fasi dell’handshake;
3. fa partire la serie con **countdown breve + beep + marker `VAI`** dopo i primi blocchi stabili;
4. mostra il conteggio rep live (indicativo);
5. con `Termina serie` registra una **coda di 2 s** e poi ferma lo stream (coda e timeout 120 s
   gestiti dal **server**, non dal browser);
6. mostra il referto: rep sistema, RPE base (e personale quando disponibile), ROM, MCV/VL, note
   deterministiche, tabella per rep;
7. permette di correggere reps e RPE **senza sovrascrivere**: serie utente in `workout_sets`,
   snapshot analisi immutabile in `vbt_analyses`, entrambi conservati;
8. registra la serie con `logWorkoutSet` + `vbtCaptureId` e aggiorna il ledger;
9. archivia il CSV grezzo in `data/vbt/` senza TTL;
10. dà all’agente `gym-coach` tool per leggere i referti precalcolati e rilanciare l’analisi con
    parametri ammessi (nuova snapshot, senza toccare la serie).

Dopo l’MVP (M21, ticket 259): stima RPE **personale** per istanza, con shrinkage sulla base,
soglia minima 10 serie misurate con RPE dichiarato.

---

## 2. Decisioni già prese (non riaprirle senza motivo)

Prese con Gabri il 2026-12-27:

- **Avvio serie**: countdown breve + beep, poi marker `VAI` che azzera il conteggio live. I
  movimenti di preparazione (le AirPods vanno mosse per svegliare il sensore) restano fuori dal
  conteggio live.
- **Rete**: MVP **online-only** verso il mate (dati mobili/Tailscale). Niente offline/sync.
- **Analizzatore**: servizio host separato sul mate, systemd `/srv/airpods-vbt` (Python 3.13,
  numpy/scipy). Il bridge resta solo cattura.
- **Agente MVP**: legge i referti precalcolati e può rilanciare l’analisi (`reanalyze`) con
  parametri whitelisted; **niente** avvio/stop cattura dalla chat in MVP.

Default concordati:

- **Mappatura esplicita** esercizio/variante → `vbt_profile` (6 profili), niente fuzzy matching,
  niente “indovinare l’esercizio”. Mapping seed in ticket 253.
- `Misura` solo con profilo VBT + `heightCm` nel profilo fitness + bridge online + nessun capture
  attivo; altrimenti spento con motivo.
- **Coda 2 s**, **timeout massimo 120 s**; timer e stato sul server; PWA con Wake Lock; se chiudi
  la PWA il server chiude comunque coda e analisi. Se il timer scade durante la serie: analisi
  del CSV parziale + nota “cattura interrotta al limite di 120 s” (`timed_out`); se scade senza
  dati: errore “nessun segnale entro 120 s”.
- **ROM non affidabile** (`rom_reliable: false` o altezza mancante in rianalisi): niente cm
  presentati come misurati (`ROM —`), solo velocità/VL e nota con `rom_fallback`/`rom_source`.
- **CSV** copiato in `/app/data/vbt/` (dentro il volume `./data`), nessun TTL.
- **Sistema vs utente**: snapshot sistema immutabile; correzioni utente nella serie; nessuna
  sovrascrittura. Note deterministiche dal JSON (no LLM).
- **RPE**: `est_rpe` base resta euristica; `rpePersonal` solo dopo soglia e con shrinkage; mai
  presentata come verità misurata.
- Correzioni in MVP nel referto prima di `Registra`; editing di serie già salvate fuori MVP.
- Un solo capture attivo alla volta (il bridge ha un solo stream).
- Prototipo visivo = **B**; niente badge/metadati interni, niente colori arbitrari.

---

## 3. Prototipo di riferimento (fonte visiva)

Percorso (altro repo, stesso PC):
`C:\Users\gabri\APP\airpods-vbt\.scratch\proto-fuegolab-vbt\index.html`

- Contiene **solo la B** (A e C eliminate). Dati finti, nessuna rete, nessuna persistenza.
- Si apre con doppio click oppure:
  `py -3.13 -m http.server 8777 --bind 127.0.0.1 --directory C:\Users\gabri\APP\airpods-vbt\.scratch\proto-fuegolab-vbt`
  → `http://127.0.0.1:8777/`
- Scenari condivisibili: `?scenario=page|connect|live|tail|result|saved`; barra nera in basso
  (solo prototipo) per saltarli; sulla `page` si può partire da `Misura` e arrivare a `Registra`.
- Cosa mostra la B:
  - aggancio in 3 righe piatte (`Telefono pronto`, `AirPods collegate`, `Cerco il movimento…`) +
    frase “Muovi le AirPods e tienile in mano: da ferme il sensore si ferma.”;
  - live: `Serie N`, titolo esercizio serif, payload, conteggio rep grande mono, waveform sobria,
    `NNN Hz` in alto a destra, frase sul fatto che la fine la decide il segnale, solo `Termina
    serie` come azione piena;
  - coda: `Chiudo la serie`, tempo, barra sottile, frase;
  - referto piatto: titolo `X rep rilevate`, strip metriche a 4 colonne con hairline, note,
    `La tua serie` con stepper reps/RPE e frase di conservazione entrambi, tabella per rep;
    `Rifai` / `Registra serie`;
  - salvato: riga serie nel ledger con `Misurata con AirPods · MCV … · VL … · ROM …` e
    `Sistema: N rep · RPE x` (senza chip/badge).
- Dati finti: Military press 40 kg, 10 rep sistema, RPE base 9,0, personale 8,5 su 14 serie,
  utente 8,0; ROM medio 32,7 cm; MCV 0,50 m/s; VL −24,6 %.
- Rispettare `DESIGN.md`: token e ruoli (`Newsreader`/`Inter`/`JetBrains Mono`), raggi 2/4/5/8,
  superfici piatte (niente card dentro card), un solo accento pieno per schermata, stringhe in
  `web/src/core/i18n/strings.it.ts`. La schermata **non** forza il tema scuro: usa i token del
  tema attivo.

---

## 4. Lavoro su FuegoLAB: mappa e ticket

Tutto in `.scratch/wayfinder/` (convenzioni `TRACKER.md`):

- mappa: [`map-14-vbt-palestra.md`](map-14-vbt-palestra.md)
- ticket:
  - `253-fitness-vbt-schema-tipi-mappatura.md` — migration `vbt_captures`/`vbt_analyses`,
    `vbt_profile` su esercizio/variante, backfill seed, tipi `shared/src/fitness.ts` (M20)
  - `254-fitness-vbt-server-coordinator.md` — `vbtService` + rotte `/api/fitness/vbt/*`,
    coordinamento bridge/analyzer, fasi, coda/timeout, archivio CSV, `logSet` con capture (M20)
  - `255-fitness-vbt-pwa-misura.md` — schermata B in `LiveWorkoutView`, countdown+beep,
    polling, Wake Lock, referto/correzione, ledger salvato (M20; blocked_by **242** e 254)
  - `256-fitness-vbt-agente-tool-skill.md` — tool `gym_vbt_*` lettura/rianalisi + skill (M20)
  - `257-fitness-vbt-deploy-config.md` — `.env`/compose host-gateway/migrazione/build/smoke
    sul mate (M20; blocked_by 255)
  - `258-fitness-vbt-prova-reale.md` — prova reale in palestra senza PC, richiede Gabri (M20;
    blocked_by 257)
  - `259-fitness-vbt-rpe-calibrazione.md` — RPE personale ridge/soglia 10/shrinkage (M21)

Ordine: **253 → 254 → 255 → 257 → 258**; **256** dopo 254; **259** dopo 255 (transitivo).
`frontier.sh M20` oggi mostra solo 253 (le altre sono bloccate dalle dipendenze).
Il ticket 255 è bloccato anche dal 242 (client fitness che passa `?instance=`): senza, in
multi-istanza la misura userebbe la Palestra di default. Il repo sul mate è una copia `tar`
(vedi nota deploy in map.md): per il deploy seguire la procedura esistente.

### Nota sui test lato FuegoLAB
- `bun run typecheck`, `bun test plugins/fitness` (o `bun test`), `bun run build:web`,
  `bun run ui:check` se disponibile.
- I ticket 253–254 possono essere sviluppati e testati **senza bridge/analyzer reali** con fake
  HTTP iniettati; il contratto analyzer è nell’altro repo (sotto).
- La verifica reale (258) richiede telefono con `airpods-bridge`, AirPods, PWA loggata e Gabri in
  palestra; il server 257 va prima deployato.

---

## 5. L’altro lato: `airpods-vbt` e il servizio analyzer

Repo: `C:\Users\gabri\APP\airpods-vbt` (master `9f12925`; `.scratch/vbt-service/` + prototipo
committati in `c184376`).

**Stato**: il servizio analyzer **è implementato e già deployato sul mate**; il contratto è in
`airpods-vbt/docs/VBT-ANALYZER.md`. Ticket del suo lato in `.scratch/vbt-service/`:

- `spec.md` — contesto, decisioni, regole comuni, fuori scope
- `issues/01-servizio-http-analyzer.md` — **done** (servizio `tools/vbt_analyzer.py`, test,
  contratto; merge `11ccdb1`)
- `issues/02-parita-live-prestazioni.md` — **done** (25 test parità, 2 bug reali corretti,
  worker per sessione; merge `e176be4`)
- `issues/03-deploy-mate-smoke.md` — **done** (systemd `/srv/airpods-vbt`, venv, token, smoke dal
  container; merge `9f12925`)

**Contratto HTTP** (fonte unica: `airpods-vbt/docs/VBT-ANALYZER.md`):
- auth `Authorization: Bearer <VBT_ANALYZER_TOKEN>` su tutto tranne `/health`;
- `GET /health`;
- `POST /v1/analyze` body JSON `{csv, exercise?, height_cm?, load_kg?, rom_mode?, smooth_hz?}`
  → `{ok:true, analysis:{...JSON di vbt analyze...}, params:{...}}`; il CSV viaggia nel body
  (riutilizzabile per rianalisi);
- `POST /v1/live` `{session_id, exercise?, height_cm?, load_kg?, ...}` legge
  `AIRPODS_BRIDGE_DATA_DIR/sessions/<session_id>.csv`; `GET /v1/live/<sid>` →
  `{state, reps, hz, rows, updated_at}`;
- `POST /v1/live/<sid>/mark` → azzera il conteggio live dal timestamp corrente (marker `VAI`);
- `DELETE /v1/live/<sid>` → cleanup.
- Errori JSON `{ok:false, error:{code,message}}`; nessun segreto nei log/risposte.

Il **bridge** non si tocca: API note in `C:\Users\gabri\APP\airpods-bridge\server\README.md` e
`receiver.py`:
- `GET /status` (device connesso, active), `POST /command` (`{"action":"stream_start",
  "mode":"timer","seconds":120}`, `{"action":"stream_stop"}`, `test`),
  `GET /sessions?limit=...`, `GET /sessions/<id>.json`, `GET /sessions/<id>.csv`.
- `stream_start` timer 120 s; il receiver tiene la sessione 90 s dopo disconnessione WS, con
  protocollo `seq/ack/resend`.
- Deploy sul mate: `/srv/airpods-bridge`, systemd, porta `127.0.0.1:8765`, tailnet `:8446`;
  dati in `/srv/airpods-bridge/data/sessions/`; token `AB_TOKEN` in `/srv/airpods-bridge/.env`.
- App Android `airpods-bridge` v16.0 (repo `C:\Users\gabri\APP\airpods-bridge`, build GitHub
  Actions; APK in `dist/`): quando le AirPods sono **ferme fuori orecchio** il flusso sensori si
  congela → 0 Hz/45 Hz; quando si muovono ~130–170 Hz (perdita BT residua ~25 %). Il messaggio
  “muovi le AirPods” nella UI serve a questo. Non proporre reset delle AirPods come soluzione.

### Riferimenti dominio/qualità in `airpods-vbt`
- `AGENTS.md` — regole repo: **mai indovinare l’esercizio** (lo passa il piano/UI), `measurements/YYYY-MM-DD_<esercizio>_<reps>[_variante].csv`
  + registrazione in `docs/DATA.md`, Python sempre `py -3.13`, niente dipendenze nuove in `vbt/`
  (solo numpy/scipy), non toccare `measurements/*.csv` e i banchi (`tools/synth_verify.py`,
  `slow_verify.py`, `real_truth_bench.py`, `stress_bench.py`, soglie), commenti in italiano/JSON
  in inglese; i ticket slave non toccano `README.md`/`docs/HANDOFF.md`.
- `CONTEXT.md`, `docs/VBT.md` — lessico, contratto JSON di `analyze`, pipeline, `quality`,
  `reps[]`, `est_rpe` (euristica), `rom_reliable`, confini e limiti noti (posizione assoluta e
  ampiezza costante assunte; calibrazione assoluta rinviata; una sola cuffia; out-of-ear).
- `vbt/profiles.py` — sei profili: `chest_press`, `curl`, `lateral_raise`, `overhead_press`,
  `pushdown`, `row` (mappa seed esatta nel ticket 253).
- `vbt/live.py` — analisi incrementale già usata da `vbt live`/`record --live`; base per
  `/v1/live`.
- Stato core: **288 passed**, `tools/run_benches.py` 5/5, `slow_verify` 25/25, `stress_bench`
  64/64; 11 misure storiche 22–23/12 invariate.
- Misure Android di verità (25/12): `measurements/2026-12-25_android_overhead_press_7.csv`
  (7 rep), `..._4_fast.csv` (4), `..._10.csv` (10, 60 s pre-roll); usatele per test/replay.
  Se la prova reale 258 produce un CSV nuovo: copiarlo/registrarlo in `airpods-vbt` secondo
  `AGENTS.md` (`measurements/...` + `docs/DATA.md`).
- Comandi utili aria: `py -3.13 -m pytest tests -q`, `py -3.13 tools/run_benches.py`,
  `py -3.13 -m vbt analyze <csv> --exercise overhead_press --height-cm 180`.

---

## 6. Deploy / ambiente sul mate (niente segreti qui)

- FuegoLAB: `/srv/fuegolab`, Docker `fuegolab` → `127.0.0.1:3000`, tailnet `:8444`; dati in
  `/app/data` (volume `./data`), DB `/app/data/app.db`; utente `bun`; backup e migration
  automatica con `VACUUM INTO` pre-migrate. Deploy = copia tar/build immagine (non git pull).
- Bridge: servizio host `/srv/airpods-bridge`, porta `8765`, dati
  `/srv/airpods-bridge/data/sessions/`, token in `/srv/airpods-bridge/.env`.
- Analyzer **già deployato** (ticket 03 chiuso): `/srv/airpods-vbt`, bind
  `172.22.0.1:8766` (gateway rete Docker `fuegolab_default`), token in `/srv/airpods-vbt/.env`,
  legge i CSV del bridge. `/health` verificato dal container `fuegolab`; `/v1/analyze`
  autenticato verificato sulla sessione reale `20261225_194748_timer`.
- Container FuegoLAB → servizi host: **usare l’IP del gateway `172.22.0.1`** (Tailnet HTTPS dal
  container va in timeout; `host.docker.internal` non risolve). Analyser:
  `http://172.22.0.1:8766`. Bridge: `http://172.22.0.1:8765` (esposto sul gateway con
  `airpods-bridge-gateway.socket` + `systemd-socket-proxyd`; `/health` e `/status` verificati
  dal container; receiver su loopback e tailscale serve invariati).
  Token da allineare a mano nei `.env`; **mai** in repo, log, risposte client o bundle web.
  Variabili FuegoLAB in `.env.example`: `AIRPODS_BRIDGE_URL`, `AIRPODS_BRIDGE_TOKEN`,
  `VBT_ANALYZER_URL`, `VBT_ANALYZER_TOKEN`, `VBT_DATA_DIR?`. Se la rete Docker viene ricreata
  con altra subnet, aggiornare bind analyzer e URL (gateway da `docker network inspect`).
- Il prossimo deploy FuegoLAB include migration `0031_fitness_vbt` e build web; verificare
  backup pre-migrate e raggiungibilità con curl dal container.

---

## 7. Punti aperti / rischi da tenere d’occhio

- **Ordine reale**: il lato analyzer non esiste ancora; FuegoLAB può partire da 253 e testare
  254 con fake; per 257/258 serve il deploy analyzer (ticket 03 dell’altro repo).
- **242** (client fitness `?instance=`) blocca 255: non duplicare/ignorare il contesto istanza.
- **Container→host/token** sono il punto fragile del deploy (401/connection refused): smoke
  esplicito nel 257.
- **PWA e bridge sullo stesso telefono**: il bridge gira in foreground service; la PWA deve
  stare in foreground con Wake Lock durante la misura. Se la PWA va in background il server
  gestisce coda/timeout; al ritorno la UI si riallinea leggendo `GET /captures/:id`.
- **AirPods ferme** → Hz 0/flusso congelato: non è un bug del codice; il beep non deve partire a
  vuoto (si passa a `ready` solo con primi blocchi stabili).
- **Niente offline**: senza rete in palestra la misura non parte (deciso).
- **Dati**: mai sovrascrivere snapshot `capture` o serie; `reanalyze` crea nuova snapshot; il CSV
  archiviato è la fonte per eventuali rianalisi.
- **Bridge unico**: lock globale capture; due istanze FuegoLAB non devono contendere lo stream.
- **RPE personale**: non prima della soglia 10, shrinkage forte, clamp 1–10 a passi 0,5; non
  usarlo per giustificare carichi senza dirlo.

---

## 8. File da leggere prima di toccare codice

In FuegoLAB:
`AGENTS.md` se esiste (nel repo `multipiagent` non c’è: vale `TRACKER.md` in
`.scratch/wayfinder/`), `CONTEXT.md`, `DESIGN.md` (soprattutto per 255),
`.scratch/wayfinder/map-14-vbt-palestra.md` e i ticket 253–259,
`plugins/fitness/server/{schema.ts,gymService.ts,index.ts,routes/gym.ts,routes/schemas.ts}`,
`plugins/fitness/server/tools/{gymTools.ts,shared.ts}`,
`plugins/fitness/server/skill/palestra/SKILL.md`,
`plugins/fitness/web/{fitnessApi.ts,components/LiveWorkoutView.tsx}`,
`shared/src/fitness.ts`, `.env.example`, `docker-compose.yml`, `server/drizzle/` (ultima
`0030`).

In `airpods-vbt`:
`.scratch/vbt-service/spec.md` + issues 01–03, `AGENTS.md`, `CONTEXT.md`, `docs/VBT.md`,
`docs/DATA.md`, `vbt/profiles.py`, `vbt/live.py`, `vbt/core.py`,
`.scratch/proto-fuegolab-vbt/index.html`.

In `airpods-bridge`:
`server/README.md`, `server/receiver.py` (API e formato CSV/sessione), `README.md` (APK v16).
