---
id: 222
title: "Slave: la visibilità — gli slave in corso in una superficie (pannello «slave in corso»)"
label: wayfinder:task
status: open
assignee: null
blocked_by: [216]
milestone: M16
created: 2026-12-17
closed: null
---

## Question

Promosso dalla nebbia della mappa 10 (2026-12-17). Oggi gli slave compaiono solo nel transcript del
master (tool summary) e i report sono file nel workspace (`slaves/<runId>.md`): nessuna superficie
dedicata. Da riprendere se serve.

- Una **vista/lista degli slave** dell'istanza o della chat: nome, stato (`running`,
  `waiting_answer`, `succeeded`, `failed`, `released`), ultimo `progress`, durata, e il link al
  report nel workspace.
- Piccole azioni: aprire il report; (con 221) mandare un `say`; rilasciare.
- Dove: un pannello o una sezione nelle impostazioni (decisione in implementazione, col contratto
  del pannello per agente di 195 o come vista del Core); niente su mobile se non in forma minima.
- Test dei componenti con dati finti.

## Material

- `server/src/core/slaves/service.ts` (stato dei run; oggi la mailbox è in memoria per master),
  `web/src/core/layout/**`, `web/src/core/artifacts/**` (il report è un file del workspace),
  `docs/spec/11-slaves.md`

## Acceptance / Done when

- Gli slave in corso e i loro report si vedono in una superficie del web; test verdi.

## Risks

- Lo stato dei run vive in memoria nel `SlaveService`: per una vista serve esporlo (rotta che
  legge lo stato del master/istanza), senza spostarlo su DB se non necessario.
