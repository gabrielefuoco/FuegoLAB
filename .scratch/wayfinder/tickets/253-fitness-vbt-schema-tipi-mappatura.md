---
id: 253
title: "Fitness VBT: schema, tipi condivisi e mappatura esercizio → profilo movimento"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M20
created: 2026-12-27
closed: 2026-12-27
---

## Question

Predisporre i dati per la misura VBT in FuegoLAB: profilo movimento esplicito sugli esercizi,
catture VBT e snapshot di analisi immutabili, collegamento alla serie utente, tipi condivisi
per server e PWA. Nessuna chiamata a bridge/analyzer in questo ticket.

Decisioni: mappatura esplicita (niente fuzzy matching), sei profili supportati dal modulo
`vbt` (`chest_press`, `curl`, `lateral_raise`, `overhead_press`, `pushdown`, `row`), sistema e
utente mai sovrascritti.

## Material

- `plugins/fitness/server/schema.ts` (tabelle `exercises`, `exercise_variants`, `workouts`,
  `workout_exercises`, `workout_sets`), `plugins/fitness/server/seed/exercisesCatalog.ts`
  (`FITNESS_EXERCISES_CATALOG`, id `cat:<instance>:<slug>`), migration fino a `0030`.
- `plugins/fitness/server/routes/schemas.ts` (`CreateExerciseSchema`, `UpdateExerciseSchema`,
  `CreateVariantSchema`, `LogSetSchema`), `routes/gym.ts`, `gymService.ts`
  (`toExerciseDto`, `logSet`, `hydrateWorkouts`).
- `shared/src/fitness.ts` (`ExerciseDto`, `ExerciseVariantDto`, `WorkoutSetDto`,
  `LogSetRequest`, `LogSetResponse`).
- Contratto analyzer (altro repo): `airpods-vbt/docs/VBT-ANALYZER.md`; profili
  `airpods-vbt/vbt/profiles.py`; formato CSV e output `measurements/` per i campi.
- Prototipo B approvato:
  `C:\Users\gabri\APP\airpods-vbt\.scratch\proto-fuegolab-vbt\index.html`.

## Cosa fare

### 1. Migration additiva (es. `0031_fitness_vbt.sql`)
Seguire lo stile delle migration esistenti e il DDL/ownership per istanza (FK composite dove
serve; test di integrità come `fkOwnership.test.ts`).

- `exercises.vbt_profile TEXT NULL`;
- `exercise_variants.vbt_profile TEXT NULL` (override facoltativo della variante; il profilo
  effettivo è `variant.vbt_profile ?? exercise.vbt_profile`).
- Nuova tabella `vbt_captures`:
  `id` (PK), `instance_id` (FK), `workout_id`, `workout_exercise_id`, `exercise_id`,
  `variant_id` (nullable), `vbt_profile` (text), `height_cm`, `load_kg` (nullable),
  `bridge_session_id` (unique/index), `status`/`phase`, `csv_path` (nullable),
  `started_at`, `ended_at`, `error` (nullable), `created_at`.
- Nuova tabella `vbt_analyses` (snapshot immutabili):
  `id` (PK), `capture_id` (FK cascade), `instance_id` (FK), `source` (`capture` | `reanalyze`),
  `params_json`, `analysis_json` (JSON completo `vbt analyze`), `system_reps`,
  `rpe_base`, `rpe_personal` (nullable, se disponibile al momento),
  `rom_avg_cm`, `mcv_avg_ms`, `vl_pct`, `notes_json` (o note deterministiche),
  `created_at`; indice `(capture_id, created_at)`.
  L'analisi iniziale della cattura è `source: "capture"`; una rianalisi aggiunge una nuova riga
  senza modificare la precedente.
- `workout_sets.vbt_capture_id TEXT NULL REFERENCES vbt_captures(id) ON DELETE SET NULL` +
  indice univoco parziale (una cattura collegata a una sola serie).
- Backfill del profilo per gli esercizi di catalogo già presenti: gli id sono
  `cat:<instanceId>:<slug>`; aggiornare `vbt_profile` dove null in base alla mappa sotto.

### 2. Mappa seed (esplicita, in `seed/exercisesCatalog.ts`)
Tabella unica e testata, riusata sia per nuove istanze sia per backfill:
- `overhead_press`: `military-press-bilanciere`, `lento-avanti-manubri`
- `chest_press`: `chest-press-macchina`, `panca-piana-bilanciere`, `panca-inclinata-bilanciere`,
  `panca-piana-manubri`, `panca-inclinata-manubri`
- `curl`: `curl-bilanciere`, `curl-bilanciere-ez`, `curl-alternato-manubri`,
  `hammer-curl-manubri`, `curl-ai-cavi-bassi`
- `lateral_raise`: `alzate-laterali-manubri`, `alzate-laterali-ai-cavi`
- `pushdown`: `pushdown-ai-cavi-corda`, `pushdown-ai-cavi-barra`
- `row`: `rematore-bilanciere`, `rematore-manubrio-singolo`, `pulley-basso`, `t-bar-row`

Gli esercizi custom fuori mappa restano `vbt_profile: null` (nessuna `Misura`). Aggiornamento
del profilo esplicito via PATCH esercizio e creazione variante (schema TypeBox aggiornato;
valori ammessi i sei profili o `null`).

### 3. Tipi condivisi (`shared/src/fitness.ts`)
- `VBT_PROFILE_KEYS` (i sei) + tipo `VbtProfile`;
- `ExerciseDto.vbtProfile: VbtProfile | null`, `ExerciseVariantDto.vbtProfile: VbtProfile | null`;
- `CreateExerciseRequest/UpdateExerciseRequest/CreateVariantRequest` accettano `vbtProfile?`;
- `VbtCapturePhase` (`connecting|ready|live|closing|analyzing|result|error|cancelled`),
  `VbtCaptureDto`, `VbtLiveStatusDto` (`reps`, `hz`, `phase`, …), `VbtAnalysisDto` (params,
  `systemReps`, `rpeBase`, `rpePersonal`, `romAvgCm` (nullable se non affidabile), `romReliable`,
  `romFallback`, `romSource`, `mcvAvgMs`, `vlPct`, `reps[]`, `notes[]`, `quality`/flag,
  `analysisId`, `createdAt`), `VbtSetSummaryDto` per la riga serie;
- `LogSetRequest.vbtCaptureId?: string`, `WorkoutSetDto.vbt?: VbtSetSummaryDto | null`.

### 4. Service/types plumbing minimo
- `gymService` espone il profilo effettivo nell’`ExerciseDto` e nei DTO sessione/serie, e
  permette `logSet` con `vbtCaptureId` (validazione completa nel ticket 254: qui i tipi/campi e
  i test di lettura/scrittura di base).
- Test di migration/schema: colonne presenti, backfill idempotente, FK/ownership, unicità del
  legame `vbt_capture_id`, tipi condivisi.

## Acceptance / Done when

1. Migration applicata su DB pulito e su DB con istanze/esercizi esistenti; backfill dei profili
   di catalogo corretto e idempotente; nessun dato esistente modificato oltre al nuovo campo.
2. `ExerciseDto`/`WorkoutSetDto`/`LogSetRequest` aggiornati e usati da API/UI senza rompere i
   chiamanti attuali (campi opzionali/nullable).
3. Test: mapping seed (tutti i sei profili, slug sconosciuti null), PATCH profilo con
   validazione, variante override, ownership/istanza, vincoli `vbt_captures`/`vbt_analyses`/
   `workout_sets.vbt_capture_id`.
4. `bun run typecheck` e `bun test plugins/fitness` verdi; migration attesa aggiornata nei test
   che elencano le migration.
5. Nessuna rotta VBT nuova in questo ticket (solo schema/tipi/seed); nessuna modifica a
   `DESIGN.md`/UI.

## Risks

- Migration su DB reali con esercizi già seminati: il backfill deve usare l’id di catalogo ma
  non toccare esercizi custom omonimi; verificare prima con query di conteggio.
- Aggiungere campi a `ExerciseDto`/`WorkoutSetDto` può rompere test di snapshot/contratti:
  aggiornarli mantenendo i valori esistenti.
- Non inventare profili per esercizi non supportati (es. squat): restano `null` finché non c’è
  uno studio dedicato.

## Resolution

Chiuso il 2026-12-27 (`7d4c455`). Migration `0031_fitness_vbt.sql` con `exercises.vbt_profile` e
`exercise_variants.vbt_profile`, `vbt_captures` (FK composite per istanza, `bridge_session_id`
nullable con indice univoco parziale, colonna `phase`), `vbt_analyses` immutabili (trigger
`BEFORE UPDATE` → ABORT, `source` capture|reanalyze, indice `(capture_id, created_at)`),
`workout_sets.vbt_capture_id` (`ON DELETE SET NULL`, indice univoco parziale, ownership via
trigger perché `workout_sets` non ha `instance_id`) e backfill idempotente dei 20 slug di
catalogo. Mappa `CATALOG_VBT_PROFILES` unica in `seed/exercisesCatalog.ts`; tipi shared
(`VbtProfile`, `VbtCapturePhase`, `VbtCaptureDto`, `VbtLiveStatusDto`, `VbtAnalysisDto` con
`romReliable`/`romFallback`/`romSource`, `VbtSetSummaryDto`, `vbtCaptureId`, `WorkoutSetDto.vbt`)
e plumbing `gymService` (profilo effettivo in `WorkoutExerciseDto`, summary nella serie con
`romAvgCm` null se `rom_reliable` non è vero, `logSet` con `vbtCaptureId`).
Verifica: `bun run typecheck` 0; `bun test plugins/fitness` 120 pass; test core (FK ownership,
journal migration, table boundary) 43 pass. Nessuna rotta VBT nuova, nessuna UI.
