---
id: 234
title: "Fitness: fine sessione — foglio con riepilogo, RPE 0,5 e nota; «Interrompi» con conferma"
label: wayfinder:task
status: open
assignee: null
blocked_by: [232]
milestone: M18
created: 2026-12-23
closed: null
---

## Question

«Completa sessione» chiude e basta (e va trovato scorrendo). Serve un foglio con il riepilogo, l'RPE
di sessione a passi di 0,5 e una nota facoltativa; dopo l'ultima serie prevista il foglio si propone
da solo. Inoltre «Interrompi» deve essere esplicito (annulla o completa).

## Material

- `plugins/fitness/server/gymService.ts` (`completeWorkout`, `sessionRpe`, `endedAt`), `routes/gym.ts`,
  `hitlHandlers.ts` (se il foglio è una scrittura diretta o una card HITL: è fine sessione, va
  diretto), `shared/src/fitness.ts` (`sessionRpe`).
- `web/src/core/ui/ResponsiveSheet`; prototipo v5 (`Completa sessione`, RPE 8.5, nota).
- Storico: `docs/spec/03-fitness.md` (§ workouts).

## Acceptance / Done when

1. «Completa sessione» apre un foglio: riepilogo (durata `endedAt − startedAt`, serie totali, volume
   kg, esercizi), **RPE di sessione con stepper a 0,5**, nota facoltativa, «Salva e chiudi sessione».
2. Quando si registra **l'ultima serie prevista** dell'ultimo esercizio, il foglio si propone da
   solo (una volta; chi lo chiude torna alla sessione).
3. Salvataggio: `sessionRpe`, `endedAt`, nota scritti; la sessione diventa `completed` e si torna al
   banco di lavoro (oggi in cima, aggiornato).
4. «Interrompi» apre una conferma: «Annulla la sessione? Le serie registrate si perdono» →
   conferma = `cancelled`/eliminata, annulla = nulla; dopo l'annullamento si torna al banco.
5. Test: service (`complete` con RPE 0,5 e nota, validazione RPE 1–10 a 0,5), componente (foglio da
   bottone, foglio automatico all'ultima serie, interrompi con conferma). typecheck/test/build verdi.

## Risks

- L'RPE di sessione con 0,5 va accettato anche dal server (oggi potrebbe arrotondare o validare
  interi).
- Il foglio automatico non deve comparire due volte (riaprendo la sessione con tutto già fatto).
