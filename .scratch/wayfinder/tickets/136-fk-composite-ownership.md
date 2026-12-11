---
id: 136
title: "Ownership strutturale: FK composite (id, user_id) su workout_exercises e nutrition_logs"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H3
created: 2026-12-11
closed: 2026-12-11
---

## Question

Le FK di dominio puntano a righe che hanno un proprietario, ma la FK non include `user_id`:
`workout_exercises.exerciseId` accetta l'id dell'utente B, `nutrition_logs.recipeId` pure,
`foods` è globale con `userId` nullable. Oggi la difesa è "ogni service verifica la proprietà",
cioè opt-in: un service nuovo che dimentica il controllo crea un riferimento cross-utente che
nessun test intercetta.


> Nota: il numero della migrazione lo assegna `drizzle-kit generate` al momento della
> generazione. `0005` è di 127; questa parte dal numero successivo disponibile.

## Material

- Review senior: [Q14 — Ownership nelle FK](../../../docs/reviews/senior-2026-12-11/Q14-ownership-nelle-fk.txt) (migrazione con rebuild delle figlie, `UNIQUE(id, user_id)` sui
  padri, rebuild delle figlie, `CHECK`/trigger per `foods` e `recipes`)
- `plugins/fitness/server/schema.ts`, `plugins/fitness/server/gymService.ts`,
  `dietService.ts`, `fitnessService.ts`
- Ticket *Profilo fitness dell'utente e catalogo esercizi* (ownership nei service)

## Acceptance / Done when

- `UNIQUE INDEX (id, user_id)` sui padri (`workouts`, `exercises`, `exercise_variants`,
  `recipes`);
- `workout_exercises` e `nutrition_logs` ricostruite con `user_id` popolato dal padre e FK
  composite `(exercise_id, user_id)` / `(recipe_id, user_id)`;
- `foods`: `user_id` NULL per i globali, obbligatorio per i custom, con `CHECK` coerente;
- migrazione provata su una **copia dell'`app.db` di produzione** con
  `PRAGMA foreign_key_check;` e `PRAGMA integrity_check;` prima del deploy;
- test: l'utente B non può referenziare un esercizio/ricetta di A (`NOT_FOUND`, non
  `FORBIDDEN`); i globali restano referenziabili; i service esistenti verdi.

## Risks

- SQLite richiede table-rebuild per aggiungere FK: è la migrazione più rischiosa del piano.
  Va eseguita con `PRAGMA foreign_keys=OFF` gestito dal runner e verificata su copia reale.
- Un rebuild sbagliato perde righe: contare prima/dopo per tabella e salvare il conteggio nel
  ticket.
- Le FK composite non sostituiscono i controlli di ownership nei service: li rendono impossibili
  da dimenticare, ma la lettura resta da filtrare.

## Resolution

Commit `da83ea9`, integrato il 2026-12-11. Migrazione `0009`: `UNIQUE(id, user_id)` sui quattro
padri, rebuild di `workout_exercises` (user_id denormalizzato + 3 FK composite) e `nutrition_logs`
(FK composita su ricetta, trigger di nullify), trigger di ownership su `foods`/`food_preferences`,
preflight con 4 assert prima di toccare lo schema. Scoperta e aggirata la trappola vera: con le FK
attive `DROP TABLE workout_exercises` esegue un DELETE implicito e la CASCADE di `workout_sets`
cancella tutte le serie; `defer_foreign_keys` non basta, quindi backup della figlia in tabella
d'appoggio e reinserimento dopo il rename. Conteggi righe identici, `foreign_key_check` vuoto,
`integrity_check` ok; +? test (`fkOwnership`). Master 480 pass + 1 skip.
