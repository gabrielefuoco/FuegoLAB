---
id: 160
title: "Dedup nei plugin: ricevute HITL, campi form, macro, intestazioni ed errori API"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

L'analisi del frontend (`.scratch/analisi3/report.md`, Lista 1 #1, #2, #3 parziale, #9) ha trovato
blocchi **identici** copiati fra `plugins/books/web/**` e `plugins/fitness/web/**`. Si unificano in
primitive di core, senza cambiare ciò che si vede.

| Cosa | Dove | Righe | Unico |
|---|---|---|---:|---|
| Riga ricevuta HITL (`rejected` barrata / `confirmed` con Check) | `plugins/books/web/hitl/bookHitlRenderers.tsx` (2 punti), `plugins/fitness/web/hitl/fitnessHitlRenderers.tsx` (6 punti), `web/src/core/hitl/renderers/pinPage.tsx` | ~115 | `HitlReceiptRow` in `web/src/core/hitl/HitlReceiptRow.tsx` |
| `INPUT_CLASS` copiata in 7 file + griglia 4 macro (`kcal/P/C/G`) scritta 3 volte | `fitnessHitlRenderers.tsx`, `DietDashboardView.tsx`, `LiveWorkoutView.tsx`, `BookDetailSheet.tsx`, `bookHitlRenderers.tsx` | ~95 | `FieldInput`/`FieldTextarea` in `web/src/core/ui/Field.tsx` + `MacroInputsGrid` in `plugins/fitness/web/components/` |
| Intestazione sezione (`border-b border-subtle bg-surface/60 px-4 py-2 text-micro font-semibold uppercase tracking-wider text-muted`) | `MetricsView.tsx`, `WorkoutHistoryView.tsx`, `LiveWorkoutView.tsx`, `DietDashboardView.tsx` (10 punti) | ~25 | `SectionHeader` in `web/src/core/ui/` |
| `handleApiError` identico (`FitnessApiError` 401 → `/login`, altrimenti toast) | `DietDashboardView.tsx`, `LiveWorkoutView.tsx`, `WorkoutHistoryView.tsx` | ~18 | `useApiErrorToast` in `web/src/core/http/` |

Nota `DESIGN.md`: i pesi ammessi sono 400/500/600, quindi `font-semibold` va bene, ma la barra va
allineata a **un** stile solo (via `SectionHeader`).

## Acceptance

- esiste **un** componente per ciascuna riga della tabella; nessuna delle stringhe/JSX duplicate
  resta in più di un posto (`rg` lo dimostra);
- zero cambi visivi (confronto screenshot prima/dopo a 1360×880, chiaro e scuro, delle viste
  toccate: libreria, allenamento, dieta, storico, metriche, dialog libro);
- niente tooltip nativi `title=`, niente `rounded-full`, niente `leading-*`, raggi e spaziature dai
  token; etichette in italiano;
- test: almeno uno per `HitlReceiptRow` (stati `pending/confirmed/rejected`) e uno per
  `MacroInputsGrid` (valori e `onChange`);
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi.

## Risks

- `fitnessHitlRenderers.tsx` è un file grande: si toccano solo le righe della ricevuta/campo, non la
  logica di conferma.
- `MacroInputsGrid` vive in `plugins/fitness/web/components/`: **non** va in core (il core non conosce
  i domini dei plugin).

## Resolution

Chiuso il 2026-12-16 in `23c7d70 (insieme a 161)`; deploy su `mate` (`index-Cle8U86Q.js`).
