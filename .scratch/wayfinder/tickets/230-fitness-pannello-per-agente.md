---
id: 230
title: "Fitness: pannello per agente — Palestra (Allenamento · Storico · Metriche · Corpo) e Nutrizione (Oggi · Piano · Ricette · Corpo)"
label: wayfinder:task
status: closed
assignee: pi
blocked_by: []
milestone: M18
created: 2026-12-23
closed: 2026-12-23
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

## Resolution

Chiuso il 2026-12-23.

Cosa è cambiato:

1. **Manifest** (`plugins/fitness/web/manifest.ts`): `gym-coach` → `panel: { label: "Palestra",
   component: PalestraPanel }`, `dietitian` → `panel: { label: "Nutrizione", component:
   NutrizionePanel }` (lazy, come Media). `FitnessApp` non passa più nessun `panel` condiviso al
   guscio.
2. **Due pannelli** (`PalestraPanel.tsx`, `NutrizionePanel.tsx`): `UnderlineTabs` in testa (D7) con
   quattro sezioni ciascuno — `Allenamento · Storico · Metriche · Corpo` e `Oggi · Piano · Ricette ·
   Corpo`. `Corpo` è la stessa `CorpoView` (`CorpoPanel.tsx`) nei due pannelli, in lettura: profilo
   (sesso, età, altezza, peso, BF, obiettivo, passi, lavoro, allenamenti, TDEE + formula) e
   check-in (`GET /fitness/checkins`), con stati di caricamento e di errore.
3. **Viste spostate, non duplicate**: `DietDashboardView` (1217 righe) si è diviso in `OggiView.tsx`
   (target, pasti, peso/trend, spunta rapida, check-in recenti, fogli «Registra pasto» e
   «Check-in»), `PianoView.tsx` e `RicetteView.tsx` (filtro per pasto, foglio ricetta);
   `MetricsView` e `WorkoutHistoryView` stanno nel pannello Palestra; `LiveWorkoutView` resta (232).
   La tab `Alimenti` (ricerca locale + barcode) è uscita: la ricerca alimenti la fa l'agente in chat
   (`diet_search_foods`), come deciso in 226, e `Alimenti` non è fra le quattro sezioni; dal client
   è sparita anche `searchFoods` e dal catalogo le stringhe orfane.
4. **Bozza → chat** (`fitnessDraftContext.ts`): i pannelli sono componenti senza props, quindi
   `openChatDraft(text, agentId)` passa da un context fornito da `FitnessApp`; su schermi sotto i
   1024 px aprire una bozza chiude il pannello (come Media).
5. **Chiavi e copy**: `fitnessKeys.checkins` in `web/src/core/data/keys.ts`; `fitness.panelPalestra`,
   `fitness.panelNutrizione`, `fitness.tabTraining`, `fitness.tabCorpo`, `fitnessCorpo.*` in
   `strings.it.ts`; tolte le chiavi rimaste senza uso (`fitness.panelLabel`, `tabLive`, `tabDiet`,
   `fitnessDiet.sectionsAria`, `tabFoods`, `foodSearch*`, `barcode*`, `noFoodsFound`, `inSeason`).
6. **Test**: nuovo `fitnessRailPanels.test.tsx` (guscio vero + manifest vero: rail Coach ↔
   Nutrizionista, pillola della superficie, quattro sezioni per pannello, `Corpo` condiviso, URL
   `/fitness/a/gym-coach/palestra` ↔ `/fitness/a/dietitian/nutrizione`); nuovo `corpoView.test.tsx`
   (profilo vuoto, nessun bottone/campo, errore con Riprova); `fitnessViewsPolish` e `fitnessCrudUi`
   aggiornati alle viste nuove (via le asserzioni sul nav in basso, che ora sono le tab del pannello).

Verifica: `bun run typecheck` verde (shared, server, web, cli); `bun test` 2131 pass, 8 skip, 0
fail; `bun run build:web` verde.

Limite noto, fuori dal ticket: le chiamate del client Fitness non passano ancora `?instance=` — le
viste leggono l'istanza di default («Palestra»), come prima dello split. Andrà un ticket suo se si
vorrà più di una Palestra dalla stessa UI.
