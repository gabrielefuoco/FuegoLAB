---
id: 024
title: "Fitness: schema di dominio, gymEngine, dietEngine, test"
label: wayfinder:task
status: open
assignee: null
blocked_by: [015, 016]
milestone: M2
created: 2026-12-08
closed: null
---

## Question

I due motori deterministici esistono, sono testati e non fanno una singola chiamata LLM.

## Material

- `docs/source/transcript.txt:7046-7865` (schema condiviso gym+diet)
- `docs/source/transcript.txt:8100-9305` (`gymEngine.ts`, `dietEngine.ts` completi + suite `bun:test`)
- `docs/spec/03-fitness.md` (formule, 4 controlli, metriche)
- difetti: `docs/spec/90-gaps.md` G-18

## Lavoro

1. `apps/fitness/schema.ts`: tutte le tabelle del transcript, `timestamp_ms`, `userId` su ognuna,
   indici come specificato.
2. `gymEngine.ts`: `estimateE1RM`, `weightForTarget`, `build1to10RMTable`, `calculateSessionFatigue`,
   `suggestInitialLoad` (i 4 controlli), `suggestNextSetLoad`, `computeExerciseMetrics` (progressione,
   stallo, severità), ACWR.
3. `dietEngine.ts`: TDEE con Katch-McArdle quando c'è il BF, **formula NEAT esplicita e
   dimensionalmente sensata** (G-18), target macro con proteine su LBM, redistribuzione sgarri,
   `calculateRecipe` con scaling a porzioni tonde.
4. Test `bun:test` per: e1RM inversa esatta, tabella 1–10 RM monotona, fatica con secondari a 0.45 e
   clamp 0.35, ognuno dei 4 controlli isolato, autoregolazione tra serie, stallo (3 casi: plateau, calo,
   falso positivo), ACWR con `insufficient_data`, TDEE su un caso noto, sgarri che tornano sul bilancio
   settimanale, scaling che non produce grammature assurde.

## Done when

`bun test server/src/apps/fitness` verde; i motori non importano né Hono né Pi; ogni formula ha un test
con numeri scritti a mano nel test (non calcolati dal codice stesso).

## Risks

- Un test che confronta la funzione con se stessa non dimostra nulla: i valori attesi vanno scritti a
  mano dal PDF o calcolati a parte.
- La formula NEAT del transcript, presa alla lettera, produce numeri implausibili: va definita, non
  copiata.

## Note dalla review (2026-12-08)

Isolamento: la review del red team ha notato che `workout_exercises`,
`workout_sets` e le altre tabelle di dettaglio **non hanno `userId`**, e che `foods` è globale ma può
contenere alimenti `source: "custom"` creati da un utente. Due conseguenze da fissare qui, dove i motori
e lo schema nascono:

- le tabelle di dettaglio ereditano l'isolamento dalla riga padre (`workouts.user_id`,
  `recipes.user_id`), ma **ogni service che accetta un id la cui riga padre ha un `userId` deve
  verificarlo**;
- `foods` deve avere `userId` nullable: `NULL` per CREA/OpenFoodFacts (condivisi), obbligatorio per
  `custom`.

I motori restano puri e non fanno query: il controllo sta nei service, ma la colonna va decisa nello
schema di questo ticket.
