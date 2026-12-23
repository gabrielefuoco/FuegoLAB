---
id: 234
title: "Fitness: fine sessione — foglio con riepilogo, RPE 0,5 e nota; «Interrompi» con conferma"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [232]
milestone: M18
created: 2026-12-23
closed: 2026-12-23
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

## Resolution

Chiuso il 2026-12-23.

1. **Foglio «Completa sessione»** (`LiveWorkoutView`): riepilogo in cima — Durata
   (`formatSessionDuration(startedAt, adesso)`: «58 min» o «1 h 05 min»), Serie (working, senza
   warmup), Volume in kg (Σ kg × reps), Esercizi — poi l'RPE di sessione con lo stepper a **0,5**
   (già presente, 5–10; il server ora accetta 1–10 a passi di 0,5) e la nota facoltativa; «Salva e
   chiudi sessione» scrive `sessionRpe`, `endedAt`, nota e riporta la sessione al banco di lavoro.
2. **Proposta automatica**: registrando l'ultima serie prevista dalla scheda (Σ `targetSets` del
   template; la query dei template ora è attiva anche in sessione quando c'è `templateId`) il foglio
   si apre da solo, **una volta sola** per sessione (`autoCompleteOffered`, azzerato al cambio
   sessione); chi lo chiude torna alla sessione.
3. **«Interrompi»** con conferma: già fatto nel 232 (foglio «Annulla la sessione?» → Continua /
   Annulla la sessione, `DELETE /workouts/:id`).
4. **Server**: `CompleteWorkoutSchema.sessionRpe` → `Number(1..10, multipleOf 0.5)`; guardia anche
   in `gymService.completeWorkout` (`VALIDATION` 400 con messaggio «fra 1 e 10 a passi di 0,5»),
   prima del cambio di stato (la sessione resta `active` se il valore è fuori passo).
5. **Test**: `fitnessService.test.ts` — «fine sessione: sessionRpe 8.5 e nota → completed con
   endedAt; 8.3 e 11 → VALIDATION e sessione ancora attiva»; `liveWorkout.test.tsx` — «Completa
   sessione apre il riepilogo (volume 720 kg) e salva `{ sessionRpe: 8, notes: null }`» e «dopo
   l'ultima serie prevista il foglio si propone da solo, una volta (chiuso non si riapre)».

Verifica: `bun run typecheck` verde; `bun test plugins/fitness` 103 pass 0 fail.
