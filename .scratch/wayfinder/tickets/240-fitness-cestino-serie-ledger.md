---
id: 240
title: "Fitness: cestino della singola serie nel ledger in sessione"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: null
---

## Question

Nel riscrivere `LiveWorkoutView` per il banco di lavoro (ticket 232) il ledger delle serie fatte è
diventato **in sola lettura**: se si tocca «Serie fatta» per sbaglio (peso o ripetute sbagliate) non
si può più togliere quella serie dalla sessione. La vista vecchia aveva il cestino; le API del
server (`deleteWorkoutSet`) esistono ancora? No: `deleteWorkoutSet` è stata tolta da `fitnessApi.ts`
insieme ad altre funzioni morte (232). Serve rimettere la correzione: **togliere una serie** dal
ledger, senza aprire form — una conferma leggera o un gesto diretto.

## Material

- `plugins/fitness/web/components/LiveWorkoutView.tsx` (ledger `sets`), `plugins/fitness/web/fitnessApi.ts`.
- `plugins/fitness/server/gymService.ts` (gestione serie: `logWorkoutSet`, …), `server/routes/gym.ts`.
- `plugins/fitness/web/__tests__/liveWorkout.test.tsx` (test del banco di lavoro).
- `web/src/core/i18n/strings.it.ts` (`fitnessLive.*`).

## Acceptance / Done when

1. Nel ledger in sessione, ogni serie fatta ha un modo per essere **tolta** (es. icona cestino
   con conferma leggera, o tocco lungo): la serie sparisce, il conteggio «N. serie» e la
   prescrizione dal motore si aggiornano.
2. La rimozione passa da una rotta/tool del plugin Fitness (con controllo d'istanza), non da SQL
   nel client; dopo un refresh la serie resta tolta.
3. Test: web (tocco sul cestino → serie tolta e contatore aggiornato) + server (la serie rimossa
   non conta più nel volume e nel riepilogo).
4. `bun run typecheck`, `bun test` verdi.

## Risks

- Togliere una serie **cambia** il prossimo carico suggerito dal motore (`suggest-load`): è
  voluto, ma il ricalcolo va fatto partire subito, non solo al refresh.
- Non reintrodurre i form della vista vecchia: la correzione resta un gesto.
