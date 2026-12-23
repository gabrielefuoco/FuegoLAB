---
id: 232
title: "Fitness: Allenamento — banco di lavoro, esercizio corrente grande, serie in un tap (RPE 0,5)"
label: wayfinder:task
status: open
assignee: null
blocked_by: [230]
milestone: M18
created: 2026-12-23
closed: null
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
