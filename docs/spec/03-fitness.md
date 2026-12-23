# 03 · App Fitness (`appId: "fitness"`)

Riferimento codice: `transcript.txt:7046-7865` (schema, motori, matrice tool, UX, CLI) e
`transcript.txt:8100-9305` (implementazione completa dei due motori + suite di test).

Due agenti, un DB di dominio condiviso, due motori deterministici. L'LLM **non fa mai i conti**:
sceglie alimenti, abbinamenti, stagionalità e gestione abitudini; il codice calcola TDEE, macro,
e1RM, fatica e carichi.

## Confini di prodotto (mappa 12, grilling 2026-12-23)

- L'app è **prima un consulente, poi uno strumento quotidiano**; la consulenza resta sempre aperta.
- I due agenti sono **una squadra**: scrittura isolata, lettura incrociata come nella tabella qui
  sotto; il **corpo** (profilo, check-in) è terreno comune.
- **Un pannello per agente** (regola del ticket 195): **Palestra** (Coach) con `Allenamento ·
  Storico · Metriche · Corpo`, **Nutrizione** (Nutrizionista) con `Oggi · Piano · Ricette · Corpo`.
  `Corpo` è una sola vista condivisa. La tab `Alimenti` non esiste più.
- Il **Nutrizionista è chat-first**: il pannello legge, la chat scrive (pasti, peso, profilo, piano)
  con card HITL; nel pannello chip che aprono la chat con la frase pronta.
- Il **Coach è un banco di lavoro**: apre su oggi; in sessione mostra l'esercizio corrente grande e
  la serie si registra in un tap (prescrizione del motore, RPE a 0,5); recupero con timer per
  esercizio; fine sessione con RPE di sessione (0,5) e nota; dopo 4 ore una sessione dimenticata si
  chiude da sola, l'agente stima RPE e durata e lo dice con una notifica (nessun messaggio in chat).
- **I dati sono dell'istanza** (`instance_id`): «Palestra» è un'istanza **personale**. Non
  condividere una Palestra con un'altra persona: chi è membro vede profilo, peso, pasti e schede
  dello stesso corpo.
- Catalogo alimenti: **CREA eTCA 2019** automatico (900 voci italiane), USDA base 126 di riserva,
  OpenFoodFacts su barcode (validato e in cache), custom per istanza, attribuzione in UI.
- Dettaglio e ticket: `.scratch/wayfinder/map-12-fitness-v2.md` (ticket 226–238); prototipo in
  `.scratch/proto/fitness-v2.html`.

## Due agenti

| id          | nome           | scrive su                                   | legge (cross-space)         |
| ----------- | -------------- | ------------------------------------------- | --------------------------- |
| `gym-coach` | Coach Palestra | esercizi, varianti, template, workout, serie | `diet_get_nutrition_state`  |
| `dietitian` | Nutrizionista  | piano, ricette, log pasti, check-in          | `gym_get_metrics`, `gym_get_today_schedule` |

Scrittura isolata, lettura incrociata. Esempio reale: «sono fermo sulla panca inclinata da 3
settimane» → il Coach legge lo stallo, l'ACWR delle spalle **e** la 6ª settimana di cut a −500 kcal,
e propone un micro-deload invece di «spingi di più».

## Schema (tutte le tabelle con `userId`)

**Condiviso**
```ts
fitness_profiles  userId(pk)→user, sex, birthYear, heightCm, currentWeightKg, estimatedBfPct,
                  targetBfPct, targetWeightKg, avgDailySteps, workActivity, weeklyWorkouts,
                  avgWorkoutMinutes, estimatedTdeeKcal, goalType('cut'|'recomp'|'maintain'|'bulk'), updatedAt
body_checkins     id, userId, date, weightKg, bfPct, waistCm, energyLevel(1-5), notes, createdAt
```

**Palestra**
```ts
exercises          id, userId, name, primaryMuscle, secondaryMusclesJson, equipment,
                   defaultRepMin/Max/Target, defaultTargetRpe, loadIncrementKg, archived
exercise_variants  id, userId, exerciseId→exercises, name, isDefault, leverageFactor (1.0 base,
                   <1 più dura es. fermo 2s, >1 più vantaggiosa), repMin/Max/Target,
                   targetLoadKg, rmProfileJson (cache tabella 1–10 RM), updatedAt
workout_templates  id, userId, name, itemsJson, notes, updatedAt
workouts           id, userId, templateId?, title, status('planned'|'active'|'completed'),
                   scheduledFor, startedAt, endedAt, sessionRpe, notes
workout_exercises  id, workoutId→workouts, exerciseId→exercises, variantId→exercise_variants,
                   orderIndex, repMin/Max/Target, targetRpe, preExerciseFatigue
workout_sets       id, workoutExerciseId→workout_exercises, setNumber,
                   setType('warmup'|'working'|'backoff'|'amrap'), weightKg, reps, rpe, e1rmKg, createdAt
```

**Dieta**
```ts
foods              id, source('crea'|'openfoodfacts'|'custom'), externalCode, name, category,
                   kcal/protein/carbs/fat/fiberPer100g, seasonMonthsJson, defaultPortionG
                   uq (source, externalCode) — tabella globale, non per utente
food_preferences   id, userId, foodId?, keyword?, preference('exclude'|'priority')
recipes            id, userId, name, mealSlot('breakfast'|'snack'|'lunch'|'dinner'),
                   ingredientsJson [{foodId,name,grams,scalable}], instructions,
                   totalKcal, proteinG, carbsG, fatG (calcolati dal motore, mai dall'LLM),
                   prepMinutes, tagsJson, updatedAt
nutrition_plans    id, userId, name, active, trainingDayTargetsJson, restDayTargetsJson,
                   cheatConfigJson, weeklyTemplateJson, createdAt, updatedAt
nutrition_logs     id, userId, date, mealSlot(+'cheat'), recipeId?, description,
                   adherence('on_plan'|'modified'|'cheat'), kcal, proteinG, carbsG, fatG, createdAt
```

## gymEngine — formule

```
e1RM       = W · (1 + (reps + RIR) / 30),  RIR = 10 − RPE        (Epley estesa)
W_target   = e1RM / (1 + (reps + RIR) / 30)                        (inversa esatta)
tabella    rm ∈ [1..10] con RPE 10, arrotondata a loadIncrementKg
fatica     F_m = Σ 0.045 · (0.6 + 0.4·(clamp(RPE,6,10) − 5)/5)     primario k=1, secondario k=0.45
           clamp finale a [0, 0.35]  (penalità massima sul carico ~8.75%)
```

`suggestInitialLoad` applica **i 4 controlli** richiesti:

| # | Controllo | Effetto |
| - | --------- | ------- |
| 4 | cambio rep range (≥2 rep di differenza sul target) | ricalcola dal `lastE1rm` con `weightForTarget` |
| 1 | rep target superato **e** RPE ≤ target | +1 incremento (+2 se margine RPE ≥ 1.5); se RPE dell'ultima sessione ≥ target+1 → −1 incremento |
| 2 | differenza di fatica muscolare (ordine nella sessione) | `×(1 + ΔF·0.25)`, attivo se `|ΔF| ≥ 0.08` |
| 3 | variante senza storico | `e1RM_base × leverageFactor_ratio`, poi adattamento a fatica se `F ≥ 0.08` |

`suggestNextSetLoad` (autoregolazione intra-sessione): +0.5 RPE sopra target → −2% di carico
(arrotondato all'incremento), reps sotto il minimo → −1 incremento, oltre il rep max a RPE ≤ target →
+1/+2 incrementi, RPE ≥ 1 sotto target con reps nel range → +1 incremento.

`computeExerciseMetrics`: progressione = pendenza lineare degli `bestE1rmKg` per sessione,
normalizzata in %/30 giorni. **Stallo** se nelle ultime 3 sessioni consecutive `Δe1RM ≤ 1.5%` **e**
(RPE cresciuto ≥ 0.5 **o** RPE finale ≥ 9.0); severità `high` se calo > 1.5% o RPE ≥ 9.5.

ACWR per gruppo muscolare: volume pesato su RPE degli ultimi 7 giorni / media settimanale degli ultimi
28. `> 1.35` + calo e1RM ⇒ segnale di deload. Serve una regola di dati minimi (vedi fog della mappa).

## dietEngine

1. **TDEE iniziale**: se c'è `estimatedBfPct` usa Katch-McArdle (`BMR = 370 + 21.6·LBM`) — molto più
   onesto di Mifflin su un soggetto allenato; aggiunge NEAT da passi/lavoro e la spesa media degli
   allenamenti settimanali su 7 giorni.
2. **Target**: cut su soggetto allenato ≈ −15/20%; proteine ancorate alla LBM (2.2–2.5 g/kg LBM),
   grassi minimi 0.7–0.8 g/kg, resto carboidrati (più alti nei giorni di allenamento).
3. **Sgarri redistribuiti**: `mealsPerWeek × bufferKcalPerMeal` vengono sottratti dai giorni restanti,
   così il bilancio settimanale resta in deficit reale senza conti a mente.
4. **Scaling ricette**: `calculateRecipe(ingredients)` legge i macro da `foods`, e riscala gli
   ingredienti marcati `scalable` per centrare i macro dello slot con porzioni tonde (multipli di 5/10 g,
   mai «73.4 g di pasta»).

## I 16 tool

La tabella del transcript (7293–7350) è illeggibile per via dell'estrazione: va riscritta come lista
esplicita in `server/src/apps/fitness/tools/`.

**Coach Palestra**
| Tool | Tipo | Scopo |
| ---- | ---- | ----- |
| `gym_list_exercises` | read | catalogo esercizi, varianti, RM e carichi target |
| `gym_get_history` | read | sessioni passate con serie e RPE |
| `gym_get_metrics` | read | progressione e1RM, stalli, volume/fatica per gruppo, ACWR |
| `gym_propose_template` | HITL | crea/aggiorna un template o programma una sessione futura |
| `gym_propose_exercise_tuning` | HITL | cambio rep range, variante, carico target o deload per uscire da uno stallo |
| `diet_get_nutrition_state` | read cross-space | settimane di deficit, trend peso/BF 14gg, sgarri recenti |

**Nutrizionista**
| Tool | Tipo | Scopo |
| ---- | ---- | ----- |
| `diet_search_foods` | read | DB locale CREA/BDA + fallback OpenFoodFacts, rispetta esclusioni, segnala stagionalità |
| `diet_get_plan_and_recipes` | read | piano attivo, ricette salvate, log della giornata |
| `diet_calculate_recipe` | read (calcolo) | macro esatti e scaling prima di proporre |
| `diet_get_nutrition_state` | read | target attivi, deficit, trend |
| `diet_propose_plan_update` | HITL | piano iniziale, cambio target, giorni sgarro, slot settimanali |
| `diet_propose_recipe` | HITL | salva/modifica ricetta con macro certificati dal motore |
| `diet_propose_daily_log` | HITL | registra pasto, sgarro o check-in peso/BF |
| `gym_get_metrics` | read cross-space | volume, e1RM e fatica per modulare i carboidrati |
| `gym_get_today_schedule` | read cross-space | oggi è giorno di allenamento o rest? quali gruppi? |

## UX (M2)

Bottom bar a 5 slot: `Chat · Dieta · [▶ Play] · Storico · Metriche`. Il `+` della chat apre il picker
agente già pronto nel Core (perché `agents.length > 1`), e ogni riga della cronologia porta il badge
dell'agente. Flusso 2-tap per loggare un esercizio: gruppo muscolare → esercizio (+ variante) → peso
precompilato da `suggestInitialLoad` con una micro-riga sul perché. Ogni serie usa lo stesso `Stepper`
del Core per kg/reps/RPE (step 0.5).

## CLI

Vedi `04-cli.md`. Tutta la logica sta nei domain service: la CLI è un wrapper sottile.

## Addendum — verifiche del 2026-12-09

**Schema `foods` esteso** (emerso dai dataset reali, vedi `docs/research/food-data.md`):
`prepState` (`raw`|`cooked`) · `densityGPerMl` + `displayUnit` (i liquidi) · `fetchedAt` (TTL 30 giorni per
la cache dei barcode). Le celle `"tr"` di CREA vanno normalizzate a `0` all'import.

**Attenzione, cambia il disegno del Nutrizionista**: la ricerca testuale di OpenFoodFacts è **chiusa agli
anonimi** (`/api/v2/search` e `/cgi/search.pl` rispondono con un muro di login). `diet_search_foods` deve
cercare **prima nel DB locale**, e il fallback online è **per barcode**, non per nome.

**Fonti**: primaria CREA (eTCA 2019, 900 alimenti, citazione obbligatoria, import via script non
committato), seed minimo committato da **USDA (CC0)**, fallback per barcode **OpenFoodFacts** (ODbL).
`seasonMonthsJson` non esiste nei dataset: va derivato da una mappa statica italiana.

**Ricerca alimenti (ticket 144)**: `diet_search_foods` e `GET /api/fitness/diet/foods` chiamano solo
`dietService.searchFoods(userId, params)` — nessuno costruisce SQL o rifiltra. Sotto le 5.000 righe in
`foods` la ricerca resta `LIKE '%token%'` (CREA ~900); sopra, `foods_fts` (FTS5, `bm25`, accenti
ignorati) con lo stesso ordine finale del service. Soglia, misure e piani in
`docs/spec/09-soglie-sqlite.md` §2.1.

**Formule fissate** (prima non specificate, vedi G-18):
`neatKcal = WORK_NEAT[workActivity] + avgDailySteps · 0.00045 · weightKg` con `WORK_NEAT` 150/300/500/750;
ACWR risponde `insufficient_data` senza ≥3 date di sessione, ≥1 serie nella finestra `[7,28)` e carico
cronico ≥1 serie/settimana.
