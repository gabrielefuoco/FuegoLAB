Sei un ingegnere che scrive motori di calcolo. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
I due motori deterministici di Fitness esistono, sono testati, e non fanno **una sola** chiamata LLM.
Chiude il ticket `024` in `.scratch/wayfinder/tickets/024-motori-fitness.md`.

PERIMETRO
Tuo: `server/src/apps/fitness/**` (schema, `gymEngine.ts`, `dietEngine.ts`, test). Non toccare `core/*`,
`apps/books/*`, `shared/*` (se serve un tipo nuovo, aggiungilo in un file tuo sotto `apps/fitness/`).

IL CODICE DI PARTENZA ESISTE GIÀ, quasi completo
`docs/source/transcript.txt:8100-9305` contiene `gymEngine.ts` e `dietEngine.ts` **per intero**, con le
formule, i `clamp`, gli arrotondamenti e una suite `bun:test` di riferimento. Il tuo lavoro è: portarlo,
**correggerlo dove i documenti dicono che è sbagliato**, e completarlo dove manca.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/024-motori-fitness.md` — comprese le sezioni in fondo.
2. `docs/spec/03-fitness.md` — sezione *gymEngine* (le quattro formule e i 4 controlli) e *dietEngine*.
3. `docs/spec/90-gaps.md` voce **G-18**: le due cose **non** specificate che devi decidere tu, con un test
   che le fissi:
   - il termine NEAT del transcript (`0.04 kcal · kg · passi/100`) non è dimensionalmente coerente: va
     definita una formula concreta e sensata, documentata con un esempio numerico;
   - ACWR senza regola di dati minimi: cosa restituisce con 1 o 2 sessioni? Deve esistere
     `status: "insufficient_data"` sotto soglia.
4. `docs/source/transcript.txt:7046-7865` — lo schema condiviso gym+diet e la descrizione della UX.

LAVORO
1. `apps/fitness/schema.ts` — tutte le tabelle del transcript (shared: `fitness_profiles`,
   `body_checkins`; palestra: `exercises`, `exercise_variants`, `workout_templates`, `workouts`,
   `workout_exercises`, `workout_sets`; dieta: `foods`, `food_preferences`, `recipes`, `nutrition_plans`,
   `nutrition_logs`), con `timestamp_ms`, indici come specificato e foreign key.
   **Correzioni obbligatorie**: `foods` ha `userId` **nullable** (`NULL` per CREA/OpenFoodFacts,
   obbligatorio per `source: "custom"`), e ogni tabella di dettaglio resta isolata tramite la riga padre
   (vedi il ticket *Contratti di integrità*, G-38).
2. `apps/fitness/gymEngine.ts` — `estimateE1RM`, `weightForTarget`, `build1to10RMTable`,
   `calculateSessionFatigue`, `suggestInitialLoad` (i 4 controlli, con la precedenza del transcript:
   cambio rep range → rep target/RPE → fatica/ordine → variante), `suggestNextSetLoad`,
   `computeExerciseMetrics` (progressione, stallo, severità), ACWR con `insufficient_data`.
3. `apps/fitness/dietEngine.ts` — TDEE (Katch-McArdle quando c'è il BF stimato, altrimenti fallback),
   **formula NEAT esplicita**, target macro con proteine ancorate alla LBM e grassi minimi,
   redistribuzione settimanale degli sgarri, `calculateRecipe` con scaling a porzioni tonde (5/10 g).
4. Test `bun:test` in `apps/fitness/__tests__/`: i valori attesi **scritti a mano** nel test, non
   calcolati chiamando la funzione stessa. Almeno: inversa di e1RM, tabella 1-10 RM monotona, fatica con
   secondari a 0.45 e clamp 0.35, ognuno dei 4 controlli isolato, autoregolazione tra serie, tre casi di
   stallo (plateau, calo, falso positivo), ACWR con dati insufficienti, TDEE su un caso noto con numeri
   verosimili, sgarri che tornano sul bilancio settimanale, scaling che non produce grammature assurde.
5. Esegui `bun run db:generate` per la parte fitness e **committa** la migration.

VERIFICA
- `bun run typecheck` → exit 0; `bun test` → verde, e i 79 test esistenti **non** devono rompersi.
- i motori non importano né Hono né il Pi SDK: solo TypeScript puro (verificalo con un grep e scrivilo nel
  report).
- ogni formula ha un test con numeri indipendenti.
- `bun test server/src/apps/fitness` da solo passa.

OUTPUT
`docs/research/fitness-engines-report.md` (max ~60 righe): le due formule che hai dovuto definire (NEAT e
regola ACWR) con l'esempio numerico, tabella dei test, e cosa resta al ticket 025 (service + tool).
Ultima riga: `REPORT: fitness-engines — <una riga con l'esito>`, poi stampa solo quella.
