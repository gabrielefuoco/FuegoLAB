# Mappa 14 — VBT con AirPods: `Misura` in Palestra

`wayfinder:map` · aperta 2026-12-27 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `253`–`259`

Nasce dal prototipo approvato della schermata **B** (`.scratch/proto` non contiene il prototipo:
la fonte visiva è `C:\Users\gabri\APP\airpods-vbt\.scratch\proto-fuegolab-vbt\index.html`, solo B)
e dalla divisione del lavoro concordata con `airpods-vbt`
(`C:\Users\gabri\APP\airpods-vbt\.scratch\vbt-service\spec.md`).

## Destination

In una sessione di allenamento attiva, accanto a `Serie fatta` c'è `Misura`: apre la schermata
B a schermo pieno dentro il pannello Palestra, aggancia le AirPods tramite `airpods-bridge`,
mostra frequenza e rep live, fa partire la serie con countdown/beep e marker `VAI`, termina con
una coda di 2 s, mostra il referto (rep, ROM, velocità, note) e permette di correggere rep/RPE
salvando **sia sistema sia utente**. La serie salvata resta una normale serie di
`workout_sets`, collegata a uno snapshot VBT immutabile; il CSV grezzo è archiviato in
`data/vbt/`. L'agente `gym-coach` legge i referti già calcolati e può rilanciare l'analisi con
parametri ammessi. Dopo abbastanza serie misurate con RPE dichiarato, l'RPE stimato ha anche una
stima personale.

**Confine**: il motore e il servizio analyzer sono di `airpods-vbt` (contratto HTTP in
`airpods-vbt/docs/VBT-ANALYZER.md`); qui vivono DB, orchestrazione, PWA, agente e calibrazione.
Niente DSP in FuegoLAB e nessun tool/DB in `airpods-vbt`. Core non toccato: è tutto del plugin
Fitness (i token bridge/analyzer sono configurazione host-level in `.env`, non segreti d'istanza).

## Decisions so far

Prese con la persona il 2026-12-27 (ask_user_question):
- **avvio serie**: dopo l'aggancio e i primi blocchi stabili, countdown **automatico** 3-2-1
  (un tick al secondo, beep) e marker `VAI` che azzera il conteggio live; nessun tocco
  "Pronto"; i movimenti di preparazione restano fuori;
- **rete**: MVP **online-only** verso il mate (Telegram/Tailscale/dati mobili); nessuna modalità
  offline con sync;
- **analizzatore**: servizio host separato sul mate (`/srv/airpods-vbt`, systemd, Python 3.13);
  il bridge resta solo cattura;
- **agente MVP**: legge i referti precalcolati e può rilanciare l'analisi con parametri ammessi
  (nuova snapshot, senza toccare la serie); avvio/stop cattura da chat fuori MVP.

Default concordati (se non obiettati):
- mapping esplicito esercizio/variante → `vbt_profile` (niente fuzzy matching); sei profili
  supportati, seed sul catalogo.
- `Misura` solo con profilo VBT + `heightCm` nel profilo fitness + bridge online; altrimenti
  spento con motivo.
- coda 2 s e timeout massimo 120 s gestiti dal server; PWA con Wake Lock; se chiudi la PWA il
  server chiude comunque la coda.
- CSV copiato in `data/vbt/` senza TTL; snapshot analisi immutabile; `workout_sets` conserva i
  valori utente; nessuna sovrascrittura.
- note del referto deterministiche dal JSON; l'agente può commentarle in chat.
- RPE personale lato FuegoLAB, dopo soglia minima (10 serie con RPE dichiarato), con shrinkage
  sulla stima base.
- [Schema VBT e mappatura esercizio → profilo](tickets/253-fitness-vbt-schema-tipi-mappatura.md) (chiuso, `7d4c455`): migration `0031_fitness_vbt` (`vbt_captures`, `vbt_analyses` immutabili con trigger, `vbt_capture_id` con ownership via trigger, backfill idempotente dei 20 slug), `CATALOG_VBT_PROFILES`, tipi shared e plumbing `gymService`; nessuna rotta/UI.
- [Server VBT: coordinamento cattura e link serie](tickets/254-fitness-vbt-server-coordinator.md) (chiuso, `dd8c707`): `vbtService` + rotte `/api/fitness/vbt/*`, coda 2 s e watchdog 120 s server-side, disconnessione a ~10 s sul CSV flussato, lock globale con riconciliazione, CSV in `VBT_DATA_DIR`, note deterministiche, `logSet` con `vbtCaptureId` (summary dalla snapshot `capture`); nessuna UI.
- [PWA Misura B: schermata completa](tickets/255-fitness-vbt-pwa-misura.md) (chiuso): `VbtCaptureView` in `LiveWorkoutView` (countdown 3-2-1 automatico, live con rep/Hz, coda, referto con ROM solo se affidabile, correzione reps/RPE con default = stima, conferma uscita senza registrare, ledger piatto), chiavi query per istanza, stringhe in `strings.it.ts`; `ui:check` e verifica visiva ancora da fare con i server dev accesi.
- [Agente gym-coach: referti VBT e rianalisi](tickets/256-fitness-vbt-agente-tool-skill.md) (chiuso): `gym_vbt_list_captures`, `gym_vbt_get_analysis` (solo snapshot `capture`, precalcolato), `gym_vbt_reanalyze` (whitelist, nuova snapshot, what-if), sezione VBT nella skill `palestra` e riga nel prompt; nessun avvio/stop cattura da chat.
- [Deploy VBT sul mate e smoke](tickets/257-fitness-vbt-deploy-config.md) (chiuso): immagine buildata sul PC e caricata sul mate, copia tar in `/srv/fuegolab`, 4 env VBT in `.env` (600), gateway `172.22.0.1:8765/8766`; smoke 200 da container e `status` → `bridge_offline` senza telefono. Bug trovato: la 0031 non mappava gli id `cat:<chiave>:<slug>` → migration `0032` + helper per slug (`6941b00`); ora 20/50 esercizi mappati. Prev image `fuegolab-fuegolab:prev-20261227` per rollback.
- correzioni in MVP nel referto prima di `Registra`; modifica di serie già salvata fuori MVP.
- nel referto, reps default = reps sistema e RPE default = **stima del sistema**
  (`rpePersonal ?? rpeBase`), modificabile: se l'utente corregge si salvano entrambe le voci.
- uscita dal referto senza `Registra`: conferma esplicita (`Esci senza registrare?`); se la PWA
  viene chiusa non c'è conferma. Le catture **non si eliminano mai**: restano archiviate
  (CSV + referto, senza serie collegata) e leggibili dall'agente.

## Notes
- **Prototipo B approvato**: token e ruoli di `DESIGN.md` (Alabastro, Newsreader/Inter/JetBrains
  Mono, raggi 2/4/5/8, superfici piatte senza card dentro card, un solo accento pieno per
  schermata, niente badge/metadati interni).
- **Ancore nel codice**: `plugins/fitness/server/{schema.ts,gymService.ts,index.ts,seed/exercisesCatalog.ts}`,
  `plugins/fitness/server/routes/{gym.ts,schemas.ts}`, `plugins/fitness/server/tools/gymTools.ts`,
  `plugins/fitness/server/skill/palestra/SKILL.md`, `shared/src/fitness.ts`,
  `plugins/fitness/web/components/LiveWorkoutView.tsx`, `plugins/fitness/web/fitnessApi.ts`,
  `plugins/fitness/web/components/WorkoutHistoryView.tsx`, `web/src/core/i18n/strings.it.ts`,
  `server/drizzle/` (ultima `0030`), `.env.example`, `docker-compose.yml`.
- **Bridge**: `airpods-bridge` riceve `stream_start` (`timer` 120 s), `stream_stop`, sessioni in
  `/srv/airpods-bridge/data/sessions/<id>.csv|.json`; l'aggancio/riconnessione WS è già suo.
- **Analyzer**: contratto in `airpods-vbt/docs/VBT-ANALYZER.md`; `/v1/analyze` riceve il CSV nel
  body; `/v1/live` segue il CSV del bridge e supporta `mark` per il marker VAI.
- **Riferimento prototipo**: la UI B approvata mostra handshake in 3 righe piatte, live con
  titolo serif + conteggio + waveform + Hz in alto a destra + `Termina serie`, coda, referto
  piatto con note/correzione/tabella per rep.
- **Skill da consultare**: `tdd`, `ponytail`, `impeccable` (allineamento DESIGN.md), `matebook`
  (deploy).
- **Handoff operativo per chi lavora in FuegoLAB**: [handoff-vbt-palestra.md](handoff-vbt-palestra.md) — decisioni, prototipo, riferimenti `airpods-vbt`/bridge, deploy e rischi.
- **Risposte alle domande di FuegoLAB**: [risposta-handoff-vbt-palestra-replica.md](risposta-handoff-vbt-palestra-replica.md) — rete gateway `172.22.0.1`, ROM non affidabile, timer 120 s, coda 2 s, dipendenze.

## I ticket aperti
- [Fitness VBT: schema, tipi condivisi e mappatura esercizio → profilo movimento](tickets/253-fitness-vbt-schema-tipi-mappatura.md) — M20.
- [Fitness VBT: servizio server, coordinamento cattura e collegamento serie](tickets/254-fitness-vbt-server-coordinator.md) — M20.
- [Fitness VBT: schermata Misura B in Allenamento](tickets/255-fitness-vbt-pwa-misura.md) — M20.
- [Fitness VBT: agente gym-coach legge i referti e rianalizza](tickets/256-fitness-vbt-agente-tool-skill.md) — M20.
- [Fitness VBT: deploy sul mate, configurazione e smoke end-to-end](tickets/257-fitness-vbt-deploy-config.md) — M20.
- [Fitness VBT: prova reale in palestra senza PC](tickets/258-fitness-vbt-prova-reale.md) — M20.
- [Fitness VBT: calibrazione RPE personale](tickets/259-fitness-vbt-rpe-calibrazione.md) — M21.

Dipendenze: 253 → 254 → 255 → 257 → 258; 256 dopo 254; 259 dopo 255. Il client PWA VBT passa
`?instance=` come il ticket 242 (se 242 è ancora aperto, la misura funziona sulla Palestra di
default e va allineata prima del merge di 255).

## Not yet specified
- Modifica di una serie VBT già salvata con storico delle correzioni.
- Avvio/stop cattura dall'agente in chat.
- TTL/pulizia CSV archiviati.
- Modello RPE per esercizio/famiglia separato (259 parte dal modello per istanza).

## Out of scope
- Offline-first/sync in palestra: escluso esplicitamente.
- Calibrazione assoluta della posizione/ampiezza costante (resta come in `airpods-vbt`).
- Modifiche all'algoritmo VBT o al bridge Android: stanno in `airpods-vbt`/`airpods-bridge`.
- Editing della serie dopo il salvataggio e ricalcolo automatico dello storico.
- Avvio/stop cattura dalla chat e notifiche push VBT.
