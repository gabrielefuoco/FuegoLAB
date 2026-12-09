# Report Ticket 030 — Web App Fitness

## Albero dei file (`web/src/apps/fitness` + `registry.ts`)
```text
web/src/apps/
  registry.ts                              # registrato fitnessManifest in frontendApps
  fitness/
    manifest.ts                            # id "fitness", Dumbbell, accent green, 2 agenti: gym-coach ("Coach") e dietitian ("Dieta")
    FitnessApp.tsx                         # shell 5 slot mobile (Chat · Dieta · [▶ Live] · Storico · Metriche) / split 45/55 desktop
    fitnessApi.ts                          # client REST /api/fitness/* + query keys React Query
    fitnessUtils.ts                        # gruppi muscolari, filtri esercizi, raggruppamento serie, formattazione carichi, ACWR/stallo, parser HITL tipizzati
    hitl/fitnessHitlRenderers.tsx          # 6 HitlRendererEntry con modifica inline e ricevute type-safe
    components/
      LiveWorkoutView.tsx                  # home rapida (nuovo/programmato/template/copia), flusso 2-tap, Stepper kg/reps/RPE 0.5, Annulla/Completa
      DietDashboardView.tsx                # banner profilo incompleto (-> chat), target training/rest, spunta pasti, piano, ricette, check-in, alimenti
      WorkoutHistoryView.tsx               # programmati + storico completato piatto, dettaglio set e clonazione in Live
      MetricsView.tsx                      # ACWR (con insufficient_data) e stalli per gruppo, e1RM, stallo esercizio, tabella 1-10 RM
    __tests__/fitnessUtils.test.ts         # 5 test unitari sulla logica pura (nessun test di rendering)
```

## I 6 renderer HITL (`hitl/fitnessHitlRenderers.tsx`)
1. `gym.template`: modifica inline di nome template, serie/repMin/repMax/targetRpe per esercizio, data programmata (`scheduleWorkout`) e note; ricevuta con conteggio esercizi e data.
2. `gym.exercise_tuning`: mostra motivo dello stallo e modifica inline di `targetLoadKg` (`Stepper` 0.5, `allowClear`), `targetRpe` (0.5) e rep range.
3. `diet.plan_patch`: modifica inline di nome, `goalType`, target macro `trainingDayTargets` / `restDayTargets` (kcal/P/C/G) e budget sgarri (`cheatConfig`).
4. `diet.recipe`: modifica inline di nome, `mealSlot` (`SegmentedControl`), grammi per singolo ingrediente, `prepMinutes`, istruzioni e anteprima macro calcolati.
5. `diet.daily_log`: gestisce l'unione `kind: "meal"` (data, slot, descrizione, aderenza, kcal/macro) e `kind: "checkin"` (data, peso/BF% con `Stepper` 0.5, vita, energia, note).
6. `fitness.profile_upsert`: badge `computedTdeeKcal` e stato `bfUnknown` («Mifflin fallback»), con campi profilo modificabili inline.

## Trascrizione prova nel browser (Chromium Playwright + `FakeAgentSession` + `dev:web`)
1. `390×844` `/` → redirect `/login`, registrazione nuovo utente → Launcher `/` con 2 app visibili: **Libri** e **Fitness**.
2. Apertura `/fitness` → barra inferiore a 5 slot (`Chat`, `Dieta`, `Live`, `Storico`, `Metriche`).
3. Tap `+` in chat → apertura picker `Scegli agente` con **Coach** e **Nutrizionista**.
4. Selezione **Coach** e invio prompt → `gym_list_exercises` + `gym_propose_template` → card `+ Nuovo template` (`Push E2E`) → `Conferma` → ricevuta `Push E2E · 1 esercizi · 10 dic`.
5. Tab `Dieta` → banner `Profilo nutrizionale incompleto` con campi mancanti e bottone `Completa in chat`; tab `Storico` → sessione programmata `Push E2E` in `Programmati (1)`.
6. Seed di una sessione completata via API (`Chest Press Macchina`, 80 kg × 10 @ RPE 7.5) → tab `Live` → `Nuovo` → flusso 2-tap (`Petto` → `Chest Press Macchina`): peso precompilato `Suggerito: 82.5 kg · Rep target raggiunto (10 rep @ RPE 7.5)`.
7. Incremento RPE a 9.5 via `Stepper` + `Conferma serie` → `Prossima serie: 77.5 kg (-5 kg) · RPE 10 sopra target (8.5): riduci carico per mantenere qualità`.
8. Tap `Annulla` → `Conferma annulla` → ritorno alla home rapida senza sporcare lo storico; tab `Metriche` → badge `insufficient_data` visibile su ACWR.
9. Resize desktop `1280×800` → bottom bar mobile nascosta, split view attiva con switcher `Viste Fitness` (`Live · Dieta · Storico · Metriche`), 0 errori console, 0 HTTP `>= 400`.

## Esito verifiche
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`), zero `as any`.
- `bun run --cwd web build`: exit 0 (`FitnessApp-D3DlQyZi.js` 93.77 kB, `index-vI2MFDhn.js` 345.55 kB).
- `bun test`: `132 pass, 0 fail` su 16 file (tutti i 127 test esistenti verdi + 5 nuovi test in `fitnessUtils.test.ts`).

## Cosa non è stato possibile verificare
- Dataset multi-settimana reale (≥3 date su finestra `[7,28)` per ACWR numerico non-`insufficient_data`, serie storiche di 3+ settimane per badge stallo reale in UI e tabella 1–10 RM popolata da LLM reale).
- Flusso conversazionale end-to-end con provider LLM reale (l'E2E ha usato `FakeAgentSession` con tool reali di dominio; la modifica inline e conferma HITL degli altri 5 `actionType` diversi da `gym.template` non è stata esercitata nel browser).

REPORT: web-fitness — App Fitness a 5 slot (manifest multi-agente, shell mobile/split, 6 renderer HITL inline, Live 2-tap con Stepper/autoregolazione, Dieta, Storico e Metriche) implementata e verificata (typecheck 0, 132/132 test, build web ok, E2E Chromium mobile+desktop pass).
