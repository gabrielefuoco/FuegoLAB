# Report Profilo Fitness & Catalogo Esercizi (Ticket 033)

## Firme Service & Catalogo
- `server/src/apps/fitness/fitnessService.ts` (`createFitnessService`, `fitnessService`):
  - `getProfile(userId): FitnessProfileDto | null`
  - `upsertProfile(userId, patch): FitnessProfileDto` — valida range (`currentWeightKg`/`targetWeightKg` 30–300, `heightCm` 120–230, `estimatedBfPct`/`targetBfPct` 3–60, `avgDailySteps` 0–50000, `weeklyWorkouts` 0–14, `avgWorkoutMinutes` 0–360, `birthYear` 1920..anno-14) con `AppError("VALIDATION", ..., 400)` che nomina il campo; calcola `estimatedTdeeKcal` via `dietEngine.estimateTDEE`.
  - `estimateProfileTdee(profile): ProfileTdeeEstimateResult` — ritorna esito tipizzato (`missing_profile` | `insufficient_data` | `ok: true` con breakdown), senza lanciare né dividere per zero.
  - `profileCompleteness(profile): ProfileCompletenessDto` — elenca `missingRequired`, `missingRecommended`, `nextFieldToAsk` e `tdeeFormulaAvailable`.
  - `seedExercisesForUser(userId)` / `ensureExercisesSeeded(userId)` — delegati a `seed/exercisesCatalog.ts`.
- `dietService.ts` delega `getProfile`/`upsertProfile` a `fitnessService` e ricalcola il TDEE nei check-in; `gymService.listExercises` auto-seeda il catalogo al primo accesso se l'utente ha 0 esercizi.
- `shared/src/fitness.ts`: aggiunte additive (`FITNESS_MUSCLE_GROUPS`, `ProfileCompletenessDto`, `ProfileTdeeEstimateResult`, `FitnessProfileUpsertPayload`, `FitnessProfileUpsertResult`, `fitness.profile_upsert`).

## Tool & HITL (`dietitian` vs `gym-coach`)
- Aggiunto **`diet_propose_profile_setup`** al Nutrizionista + actionType **`fitness.profile_upsert`** in `hitlHandlers.ts` (propone card HITL senza scrivere sul DB, accetta `bfUnknown: true` per fallback Mifflin-St Jeor).
- `diet_get_nutrition_state` e `diet_get_plan_and_recipes` includono `profileCompleteness`; `diet_propose_plan_update` blocca con messaggio esplicito sui campi mancanti se il profilo è assente/incompleto.
- `DIETITIAN_SYSTEM_PROMPT` avvia l'onboarding una domanda alla volta (mai form, mai inventare BF/TDEE).
- **`gym_propose_profile_setup` NON aggiunto**: `gymEngine`/`gymService` operano su carichi/reps/RPE/incrementi e non usano peso/altezza/TDEE; il Coach legge già `diet_get_nutrition_state` in sola lettura, preservando il confine scrittura dieta↔palestra.

## Catalogo Esercizi (`seed/exercisesCatalog.ts` · `bun run seed:exercises`)
- **50 esercizi** idempotenti per utente (`cat:<userId>:<slug>` + controllo nome normalizzato per coesistere con esercizi custom via `POST /fitness/exercises`) con variante `Standard` (`leverageFactor: 1.0`) e `loadIncrementKg` 2.5 / 2 / 1.25:
  - `chest` (6) · `back` (7) · `shoulders` (6) · `biceps` (5) · `triceps` (5) · `quads` (6) · `hamstrings` (5) · `glutes` (5) · `calves` (5).

## Verifiche (`bun run typecheck`: exit 0 · `bun test`: 127/127 pass, 0 fail)
- `fitnessProfileAndCatalog.test.ts` (7/7 pass): profilo mancante/parziale tipizzato, caso noto `90 kg / 19% BF` → `2952 kcal` e fallback Mifflin → `2887 kcal`, range fuori soglia con nome campo, catalogo 50 esercizi / 9 gruppi non vuoti, `seedExercisesForUser` idempotente + custom + auto-seed per utente, `diet_propose_profile_setup` HITL (pending→confirm), guardia `diet_propose_plan_update` e `GET /fitness/profile/completeness`.
- `bun run --cwd server seed:exercises` verificato su SQLite migrato (idempotente).

## Cosa deve mostrare la UI (Ticket 030)
1. **Card HITL `fitness.profile_upsert`** (`FitnessProfileUpsertPayload`/`Result`): riepilogo campi modificati, stato `bfUnknown` («Mifflin fallback»), badge `computedTdeeKcal` e conferma/modifica inline.
2. **Stato profilo (`GET /fitness/profile/completeness`)**: banner discreto in `DietDashboardView` se `!completeness.complete` che invita a completare in chat, più vista riepilogo TDEE/formula attiva.
3. **Griglia 2-tap `LiveWorkoutView`**: 9 gruppi da `FITNESS_MUSCLE_GROUPS`, lista esercizi già popolata al primo `GET /fitness/exercises`, più pulsante rapido per creare esercizi custom (`POST /fitness/exercises`).

REPORT: profile — Implementati fitnessService (range validation, completeness, TDEE via motore), catalogo idempotente da 50 esercizi su 9 gruppi, tool HITL diet_propose_profile_setup (fitness.profile_upsert) e onboarding Nutrizionista: typecheck exit 0 e 127/127 test verdi.
