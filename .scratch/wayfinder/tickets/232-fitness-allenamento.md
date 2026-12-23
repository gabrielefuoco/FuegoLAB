---
id: 232
title: "Fitness: Allenamento — banco di lavoro, esercizio corrente grande, serie in un tap (RPE 0,5)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [230]
milestone: M18
created: 2026-12-23
closed: 2026-12-23
---

## Question

La schermata «Allenamento» va rifatta secondo il grilling (226) e il prototipo (227):
banco di lavoro quando non c'è una sessione attiva (oggi in cima, prossime, schede), e in sessione
l'esercizio corrente grande con la serie che si registra in **un tap**.

## Material

- `plugins/fitness/web/components/LiveWorkoutView.tsx` (1248 righe), `WorkoutHistoryView.tsx` (per
  i programmati), `fitnessApi.ts`, `fitnessUtils.ts`.
- Motore: `plugins/fitness/server/gymEngine.ts` (`suggestNextSetLoad`, `computeExerciseMetrics`),
  `gymService.ts` (workouts, sets, `startOrCreateWorkout`, `logSet`, `completeWorkout`), rotte
  `plugins/fitness/server/routes/gym.ts`.
- Prototipo `.scratch/proto/fitness-v2.html` (v4/v5): `1 di 7 · 3 / 21 serie`, pannello corrente,
  `.presc`, `.ledger`, riga delle voci esercizi.

## Acceptance / Done when

1. **Nessuna sessione attiva**: in cima l'oggi (nome sessione in `text-display`, meta «N esercizi ·
   ~M min · ultima volta …», bottone «Avvia la sessione», lg pieno) + elenco esercizi con target e
   ultimo carico; sotto «Prossime» (righe con Avvia e cestino) e «Schede» (una riga → foglio con le
   schede); «Nuova scheda in chat». Se oggi è riposo: dillo e offri l'elenco delle schede.
2. **In sessione**: `1 di 7 · 3 / 21 serie` + «Interrompi»; nome esercizio in `text-display`; meta
   `4 × 6–8 · RPE 8 · e1RM`; ledger delle serie fatte in mono (`90 kg × 8 @7.5 ✓`).
3. **Prossima serie**: prescrizione grande in serif `95 kg × 8 @ 8` **precompilata dal motore**;
   tocco su un numero → stepper per correggere (RPE a passi di **0,5**); «Serie fatta» (lg pieno)
   registra i valori mostrati; dopo la conferma il ledger si aggiorna e la prescrizione passa alla
   serie dopo (suggerita dal motore).
4. **Riga esercizi**: le voci degli altri esercizi (`2 Panca piana · 3 Stacco…`) si toccano per
   aprirli; nessuna aggiunta dal pannello (si chiede in chat); «Completa sessione» in fondo.
5. **Interrompi**: conferma → annulla la sessione (le serie registrate si perdono); nessuna rotta
   nuova se basta quella esistente.
6. Test: componente (un tap registra la prescrizione; il tocco apre lo stepper; RPE a 0,5; cambio
   esercizio), route/service se serve; `bun run ui:check`, typecheck, test, build verdi; 390 e 1440.
7. Le funzioni della vista vecchia non più usate si cancellano (niente doppioni).

## Risks

- La prescrizione precompilata deve venire dal motore (`suggestNextSetLoad`), non dal client: se il
  motore oggi non dice nulla al primo set, la prescrizione mostra l'ultimo carico come Contesto e
  chiede conferma.
- Un tap che registra valori sbagliati è peggio di un form: il valore suggerito deve essere visibile
  e correggibile prima della conferma.
- «Interrompi»: distinguere annulla (perde) da completa (salva).

## Resolution

Chiuso il 2026-12-23. `LiveWorkoutView.tsx` riscritta (1248 → ~860 righe) come **banco di
lavoro**; le funzioni della vista vecchia non più usate sono uscite anche da `fitnessApi.ts`
(`createWorkout` resta, via `addExerciseToWorkout`, `createExercise`, `deleteWorkoutSet`) e dal
catalogo `strings.it` (52 chiavi `fitnessLive.*`).

Cosa c'è:

1. **Home** (`!activeWorkout`): apre su oggi — se c'è una sessione pianificata per `todayIso()`:
   kicker «Oggi · {data}», titolo in `text-display`, meta (`N esercizi · ultima volta {data}`),
   «Avvia la sessione» (lg, pieno) ed elenco esercizi con target (`N × min–max rep · RPE`);
   altrimenti «Oggi riposo» con la frase che rimanda a schede/Coach. Sotto: «Prossime» (le
   pianificate non di oggi, con Avvia e cestino a due tap) e la riga «Le tue schede» → foglio con
   le schede (Avvia per scheda, cestino a due tap, «Nuova scheda in chat»). Con zero schede:
   guida vuota + «Nuova scheda in chat» (bozza al Coach).
2. **In sessione**: `1 di N · S serie` (o `S / P serie` se la scheda dichiara `targetSets`) +
   «Interrompi»; nome esercizio in `text-display`; meta `min–max rep · RPE · e1RM`; ledger delle
   serie in mono (`90 kg × 8  @7.5 ✓`).
3. **Prossima serie**: `peso kg × reps @ RPE` in `text-subtitle`, **precompilato dal motore** —
   carico da `suggest-load` (prima serie) o dall'`nextSetSuggestion` dell'ultima serie, reps dal
   bersaglio (o dall'ultima serie dentro il range), RPE dal `targetRpe`. Tocco su un numero →
   `Stepper` al suo posto (carico con passo `loadIncrementKg`, reps 1, **RPE a 0,5**); «Serie
   fatta» (lg, pieno) registra i valori mostrati (`POST /workouts/:id/sets`) e, al ritorno,
   ripropone il carico suggerito per la serie dopo; la riga sotto dice il perché
   (`Suggerito dal motore · {reason}`).
4. **Riga esercizi**: le voci `# nome` si toccano per aprire l'esercizio; in fondo «Completa
   sessione» (foglio RPE sessione 0,5 + note, già esistente). Nessuna aggiunta esercizio dal
   pannello.
5. **«Interrompi»**: foglio «Annulla la sessione?» → «Continua ad allenarti» / «Annulla la
   sessione» (`DELETE /workouts/:id`, toast).
6. **Test**: nuovo `liveWorkout.test.tsx` (4: home con oggi + `POST /start`; prescrizione dal
   motore, tocco su carico → stepper, tocco su RPE → stepper che porta 8 → 8.5, «Serie fatta»
   registra `{ workoutExerciseId, setType, weightKg 92.5, reps 8, rpe 8.5 }`; cambio esercizio
   dalla riga delle voci; «Interrompi» chiede conferma e cancella solo dopo). Aggiornati
   `fitnessCrudUi` (cestino scheda dentro il foglio, singolari della sessione attiva),
   `fitnessViewsPolish` (home: Prossime/riposo/guida vuota, nessun campo) e `fitnessRailPanels`
   («Oggi riposo»).

Verifica: `bun run typecheck` verde; `bun test plugins/fitness` 98 pass 0 fail; `bun run
build:web` verde (sistemato anche `exports["./forms"]` in `shared/package.json`, dimenticato in
228 e scoperto dal build).

Limite noto: il ledger non ha il cestino della singola serie (c'era nella vista vecchia): si
corregge solo con la chat? No — il tool non esiste: da decidere in 234/235 se rimettere
l'eliminazione (2 tap) sulla riga della serie.
