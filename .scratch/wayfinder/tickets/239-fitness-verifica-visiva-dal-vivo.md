---
id: 239
title: "Fitness: verifica visiva dal vivo e ui:check dopo la mappa 12"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M18
created: 2026-12-23
closed: null
---

## Question

La mappa 12 è chiusa con typecheck, `bun test` (2188 pass) e `build:web` verdi, ma la verifica
**visiva dal vivo** dell'app è stata fatta solo per il ticket 230 (login Playwright, screenshot in
`.scratch/shot-230/`). Dopo 231–237 (Nutrizionista chat-first, Allenamento riscritto, recupero,
fine sessione, sessione dimenticata, skill/prompt, onboarding con i moduli) nessuno ha guardato
l'app a schermo, e `bun run ui:check` (invarianti geometriche) non è mai stato lanciato: chiede
server e account attivi.

## Material

- `.scratch/proto/fitness-v2.html` + `.scratch/proto/fitness-v2/*.png` (fonte visiva), `DESIGN.md`.
- `scripts/ui-invariants.ts` (`bun run ui:check`), `.scratch/proto/shot-fitness-v2.mjs` e
  `.scratch/shot-230/` come precedente di cattura.
- Login di prova locale: `drill@fuegolab.local` / `drill-password-1234`.
- Viste nuove: `plugins/fitness/web/components/{OggiView,PianoView,RicetteView,LiveWorkoutView,
  WorkoutHistoryView}.tsx`, `CorpoPanel.tsx`, pannelli `PalestraPanel.tsx` / `NutrizionePanel.tsx`.

## Acceptance / Done when

1. Server + web dev su con account di prova; si aprono i due pannelli (Coach e Nutrizionista) con
   le quattro sezioni ciascuno, a schermo intero e a telefono (~390 px), in tema chiaro e scuro.
2. Si guardano Oggi (con piano e senza piano), Piano, Ricette, Corpo, Allenamento (oggi, in
   sessione con recupero, foglio di fine sessione, «Interrompi»), Storico (con la riga «chiusa in
   automatico · RPE stimato»), Metriche: niente testo troncato, niente form dove non deve
   esserci, un solo accento pieno per schermata, ruoli D2 rispettati.
3. `bun run ui:check` passa (o i rilievi sono annotati e sistemati).
4. Screenshot in `.scratch/shot-239/`; ogni difetto trovato o si sistema qui o diventa un ticket
   suo, citato nella Resolution.

## Risks

- `ui:check` dipende da server su e account attivo: se l'ambiente non è pronto, il ticket resta
  bloccato su questo, non si chiude «a occhio».
- Il giro di fine sessione e sessione dimenticata richiede dati di prova (o attesa del battito):
  si possono usare le rotte con un account drill.
