---
id: 179
title: "Vista Viaggio: timeline di giorni e tappe, mappa, documenti e import CSV"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [175, 177]
milestone: M7
created: 2026-12-16
closed: 2026-12-17
---

## Question

La vista del plugin Viaggi (web): l'istanza è il viaggio, quindi la vista è la **timeline di quel
viaggio**, non più una dashboard di viaggi (il rail li elenca già, vedi 175).

- **Timeline**: giorni con titolo/sottotitolo/zone/data, tappe ordinate con orario, titolo,
  descrizione, indirizzo, sotto-passi, immagine; modifica in loco (aggiungi, modifica, sposta,
  elimina). Riusare la struttura di `src/pages/TripDetail.tsx`, ridisegnata col design system.
- **Mappa**: la vista monta il componente di 214 (**Google Maps JS**, lazy: marker e frecce tra le tappe).
  Qui si lascia lo spazio e si passa il giorno selezionato.
- **Documenti**: il wallet per tappa (biglietti, prenotazioni) → allegati/file dell'istanza
  (vedi 177), con anteprima (ticket 169 ha già l'anteprima in dialog).
- **Import CSV** (`papaparse`): l'import dell'itinerario da CSV, lato client o come tool
  dell'agente ("incolla l'itinerario").
- Mobile a 390: timeline leggibile, tap target 44px; pannello/vista secondo il layout scelto.
- **Niente offline** in v1 (fuori scope).

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/src/pages/TripDetail.tsx`
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/src/components/` (modali giorno/tappa, wallet, CSV)
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/src/components/TripMapView.tsx` → la mappa nuova è in 214
  (Google Maps JS; Mapbox esce)
- `plugins/trips/web/` (da 177)
- `web/src/core/ui/` — design system; `web/src/core/markdown/` — markdown per le descrizioni
- `tickets/169-anteprima-allegati.md` — anteprima allegati

## Acceptance / Done when

- La vista mostra il viaggio dell'istanza attiva, si modifica (CRUD) e riflette le proposte HITL
  confermate; i documenti si aggiungono e si aprono.
- L'import CSV crea i giorni/le tappe del viaggio.
- Test dei componenti/puri verdi; `bun run typecheck && bun test && bun run build:web` verdi.

## Risks

- La mappa è un pezzo a sé (214): senza, la vista deve reggere lo stesso (spazio riservato).
- La timeline è densa: a 1024px con rail + pannello può stare stretta — verificare col numero.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `91443f8`): vista Itinerario del plugin `trips` (`hasPanel: true`, pannello = vista dell'istanza attiva, tutte le rotte con `?instance=<id>`): timeline di giorni e tappe con CRUD (ordine su/giù, spostamento tra giorni, sotto-passi, orari con avviso di sovrapposizione, luoghi, descrizioni markdown), spazio riservato per la mappa (`TripMapSlot`, per il 214), documenti per tappa dal workspace dell'istanza (allega da `inbox/`/`out/`, carica in `inbox/`, anteprima con il dialogo allegati, rimozione), import CSV con anteprima ed errori; invalidazione delle query alle conferme HITL (`onActionsCommitted` → `invalidateApp`/`invalidateDomain`). 47 test nuovi; `bun run typecheck && bun test && bun run build:web && bun run gate:fourth-app` verdi su master (1358 pass al merge).
