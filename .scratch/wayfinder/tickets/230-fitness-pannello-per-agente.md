---
id: 230
title: "Fitness: pannello per agente — Palestra (Allenamento · Storico · Metriche · Corpo) e Nutrizione (Oggi · Piano · Ricette · Corpo)"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: null
---

## Question

`FitnessApp.tsx` passa un `panel` unico con 4 tab (Live · Dieta · Storico · Metriche) a **entrambi**
gli agenti, e dentro Dieta ce ne sono altre 4: 8 superfici e due barre. Il core sa già fare il
pannello per agente (ticket 195; Media e Files): dichiarare i due `panel` nel manifest, spostare le
viste, una vista `Corpo` condivisa. Il prototipo (227) è il riferimento visivo.

## Material

- `plugins/fitness/web/{FitnessApp.tsx,manifest.ts}`, `components/{LiveWorkoutView,MetricsView,WorkoutHistoryView,DietDashboardView}.tsx`,
  `fitnessApi.ts`, `fitnessUtils.ts`, `hitl/fitnessHitlRenderers.tsx`.
- Guscio: `web/src/core/layout/{AppWorkspace.tsx,shell.ts}` (`activePanel`, `panelSlugs`),
  precedente `plugins/media/web/{manifest.ts,MusicaPanel.tsx}` e test
  `plugins/media/web/__tests__/mediaRailPanels.test.tsx`; `plugins/files/web/manifest.ts`.
- `DESIGN.md` D2/D5/D7; prototipo `.scratch/proto/fitness-v2.html`.

## Acceptance / Done when

1. `manifest.ts` dichiara il `panel` di `gym-coach` (label **Palestra**) e di `dietitian` (label
   **Nutrizione**); il pannello condiviso sparisce.
2. Due componenti di pannello: **PalestraPanel** con `UnderlineTabs` in testa (Allenamento ·
   Storico · Metriche · Corpo) e **NutrizionePanel** (Oggi · Piano · Ricette · Corpo). Una sola
   barra di tab per pannello; niente tab del guscio.
3. `Corpo` è **una sola vista** (componente unico) montata dai due pannelli: profilo e check-in in
   lettura (la scrittura è di 231/236).
4. Le viste attuali sono spostate o spezzate, non duplicate: `DietDashboardView` si divide in Oggi /
   Piano / Ricette; `MetricsView` e `WorkoutHistoryView` nel pannello Palestra; `LiveWorkoutView`
   diventa quella di 232. Il codice orfano si cancella.
5. URL e rail: `/fitness/a/gym-coach/…` mostra Palestra, `…/dietitian/…` mostra Nutrizione; cambiando
   agente dal rail cambia il pannello (test come `mediaRailPanels.test.tsx`: cambio agente, slug in
   URL, niente pannello condiviso).
6. `bun run ui:check`, `bun run typecheck`, `bun test`, `bun run build:web` verdi; controllate a 390
   e 1440 (tema chiaro e scuro).

## Risks

- Le viste oggi leggono dati e Invalidazioni proprie (`useFitnessKeys`): dopo lo split ogni pannello
  deve continuare a invalidare dopo HITL (`onActionsCommitted`).
- Il guscio disegna le tab solo per il pannello condiviso: verificare che con i due `panel` non
  resti una barra vuota.
- Nuove stringhe solo in `strings.it.ts`.
