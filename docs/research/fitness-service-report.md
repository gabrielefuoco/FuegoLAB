# Fitness Service, Tool & REST Report (Ticket 025)

## File prodotti e registrazione
- `shared/src/fitness.ts` (+ export in `shared/src/index.ts`, `shared/package.json`)
- `server/src/apps/fitness/{gymService.ts,dietService.ts,prompts.ts,hitlHandlers.ts,index.ts}`
- `server/src/apps/fitness/tools/{shared.ts,gymTools.ts,dietTools.ts,index.ts}`
- Registrato `fitnessBackendApp` in `server/src/core/registry/index.ts` (coabita con `booksBackendApp`, nessuna collisione di `actionType`).

## Tool per agente e scope (15 assegnazioni / 13 tool distinti)
| Agente | Tool | Tipo / Scope |
| --- | --- | --- |
| `gym-coach` | `gym_list_exercises`, `gym_get_history`, `gym_get_metrics` | Read Palestra |
| `gym-coach` | `gym_propose_template`, `gym_propose_exercise_tuning` | Write HITL Palestra |
| `gym-coach` | `diet_get_nutrition_state` | Read cross-space Dieta |
| `dietitian` | `diet_search_foods` (locale + OFF barcode), `diet_get_plan_and_recipes`, `diet_calculate_recipe`, `diet_get_nutrition_state` | Read / Calc Dieta |
| `dietitian` | `diet_propose_plan_update`, `diet_propose_recipe`, `diet_propose_daily_log` | Write HITL Dieta |
| `dietitian` | `gym_get_metrics`, `gym_get_today_schedule` | Read cross-space Palestra |

*(Nota: la tabella originale contava `16 tool`, ma le righe uniche effettive in `03-fitness.md` sono 6 + 9 assegnazioni per 13 nomi distinti.)*

## I 5 `actionType` HITL (tutti sync in `db.transaction`, `userId` filtrato)
1. `gym.template` (`GymTemplatePayload` → `GymTemplateResult`): salva/aggiorna template e opzionalmente schedula workout `planned`.
2. `gym.exercise_tuning` (`GymExerciseTuningPayload` → `GymExerciseTuningResult`): aggiorna rep range, `targetLoadKg` (arrotondato) e `defaultTargetRpe`.
3. `diet.plan_patch` (`DietPlanPatchPayload` → `DietPlanPatchResult`): crea/aggiorna `nutrition_plans` con target calcolati da `dietEngine`.
4. `diet.recipe` (`DietRecipePayload` → `DietRecipeResult`): ricalcola sempre i macro via `dietEngine.calculateRecipeMacros` prima di salvare.
5. `diet.daily_log` (`DietDailyLogPayload` → `DietDailyLogResult`): union `kind: "meal" | "checkin"` (verifica ownership `recipeId` → `NOT_FOUND`).

## Route REST `/api/fitness/*`
- Profilo & Metriche: `GET/PUT /fitness/profile`, `GET /fitness/metrics`, `GET /fitness/suggest-load`, `GET /fitness/nutrition-state`
- Palestra: `GET/POST /fitness/exercises`, `GET/PATCH /fitness/exercises/:id`, `POST /fitness/exercises/:id/variants`, `GET /fitness/templates`, `GET/POST /fitness/workouts`, `GET /fitness/workouts/{active,today,:id}`, `POST /fitness/workouts/:id/{start,complete,exercises,sets}`, `DELETE /fitness/workouts/:id`, `DELETE /fitness/sets/:setId`
- Dieta: `GET /fitness/plans`, `GET /fitness/plans/active`, `GET/POST /fitness/recipes`, `POST /fitness/recipes/calculate`, `GET/DELETE /fitness/recipes/:id`, `GET/POST /fitness/logs`, `DELETE /fitness/logs/:id`, `GET/POST /fitness/checkins`, `GET/POST /fitness/foods`, `GET /fitness/foods/:id`, `GET/POST /fitness/food-preferences`, `DELETE /fitness/food-preferences/:id`

## Test (`bun run typecheck`: exit 0 · `bun test`: 114/114 verdi, 7 nuovi in `fitnessService.test.ts`)
| Test | Esito |
| --- | --- |
| Segregazione tool (`gym-coach` vs `dietitian`), `toolNames` e `label` | pass |
| Registry (`books` + `fitness` senza collisioni `actionType`) e prompt | pass |
| G-37 `logSet` con `exerciseId` utente B → `NOT_FOUND` (404) | pass |
| G-37/G-38 isolamento `workoutExerciseId`, `recipeId`, `foodId` custom, 401/404 REST | pass |
| Tutti i 5 tool HITL: pending non scrive, `confirmAction` committa con `result` e ricalcolo `diet.recipe` | pass |
| `diet_calculate_recipe`: scaling con porzioni tonde a 5 g coerenti | pass |
| REST `/api/fitness/*` e2e (esercizi, workout, `nextSetSuggestion`, metrics, foods, checkins) | pass |

## Cosa deve fornire la UI (Ticket 030)
1. **Manifest (`web/src/apps/fitness/manifest.ts`)**: `appId: "fitness"`, 2 agenti (`gym-coach`, `dietitian`) con badge distinti per il picker e la cronologia.
2. **Shell 5 slot**: `Chat · Dieta · [▶ Play] · Storico · Metriche`; `[▶]` apre `GET /fitness/workouts/active` o crea/clona/avvia (`POST /fitness/workouts`, `POST /fitness/workouts/:id/start`) con «Annulla» (`DELETE /fitness/workouts/:id`).
3. **`LiveWorkoutView`**: picker 2-tap (`GET /fitness/exercises`), `POST /fitness/workouts/:id/exercises` (mostra `loadSuggestion.suggestedWeightKg` + `reasons`), `Stepper` kg/reps/RPE (0.5), `POST /fitness/workouts/:id/sets` (aggiorna serie successiva con `nextSetSuggestion`), `POST /fitness/workouts/:id/complete`.
4. **`DietDashboardView`**: `GET /fitness/nutrition-state`, `GET /fitness/plans/active`, `GET/POST /fitness/recipes` (+ `/calculate`), spunta pasti (`POST /fitness/logs`), check-in (`POST /fitness/checkins`), ricerca locale/barcode (`GET /fitness/foods`).
5. **`WorkoutHistoryView` & `MetricsView`**: `GET /fitness/workouts?status=completed` (clonabile via `cloneFromWorkoutId`), `GET /fitness/metrics` (e1RM, tabella 1–10 RM, badge stallo e ACWR).
6. **5 Renderer HITL (`shared/src/fitness.ts`)**: `gym.template`, `gym.exercise_tuning`, `diet.plan_patch`, `diet.recipe`, `diet.daily_log` (gestendo `kind: "meal" | "checkin"`).

REPORT: fitness-service — Implementati gymService/dietService con isolamento G-37/G-38, 2 agenti segregati, 5 handler HITL sincroni, route REST /api/fitness/*, shared DTO e 7 nuovi test: typecheck exit 0 e 114/114 test verdi.
