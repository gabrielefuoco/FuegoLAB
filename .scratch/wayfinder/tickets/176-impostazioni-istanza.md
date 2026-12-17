---
id: 176
title: "Impostazioni dell'istanza: nome, agenti dentro, membri da aggiungere e togliere"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [172, 175]
milestone: M6
created: 2026-12-16
closed: 2026-12-17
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

## Resolution

Risolto il 2026-12-17 (slave pi, commit `27ed1de`): `InstanceSettingsPanel` (`web/src/core/instances/`) dentro `SettingsDialog` nel gruppo «Istanza» per l'istanza attiva — il titolare rinomina (`PATCH name`), aggiunge/toglie gli agenti dell'app (minimo uno), gestisce i membri (lista nome/email/ruolo, aggiunta fra gli utenti registrati con ricerca via `GET /api/v1/users`, rimozione dei non-titolari, passaggio del titolo con conferma), cancella l'istanza con conferma a parole (`AlertDialog`); il membro semplice vede gli stessi dati in sola lettura (nessun bottone, nessuna fetch di `/users`). Nuovi helper API/query (`instancesKeys.members/users`, `useInstanceMembersQuery`, `useUsersQuery`, `useInstanceMutations`) con invalidazione di `instancesKeys.byApp`; `AppWorkspace` passa istanza e agenti del manifest e, dopo la cancellazione, chiude le impostazioni e seleziona un'altra istanza o torna al launcher. 9 test nuovi. `bun run typecheck && bun test` verdi su master.
