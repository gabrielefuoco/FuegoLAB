---
id: 164
title: "Polish di Fitness e Routine: testate che si accumulano, troppi rossi, testi sbagliati"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [161, 162]
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

Difetti visivi misurati in `.scratch/analisi3/report.md` (note alla Lista 2):

- su `/fitness/allenamento` → `Dieta` convivono **4 righe di testata** impilate (~180 px) prima del
  contenuto: pillola superfici + tab pannello + header `Nutrizione` + `Oggi/Piano/Ricette/Alimenti`;
- fino a **4 elementi rossi pieni** insieme (rail attivo, tab pannello attiva, `+ Pasto`, chip);
- `LiveWorkoutView.tsx:512` il placeholder `Titolo sessione (opzionale, es. Push A)` si tronca a 420px
  e 390px;
- `RoutinesPage` stato vuoto: «Nessuna routine. Creane una qui sotto.» ma il form è **sopra**;
- tema scuro: `+ Crea routine` disabilitato (`bg-accent … disabled:opacity-45`) ha contrasto basso;
- `SettingsDialog`: le righe informative sembrano cliccabili come i link (manca il chevron dove si
  naviga, e `Modello e agenti attivi` a `opacity-60` sembra rotto);
- viste Fitness e RoutinesPage senza `scroll-slim` (scrollbar nativa).

## Acceptance

- su 390×844 e 1360×880, `/fitness/allenamento` → `Dieta` mostra **al massimo due** righe di testata
  sopra il contenuto (misura: `y` del primo contenuto reale ≤ 150 px da top viewport a 390);
- un solo elemento rosso pieno per schermata (l'azione primaria o «sta lavorando»);
- nessun placeholder troncato a 390/420 (testo più corto o campo che si adatta);
- testi coerenti (empty state di `RoutinesPage` corretto) e contrasto ≥ 4.5:1 sul bottone primario
  disabilitato in tema scuro (misurato: `getComputedStyle` + calcolo luminanza);
- `SettingsDialog`: righe navigabili con chevron, informative senza; niente `opacity-60` ambiguo;
- `scroll-slim` su tutte le viste scorrevoli toccate;
- `bun run ui:check --only=geometria` verde (nessuno sbordo nuovo), screenshot prima/dopo chiaro e
  scuro a 390/1360.

## Risks

- Si tocca solo il frontend; **non** si cambiano i dati né le rotte.

## Resolution

Chiuso il 2026-12-16 in `8baf1c6`; deploy su `mate` (`index-Cle8U86Q.js`).
