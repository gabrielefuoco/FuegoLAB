---
id: 176
title: "Impostazioni dell'istanza: nome, agenti dentro, membri da aggiungere e togliere"
label: wayfinder:task
status: open
assignee: slave-176
blocked_by: [172, 175]
milestone: M6
created: 2026-12-16
closed: null
---

## Question

L'ingranaggio dell'istanza (dove oggi c'è `SettingsDialog`, `web/src/core/layout/`): un dialogo per
il **titolare** che amministra l'istanza, con le parti che il modello prevede.

- **Nome**: rinomina.
- **Agenti**: la lista degli agenti dell'istanza; aggiungi (fra le definizioni dell'app) e togli
  (almeno uno deve restare).
- **Membri**: lista dei membri (nome, email, ruolo); **aggiungi** scegliendo fra gli utenti già
  registrati sul server (ricerca per nome/email); **togli** un membro. Il titolare non si toglie:
  o cancella l'istanza, o (se si vuole) passa il titolo — decidere in implementazione, non è
  richiesto dal grilling.
- **Cancella istanza**: solo titolare, con conferma (a parole, vista la distruttività).
- Il membro semplice vede gli stessi dati in sola lettura (chi c'è, quali agenti), nessun bottone
  di amministrazione.

## Material

- `web/src/core/layout/SettingsDialog.tsx`
- `server/src/core/http/` + le rotte di 172
- `web/src/core/ui/` — design system (Dialog/AlertDialog già ci sono, vedi ticket 161)
- `CONTEXT.md` — Titolare, Membro

## Acceptance / Done when

- Il titolare rinomina, aggiunge/toglie agenti, aggiunge/toglie membri, cancella l'istanza; un
  membro non vede i bottoni di amministrazione e il server rifiuta comunque (test lato API in 172).
- Aggiunto un membro, questi vede l'istanza al reload (o subito, se c'è già un canale di refresh).
- `bun run typecheck && bun test` verdi.

## Risks

- La conferma di cancellazione non deve essere un `window.confirm`: c'è il design system.
- Il picker degli utenti mostra persone che non conosci: va bene su un server di persone fidate,
  ma minimo indispensabile (nome, email).
