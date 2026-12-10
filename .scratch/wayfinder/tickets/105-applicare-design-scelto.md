---
id: 105
title: "Applicare la direzione scelta a tutte le superfici"
label: wayfinder:task
status: open
assignee: null
blocked_by: [103]
milestone: D2
created: 2026-12-09
closed: null
---

## Question

La direzione è scelta: va applicata al codice vero, non al prototipo, e in modo che il tema chiaro/scuro
regga su ogni superficie.

## Material

- La *Resolution* del ticket 103 (quale direzione, e cosa è stato «rubato» dalle altre)
- Il branch `prototype/design` come fonte primaria (non si porta il codice, si porta la decisione)
- `docs/spec/05-web.md`, `web/src/core/theme/tokens.css`, `web/src/core/ui/*`

## Lavoro

1. Token e primitive aggiornati alla direzione scelta, **per entrambi** i temi.
2. Superfici riviste: Launcher, login, `/books` (chat + libreria + dettaglio), `/fitness` (5 slot e le
   quattro viste). Il flusso non cambia: cambia come si vede.
3. Le stringhe restano dal catalogo (ticket 101), il markdown dal componente (ticket 102): il restyle non
   li duplica.
4. **Buttare** il prototipo: `?variant=` e le varianti scartate spariscono dal main.
5. Screenshot prima/dopo nel report, in chiaro e in scuro.
6. Deploy sul mate e verifica dal telefono.

## Done when

- nessuna traccia di `?variant=` o di codice di prototipo in main;
- le superfici sono coerenti con la direzione scelta, in chiaro e in scuro;
- `typecheck`, `test`, `build` verdi; container aggiornato e `healthy`.

## Risks

- Il restyle che «migliora» il flusso invece di solo cambiare la pelle: ogni modifica funzionale va
  segnalata, non nascosta in un restyle.
