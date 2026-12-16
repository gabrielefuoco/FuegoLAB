---
id: 163
title: "Liste, stati e bersagli tocchi: Table/Skeleton, 44px su telefono, banner e ricerca unificati"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [161]
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

`.scratch/analisi3/report.md`, Lista 2 #6 e Lista 1 #4, #5, #7, #8:

- su 390×844 `WorkspaceFilesView` ha righe 298×22 e bottoni elimina 28×28, `CopyButton` 28×28, chip
  artefatti di `FilePage` 18px: **sotto i 44px** di tocco;
- 8 viste mostrano «Caricamento…» centrato invece di uno skeleton; tabelle 1-10 RM e ingredienti
  sono `div` senza semantica `<table>`;
- duplicati da unificare: campo di ricerca (4 posti, con `X` di reset che in 2 posti manca o non ha
  `aria-label`), conferma eliminazione a due tempi (Files vs Skills), banner errore (4 posti),
  blocco errore+«Riprova» delle query (3 posti), `ThinkingPartBlock` (codice morto) e
  `ToolStepRow`≈`TraceLine`, scheletro widget doppio (`AssistantBody` vs `WidgetRenderer`).

## Acceptance

- `SearchField`, `ConfirmDeleteButton`, `ErrorBanner`, `QueryRetryState` in `web/src/core/ui/`; nessun
  duplicato residuo; `ThinkingPartBlock` rimosso; `ToolStepRow` usa `TraceLine`;
- `shadcn/table.tsx` e `shadcn/skeleton.tsx` (senza nuove dipendenze) usati dove servono;
- a 390×844 (con `hasTouch`) tutti i bersagli interattivi di files/skills/allegati/chip misurano
  ≥44×44 (o hanno `.tap-target`), misurato con Playwright;
- nulla si rompe a 1360: `bun run ui:check --only=geometria` verde e screenshot prima/dopo delle viste
  toccate;
- `bun run --cwd web typecheck`, `bun test`, `bun run gate:fourth-app` verdi; test per
  `ConfirmDeleteButton` (due tempi) e `SearchField` (clear con `aria-label`).

## Risks

- `AssistantBody.tsx` e `WidgetRenderer.tsx` sono zona sensibile (confine `@openuidev/*`): si tocca
  solo lo scheletro, senza spostare simboli di libreria.

## Resolution

Chiuso il 2026-12-16 in `4a5acb0`; deploy su `mate` (`index-Cle8U86Q.js`).
