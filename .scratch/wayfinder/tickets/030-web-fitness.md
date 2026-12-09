---
id: 030
title: "Web App Fitness: 5 slot, dieta, live workout, metriche (M2)"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [025, 028]
milestone: M2
created: 2026-12-08
closed: 2026-12-09
---

## Question

L'app Fitness ha la sua shell a 5 slot e le sue viste, riusando chat e HITL del Core senza riscriverli.

## Material

- `docs/spec/03-fitness.md` (sezione *UX*)
- `docs/source/transcript.txt:7046-7865` (bottom bar, flusso 2-tap, viste)
- `docs/spec/05-web.md` (contratti del Core)

## Lavoro

1. `manifest.ts` con **due agenti** (`gym-coach`, `dietitian`) e badge distinti.
2. Shell a 5 slot: `Chat · Dieta · [▶] · Storico · Metriche`, con il bottone centrale che riapre il
   workout attivo o la home rapida (nuovo / copia precedente / avvia programmato) e l'«Annulla» per gli
   avvii per sbaglio.
3. `LiveWorkoutView`: gruppo muscolare → esercizio (+ variante) → peso precompilato con la micro-riga
   del motivo; ogni serie con `Stepper` per kg/reps/RPE (0.5) e aggiornamento del carico suggerito per la
   serie successiva.
4. `DietDashboardView`: target del giorno, piano settimanale, ricette salvate, spunta pasti, check-in.
5. `MetricsView`: progressione e1RM, tabella 1–10 RM per variante, badge di stallo per esercizio e
   gruppo.
6. `WorkoutHistoryView`: lista piatta dei workout passati, clonabili e ispezionabili.
7. Renderer HITL: `gym.template`, `gym.exercise_tuning`, `diet.plan_patch`, `diet.recipe`,
   `diet.daily_log`.

## Done when

- dalla chat del Coach propongo un template, lo confermo, e lo ritrovo come workout programmato.
- in Live: aggiungo un esercizio in due tap, il peso è precompilato e la motivazione è visibile.
- loggando una serie a RPE alto il carico suggerito per la successiva scende.
- il Nutrizionista propone una ricetta con macro calcolati e la card la salva nel ricettario.

## Risks

- Le viste Fitness sono la parte in cui è più facile reintrodurre «card dentro card»: il tema è flat.

## Resolution (verificato da me)

`typecheck` 0 · `bun test` **132 pass** · `build web` ok · E2E Chromium mobile+desktop.

`frontendApps` contiene **entrambe** le app (`booksManifest`, `fitnessManifest`): è il primo Launcher
multi-app, e la prima app **multi-agente** (il picker del `+` si attiva perché `agents.length > 1`).

I 6 renderer HITL corrispondono **esattamente** ai 6 `actionType` reali del backend:
`gym.template`, `gym.exercise_tuning`, `diet.plan_patch`, `diet.recipe`, `diet.daily_log`,
`fitness.profile_upsert`.

Viste: `FitnessApp` (5 slot con play centrale), `LiveWorkoutView` (flusso 2-tap con peso precompilato dal
motore e micro-riga del motivo), `DietDashboardView`, `MetricsView` (stalli, 1–10 RM, ACWR con
`insufficient_data`), `WorkoutHistoryView`.
