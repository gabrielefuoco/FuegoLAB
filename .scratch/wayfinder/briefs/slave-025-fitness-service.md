Sei un ingegnere backend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
L'app Fitness esiste: due agenti con permessi distinti, 16 tool, due system prompt, i suoi handler HITL e
le route REST. Chiude il ticket `025` in `.scratch/wayfinder/tickets/025-fitness-service-e-tool.md`.

PERIMETRO — lavori in parallelo con un altro agente
Tuo: `server/src/apps/fitness/{gymService.ts,dietService.ts,tools/,prompts.ts,hitlHandlers.ts,index.ts}`,
`shared/src/fitness.ts`, e la riga di registrazione in `server/src/core/registry/index.ts`.
Non toccare `core/auth/*` (un altro agente ci sta lavorando **ora**, sui token API), `core/db/schema.ts`
(idem), `core/chat/*`, `core/hitl/*`, `apps/books/*`, `gymEngine.ts`/`dietEngine.ts` (chiusi e testati:
importali, non modificarli).
**Non eseguire `bun run db:generate`**: lo schema fitness è già migrato (13 tabelle) e l'altro agente sta
generando una migration sua. Se ti serve una colonna, segnalalo nel report invece di aggiungerla.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/025-fitness-service-e-tool.md` — comprese le sezioni in fondo.
2. `docs/spec/03-fitness.md` — la **matrice dei 16 tool** riscritta (il transcript a riga 7293-7350 è
   illeggibile), le due tabelle di permessi, l'addendum in fondo.
3. `docs/research/fitness-engines-report.md` — cosa ti danno i motori (firme) e cosa resta a te.
4. `docs/research/food-seed-report.md` — come si interroga `foods` e come si risolve un barcode.
5. `server/src/core/registry/types.ts` — `BackendAppDefinition`, `BackendAgentDefinition`, `HitlHandler`
   (con `payloadSchema`, `resolveAssets`, `cleanup`). Leggilo: il motore HITL è già fatto.
6. `docs/research/hitl-report.md` e `docs/research/chat-sse-report.md` per i contratti già in uso.

LAVORO
1. **`gymService.ts` e `dietService.ts`** — TypeScript puro, `userId` primo argomento. Ogni metodo che
   riceve un **id di una riga che ha un padrone** (`exerciseId`, `variantId`, `templateId`, `workoutId`,
   `recipeId`, `foodId` custom) deve **verificare la proprietà** e restituire `NOT_FOUND` (mai
   `FORBIDDEN`: non si rivela l'esistenza). È il buco G-37: SQLite accetterebbe l'id altrui.
2. **16 tool**, divisi per agente come da matrice:
   - `gym-coach`: `gym_list_exercises`, `gym_get_history`, `gym_get_metrics`, `gym_propose_template`
     (HITL), `gym_propose_exercise_tuning` (HITL);
   - `dietitian`: `diet_search_foods`, `diet_get_plan_and_recipes`, `diet_calculate_recipe`,
     `diet_get_nutrition_state`, `diet_propose_plan_update` (HITL), `diet_propose_recipe` (HITL),
     `diet_propose_daily_log` (HITL);
   - cross-space **read-only**: il coach legge `diet_get_nutrition_state`; il nutrizionista legge
     `gym_get_metrics` e `gym_get_today_schedule`.
   Ogni tool dichiara `label` leggibile (serve alla pillola di stato nel client) e uno schema TypeBox.
   I tool HITL usano `ctx.emitHitlProposed` e **non** scrivono nel dominio.
3. **`prompts.ts`** — due system prompt separati: il Coach non parla di macro se non per la fatica, il
   Nutrizionista non modifica i carichi. Entrambi sanno di poter **leggere** l'ambito dell'altro e di non
   poterlo **scrivere**. Nel prompt del Nutrizionista scrivi esplicitamente che la ricerca per nome è
   **locale** (OpenFoodFacts per nome è chiuso agli anonimi) e che i numeri li calcola il motore, non lui.
4. **`hitlHandlers.ts`** — `gym.template`, `gym.exercise_tuning`, `diet.plan_patch`, `diet.recipe`,
   `diet.daily_log`: schema di validazione del payload, scrittura filtrata per `userId`, transazione solo
   SQLite sincrona (niente I/O), e `result` utile alla ricevuta.
5. **`index.ts`** — `BackendAppDefinition` con **due agenti** (`gym-coach`, `dietitian`) e i loro
   `toolNames` espliciti, route REST di supporto alle viste (`/api/fitness/exercises`, `/workouts`,
   `/plans`, `/recipes`, `/checkins`, `/foods`), e registrazione nel registry.
6. **`shared/src/fitness.ts`** — DTO e tipi dei payload HITL condivisi con il frontend (ticket 030).

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → i 100 esistenti verdi, più i nuovi.
- test di **segregazione**: l'array di tool di `gym-coach` contiene `diet_get_nutrition_state` e **non**
  `diet_propose_*`; il contrario per `dietitian`. È la sola difesa contro «il Nutrizionista che programma
  allenamenti».
- test: ogni tool HITL crea una pending e **non** modifica il dominio; confermandola (con il motore HITL
  vero) il dominio cambia e `result` è coerente.
- test: `logSet` con un `exerciseId` dell'utente B → `NOT_FOUND`.
- test: `diet_calculate_recipe` restituisce macro calcolati dal motore, coerenti con gli ingredienti.
- le due app (`books`, `fitness`) convivono nel registry senza `actionType` in collisione.

OUTPUT
`docs/research/fitness-service-report.md` (max ~70 righe): elenco dei 16 tool con agente e scope, i 5
`actionType`, le route REST, la tabella dei test, e l'esatto elenco di cosa deve fornire la UI (ticket 030).
Ultima riga: `REPORT: fitness-service — <una riga con l'esito>`, poi stampa solo quella.
