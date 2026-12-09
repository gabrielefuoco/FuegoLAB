# Report Motori Fitness & Schema (Ticket 024)

## File prodotti
- `server/src/apps/fitness/schema.ts`: 13 tabelle (`fitness_profiles`, `body_checkins`, `exercises`, `exercise_variants`, `workout_templates`, `workouts`, `workout_exercises`, `workout_sets`, `foods`, `food_preferences`, `recipes`, `nutrition_plans`, `nutrition_logs`) con `timestamp_ms`, FK e indici; `foods.userId` nullable (G-38) e tabelle di dettaglio isolate via riga padre (G-37).
- `server/src/apps/fitness/gymEngine.ts` e `dietEngine.ts`: TypeScript puro, zero chiamate LLM. Grep `import|hono|pi-coding-agent|@earendil-works|fetch\(` su entrambi i file: **0 match**.
- `server/drizzle/0001_quick_hiroim.sql` (+ meta): migration Drizzle generata e committata.

## Decisioni G-18 (NEAT e regola dati minimi ACWR)
1. **Formula NEAT esplicita (`dietEngine.ts`)**: `neatKcal = WORK_NEAT_KCAL[workActivity] + avgDailySteps * 0.00045 * weightKg`, dove `WORK_NEAT_KCAL` vale `{ sedentary: 150, light: 300, moderate: 500, heavy: 750 }` kcal/gg e `0.00045` è `kcal / (kg · passo)` (pari a `~0.60 kcal/(kg·km)` con passo da `0.75 m`, o `0.045 kcal/(kg·100 passi)`).
   *Esempio numerico* (uomo 29 anni, `180 cm`, `90 kg`, `19% BF`, `sedentary`, `8000 passi/gg`, `4 × 75 min`): `LBM = 72.9 kg` → `BMR = 370 + 21.6·72.9 = 1945 kcal`; `workNEAT = 150`; `stepsNEAT = 8000 · 0.00045 · 90 = 324 kcal`; `workoutAvg = 4·75·5.5·(90/80)/7 = 265 kcal`; `TEF (+10%) = 268 kcal` → **`TDEE = 2952 kcal`**.
2. **Regola dati minimi ACWR (`gymEngine.ts`)**: `computeMuscleACWR` restituisce `{ acwr: 0, status: "insufficient_data" }` se nella finestra di 28 giorni manca almeno una delle tre condizioni: (a) `>= 3` date di sessione distinte, (b) `>= 1` serie allenante nella finestra cronica precedente `[7, 28)` giorni (evita il falso picco `acwr = 4.0` nella prima settimana), (c) carico cronico settimanale `>= 1` serie pesata/settimana.
   *Esempio numerico*: con 1 sessione da 8 serie `@ RPE 8` (`10.4` serie pesate) o 2 sessioni in settimane diverse → `status: "insufficient_data"`, `acwr: 0`; con 3 settimane a 4 serie `@ RPE 8` (`15.6`) + settimana corrente da 12 serie `@ RPE 9` (`17.4`) → `chronic = 8.25`, `acute = 17.4`, `acwr = 2.11` → `status: "high_fatigue"`.

## Test eseguiti (`bun test server/src/apps/fitness`: 14/14 pass · `bun test`: 93/93 pass · `bun run typecheck`: exit 0)
| Test (`fitnessEngines.test.ts`, tutti i valori attesi calcolati a mano) | Esito |
| --- | --- |
| e1RM a RPE 10 esatto e round-trip inverso `estimateE1RM` ↔ `weightForTarget` | pass |
| Tabella 1–10 RM monotona decrescente e arrotondata a `2.5 kg` | pass |
| Fatica intra-sessione: warmup ignorato, secondari `0.45`, clamp `0.35` | pass |
| `suggestInitialLoad` Controllo 1 isolato (+1/+2 inc, scarico −1 inc) | pass |
| `suggestInitialLoad` Controllo 2 isolato (fresco +5 kg, affaticato −5 kg, sotto `0.08` invariato) | pass |
| `suggestInitialLoad` Controllo 3 isolato (variante `leverageFactor 0.9` con/senza fatica) | pass |
| `suggestInitialLoad` Controllo 4 isolato (cambio rep range `8 → 5` e soppressione Controllo 1) | pass |
| `suggestNextSetLoad` autoregolazione intra-sessione (RPE alto/basso, sotto/sopra range, ok) | pass |
| `computeExerciseMetrics` 3 casi di stallo (plateau `moderate`, calo `high`, falso positivo) + pendenza | pass |
| `computeMuscleACWR` (G-18): `insufficient_data` (0/1/2 sess., solo 7gg), `high_fatigue`, `optimal`, `undertrained` | pass |
| `estimateTDEE` caso noto `90 kg / 19% BF` Katch-McArdle (`2952`) e fallback Mifflin (`2887`) | pass |
| `buildNutritionTargets` redistribuzione sgarri (`2 × 600 kcal`, bilancio settimanale `16910` vs `16933`) | pass |
| `calculateRecipeMacros`, `scaleRecipeToKcal` e `calculateRecipe` con porzioni tonde `5 g` / `10 g` | pass |
| Migration Drizzle SQLite (`FK`, `timestamp_ms`, `foods.userId` nullable, cascade dettaglio) | pass |

## Cosa resta al ticket 025 (service + tool)
1. `gymService.ts` e `dietService.ts` puri su `userId`, verificando ownership delle FK verso righe padre (`workouts`, `exercises`, `exercise_variants`, `recipes`, `foods` custom, G-37/G-38).
2. `tools/gymTools.ts` (5 tool gym + `diet_get_nutrition_state` read-only) e `tools/dietTools.ts` (7 tool diet + `gym_get_metrics` / `gym_get_today_schedule` read-only), con test di segregazione per agente.
3. `prompts.ts`, `hitlHandlers.ts` (5 action type), `index.ts` (2 agenti + REST `/api/fitness/*` + registry) e `shared/src/fitness.ts`.

REPORT: fitness-engines — Schema Fitness (13 tabelle, timestamp_ms, foods.userId nullable, migration committata) e motori puri gymEngine/dietEngine completati con regole G-18: typecheck exit 0, 14/14 test fitness e 93/93 test totali verdi.
