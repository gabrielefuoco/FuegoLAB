---
id: 259
title: "Fitness VBT: calibrazione RPE personale dalle serie misurate"
label: wayfinder:task
status: open
assignee: null
blocked_by: [255]
milestone: M21
created: 2026-12-27
closed: null
---

## Question

Sostituire/affiancare all’euristica generica `est_rpe` del modulo VBT una **stima personale**
calibrata sulle serie misurate dell’utente e sul suo RPE dichiarato, senza mai sovrascrivere il
valore di sistema né la serie utente. Con pochi dati si deve dire chiaramente che non c’è una
stima personale.

Decisioni: la base `est_rpe` resta quella di `vbt`; il modello personale vive lato FuegoLAB,
per istanza, dopo una soglia minima di serie valide; shrinkage forte verso la base; mostra
sempre base + personale + numero serie; la calibrazione non modifica gli snapshot già salvati
(le nuove analisi nascono con il valore disponibile, le vecchie restano come sono).

## Material

- `vbt_analyses` / `workout_sets` / `vbt_captures` (ticket 253–254), `VbtAnalysisDto`
  (`rpeBase`, `rpePersonal`, note), `buildVbtNotes`; `gymService.getHistory` per accesso alle
  serie/storico.
- `plugins/fitness/server/vbtService.ts` (dove creare l’analisi e popolare `VbtAnalysisDto`),
  `routes/vbt.ts`, `shared/src/fitness.ts`, `plugins/fitness/server/tools/gymTools.ts` (ticket
  256), `plugins/fitness/server/skill/palestra/SKILL.md`; PWA ticket 255 (`VbtCaptureView` già
  predisposta per mostrare `rpePersonal` se presente).
- Dati reali: almeno ~10 serie misurate con RPE dichiarato (ticket 258 e successive) per la
  verifica sul campo; per i test servono dataset sintetici.

## Cosa fare

### 1. Dataset di calibrazione
Per l’istanza corrente, considerare le serie **working/backoff/amrap decorse**? semplice:
tutte le `workout_sets` non `warmup`, collegate a una capture VBT (`vbt_capture_id` non null),
con `rpe` utente non null (1–10) e uno snapshot `vbt_analyses source = "capture"` valido
(non una rianalisi). Escludere:
- serie con `reps` utente ≤0 o `weightKg` non valido;
- analisi con `est_rpe` base nullo (nessuna stima) o `reps` sistema 0;
- eventuali flag di analisi non pulita? Tenere la riga ma documentare; i valori anomali
  (`anomalous`, `sensor_slip`) vanno esclusi dalle feature se mancano MCV/VL.
Le rianalisi (`source: "reanalyze"`) non entrano nel training: non devono poter cambiare il
modello addestrato.

Feature per riga (dallo snapshot capture, non da rianalisi):
- `vl_frac = mcv_last_ms / mcv_best_ms - 1` (fallback `velocity_loss_mcv_pct / 100`; se manca
  baseline → riga esclusa);
- `mcv_avg_norm = mcv_avg_ms / 0.5` (scala tipica ~0.5 m/s);
- `load_frac = weightKg / e1rmKg` se `e1rmKg > 0`, altrimenti `0` (carico relativo; se manca
  l’1RM si usa 0 e si documenta);
- target: `d = rpe_utente - est_rpe_base`.
Soglia: `VBT_RPE_MIN_SETS = 10` righe valide; sotto soglia `rpePersonal = null` e nessun
modello. Con ≥10 il modello si addestra al volo (dataset piccolo, query DB) e si salva nei
campi della nuova analisi (o, se serve una migration additiva, `vbt_analyses`/tabella
calibrazione; meglio evitare tabelle nuove se i dati bastano).

### 2. Modello (deterministico, spiegabile)
Regressione ridge sul residuo:
`d ≈ b0 + b1*x1 + b2*x2 + b3*x3` con `x = [vl_frac, mcv_avg_norm, load_frac]`;
- penalizzazione L2 forte sui coefficienti delle feature (`lambda = 5`, b0 non penalizzato o
  penalizzato poco), soluzione in forma chiusa (4×4, nessuna dipendenza nuova);
- clamp del residuo previsto a ±2.0 RPE, e del risultato finale a `[1, 10]`, arrotondato a
  passi di 0.5 (stessa scala usata dalla UI per l’RPE);
- se i dati non hanno variazione sufficiente (matrice singolare/feature costanti), usa ridge
  regolarizzato → residuo ~0 → personale ≈ base (non inventare);
- costante di versione (`rpeModelVersion: "ridge-v1"`) e `nSets` salvati/inclusi nel DTO;
- nessuna chiamata LLM, nessun modello esterno, risultato identico a parità di dati.

### 3. Integrazione nel referto e nei tool
- `VbtAnalysisDto`: `rpeBase` (sempre), `rpePersonal` (`number | null`), `rpePersonalN`
  (`number`), `rpeModelVersion` (se personale); per le analisi nuove salvarlo nello snapshot;
  per `gym_vbt_get_analysis` sulle vecchie mostrare `rpePersonal` solo se presente nello
  snapshot (non ricalcolare a sorpresa una vecchia analisi).
- Note deterministiche (`buildVbtNotes`): se personale presente aggiungere/frasare “stima
  personale X su N serie” accanto alla base; se assente, dire solo base/nessuna stima personale
  (niente messaggio di errore).
- PWA ticket 255: la strip metriche mostra RPE base e, se presente, `personale X su N serie`;
  nel campo RPE la riga `Sistema: base · personale …` usa gli stessi dati; senza personale non
  mostra un valore finto. Lo storico/serie salvata mostrano il valore registrato al momento
  della cattura (snapshot), non un ricalcolo retroattivo.
- Skill `palestra`/tool 256: spiegare che la personale è una stima appresa dalle serie
  dichiarate, non un dato misurato; citare base e personale quando disponibili.

### 4. Test
- Dataset sintetico sotto soglia (<10) → `rpePersonal: null`;
- 10 serie valide con residuo sistematico (es. utente sempre −1 rispetto alla base) → personale
  vicino a base−1, clampato/arrotondato, `rpePersonalN=10`;
- outlier/rumore → ridge non esplode, previsione entro ±2 dalla base;
- righe escluse: warmup, rpe nullo, senza capture, rianalisi, altra istanza; cancellare una
  serie cambia il dataset; rianalisi non cambia il modello;
- determinismo e `rpeModelVersion`; integrazione `VbtAnalysisDto`/note/tool; test UI se
  applicabile (la PWA mostra personale solo se presente).
- Regressione: serie senza VBT invariate; `bun test plugins/fitness`, typecheck, build verdi.

## Acceptance / Done when

1. Con ≥10 serie valide il referto e DTO espone `rpePersonal` + `rpePersonalN` accanto a
   `rpeBase`; sotto soglia resta `null` senza messaggi fuorvianti.
2. La calibrazione usa solo serie collegate a snapshot `capture`, è deterministica, leggibile e
   documentata (formula, soglia, clamp, versione).
3. Nessuna sovrascrittura di snapshot/serie; nessun impatto sulle serie senza VBT; test verdi.
4. Skill/tool aggiornati per leggere e spiegare base vs personale; nessun avvio/stop cattura.

## Risks

- **RPE dichiarato = stima per default** (scelta del 2026-12-27 in 255: il campo parte da
  `rpePersonal ?? rpeBase` e l'utente lo corregge solo se serve): in molti set `rpe_utente`
  coinciderà con la stima, quindi `d = rpe_utente - est_rpe_base ≈ 0` dominerà il dataset e il
  modello imparerà a confermare sé stesso. In 259: distinguere i set in cui l'utente ha
  davvero cambiato il valore (o registrare se l'ha toccato) e trattare i confermati come
  evidenza debole / peso ridotto; documentarlo nella nota del referto.
- Pochi dati (10–20 serie) e forte confondimento carico/rep range: il ridge/shrinkage deve
  restare prudente; non presentare la personale come verità e non scendere sotto la soglia.
- Feature mancante (load/e1rm assente): il modello deve degradare con `load_frac=0` e dirlo nei
  test, non rompersi.
- RPE dichiarato incoerente (es. 8 sempre): il modello non deve imparare un bias assurdo; clamp
  e shrinkage limitano, ma il report deve documentare i limiti.
