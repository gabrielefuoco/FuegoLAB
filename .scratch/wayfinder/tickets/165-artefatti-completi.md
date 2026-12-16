---
id: 165
title: "Artefatti: rinomina, «Modifica in chat» (bozza nel composer) e «Aggiorna dati»"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

`web/src/core/artifacts/api.ts` espone già `renameArtifact` (`PATCH /api/artifacts/:id`) e
`useArtifactMutations` espone `rename`, ma `web/src/core/layout/FilePage.tsx:59` ne usa solo
`remove`. Dai un artefatto (widget fissato) non si può: rinominarlo, chiedere all'agente di
modificarlo, rileggere i dati senza cambiare pagina.

Decisioni prese (grilling 2026-12-16):

- **Rinomina**: azione discreta sulla card e nel dettaglio, in linea col menu già usato per le chat
  (ricetta `dropdown-menu`), non un campo sempre aperto.
- **Modifica in chat**: porta alla chat dell'app con il **composer precompilato** e **non invia**:
  testo «Aggiorna questo widget: <titolo>» più il riferimento all'artefatto (id/titolo), così
  l'agente rilegge lo spec col suo strumento. La persona può correggere prima di inviare.
- **Aggiorna dati**: invalida le query dell'artefatto (rieseguire le `Query()` live) e rimette la
  `dataVersion` corrente.

## Acceptance

- card artefatto (tab `Artefatti` di `FilePage`) e dettaglio: menu con `Rinomina` (dialogo o campo
  inline, `Enter` conferma, `Esc` annulla) e `Elimina` (conferma a due tempi, come le chat);
- dettaglio: pulsanti `Modifica in chat` e `Aggiorna`; `Modifica in chat` apre `/<app>#<chat>`
  (nuova chat se l'artefatto non ha chat) con il testo nel composer, **nessun turno parte da solo**
  (verifica: `POST /messages` non chiamato dopo il click);
- `Aggiorna` invalida le query e rifà la `Query()`: test che la chiamata dati riparte (mock
  `widgetToolProvider`) e nessun errore se l'artefatto non ha query;
- test: rinomina (PATCH chiamata con il titolo nuovo, lista aggiornata), e che `Modifica in chat`
  compili il composer;
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi.

## Risks

- `pendingDraft` esiste già in `ChatWorkspace`: riusarlo, non inventare un secondo canale.
- Il dettaglio non deve superare la misura su 390 (widget già contenuto da `WidgetShell`).

## Resolution

Chiuso il 2026-12-16 in `d480303`; deploy su `mate` (`index-Cle8U86Q.js`).
