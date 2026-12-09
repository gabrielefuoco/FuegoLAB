---
id: 025
title: "Fitness: domain service, 16 tool, 2 prompt, REST"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [019, 020, 024, 026]
milestone: M2
created: 2026-12-08
closed: 2026-12-09
---

## Question

Due agenti con permessi distinti: `gym-coach` scrive sulla palestra, `dietitian` sulla dieta, e ognuno
**legge** l'ambito dell'altro in sola lettura.

## Material

- `docs/spec/03-fitness.md` (matrice dei tool riscritta: il transcript `:7293-7350` è illeggibile per
  estrazione, vedi G-17b)
- `docs/source/transcript.txt:7046-7865` (schema, UX, CLI)
- motori del ticket 024

## Lavoro

1. `gymService.ts` e `dietService.ts` in TypeScript puro: CRUD esercizi/varianti/template/workout/serie,
   piani/ricette/log/check-in; ogni metodo prende `userId` come primo argomento e non accetta mai un
   `userId` dal payload.
2. `tools/gymTools.ts`: `gym_list_exercises`, `gym_get_history`, `gym_get_metrics`,
   `gym_propose_template` (HITL), `gym_propose_exercise_tuning` (HITL), + `diet_get_nutrition_state`
   in sola lettura.
3. `tools/dietTools.ts`: `diet_search_foods`, `diet_get_plan_and_recipes`, `diet_calculate_recipe`,
   `diet_get_nutrition_state`, `diet_propose_plan_update` (HITL), `diet_propose_recipe` (HITL),
   `diet_propose_daily_log` (HITL), + `gym_get_metrics` e `gym_get_today_schedule` in sola lettura.
4. `prompts.ts`: due system prompt separati. Il Coach non parla di macro se non per la fatica; il
   Nutrizionista non modifica i carichi. Entrambi sanno di poter leggere l'altro ambito, e nessuno dei
   due può scriverlo.
5. `hitlHandlers.ts`: `gym.template`, `gym.exercise_tuning`, `diet.plan_patch`, `diet.recipe`,
   `diet.daily_log` — ognuno con validazione del payload e scrittura su `userId`.
6. `index.ts`: `BackendAppDefinition` con **due agenti**, route REST di supporto alle viste (esercizi,
   workout, piani, ricette, check-in) e registrazione nel registry.
7. Test di permesso: `gym-coach` non può chiamare un tool di scrittura dieta e viceversa (verificabile
   perché i tool sono costruiti per agente: testare che l'array non li contenga).

## Done when

- `gym-coach` vede `diet_get_nutrition_state` e **non** `diet_propose_*`; viceversa per `dietitian`.
- ogni tool HITL crea una pending e non scrive nel dominio.
- confermare una `diet.recipe` produce una ricetta con macro **calcolati dal motore**, coerenti con gli
  ingredienti.
- le due app (`books`, `fitness`) convivono nello stesso registry senza collisioni di `actionType`.

## Risks

- Il confine di scrittura è la sola difesa contro «il Nutrizionista che si mette a programmare
  allenamenti»: se un tool finisce nell'array sbagliato, nessun test se ne accorge a meno che non lo si
  scriva.

## Note dalla review (2026-12-08)

La review del red team ha trovato il vettore di fuga più sottile:
`nutrition_logs.recipeId`, `workout_exercises.exerciseId` e `variantId` sono FK verso righe che hanno un
`userId`. SQLite accetta l'id dell'utente B senza fiatare. Quindi:

- ogni metodo di `gymService`/`dietService` che riceve un id referenziato deve verificare che la riga
  appartenga a `userId` **prima** di usarlo, e restituire `NOT_FOUND` (non `FORBIDDEN`, per non
  rivelare l'esistenza);
- i tool HITL validano gli id nel payload con la stessa regola (vedi ticket 020);
- test dedicato: l'utente A non può loggare una serie su un `exerciseId` di B.

Aggiungere anche `shared/src/fitness.ts` con i DTO e i contratti REST di `/api/fitness/*`: il ticket ne
aveva bisogno ma non li elencava.

## Resolution (verificato da me)

`typecheck` 0 · `bun test` **114 pass** · `backendApps` = `[booksBackendApp, fitnessBackendApp]`.

I 16 tool sono in `apps/fitness/tools/{gymTools,dietTools}.ts`; i due system prompt, i 5 handler HITL e le
route REST sono al loro posto. `shared/src/fitness.ts` contiene i DTO per il frontend.

Il test che conta di più esiste ed è nominato: **«segregazione tool per agente: gym-coach e dietitian hanno
permessi isolati»** — cioè il Nutrizionista non può programmare allenamenti e il Coach non può riscrivere
il piano alimentare. È l'unica difesa contro l'agente che esce dal suo ambito.

L'isolamento G-37 è implementato nei service: un `exerciseId`/`recipeId` di un altro utente restituisce
`NOT_FOUND`.

## Nota per il ticket 030 (Web Fitness)

Le viste dovranno consumare: `shared/src/fitness.ts` (DTO), le route `/api/fitness/*`, e i 5 `actionType`
(`gym.template`, `gym.exercise_tuning`, `diet.plan_patch`, `diet.recipe`, `diet.daily_log`) per i renderer
del carosello. Il manifest deve dichiarare **due agenti**.
