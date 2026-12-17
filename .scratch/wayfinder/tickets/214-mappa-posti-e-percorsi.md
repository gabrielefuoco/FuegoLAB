---
id: 214
title: "La mappa che si vede: marker numerati e colorati per giorno, percorsi, fit-bounds, clustering"
label: wayfinder:task
status: open
assignee: null
blocked_by: [179]
milestone: M15
created: 2026-12-16
closed: null
---

## Question

Deciso nel grilling del 2026-12-16: la mappa della Vista Viaggio (`TripMapView.tsx`, react-map-gl +
Mapbox) «non visualizzava bene i posti». La resa si rifà sopra i dati del motore geo (213).

- **Marker leggibili**: numerati nell'ordine di visita e **colorati per giorno**; cliccando si apre
  la tappa; popup con titolo e immagine. Le tappe **senza coordinate** non sono marker: si vedono
  come «da sistemare» nella timeline (e il Pianificatore ha `fix_geocoding_for_day`).
- **Fit-bounds**: la mappa si inquadra da sola sull'insieme del giorno (o del viaggio), senza
  restare a un punto a caso.
- **Percorso del giorno**: la linea del percorso (dati da Google Routes, 213) per i giorni che ce
  l'hanno; selezionando un giorno si evidenzia il suo percorso e si attenuano gli altri.
- **Clustering** quando le tappe sono tante o si è a zoom largo; legenda dei giorni; filtro «giorno»
  / «tutto il viaggio».
- Funzioni pure (bounds, colori per giorno, ordinamento, raggruppamento) testabili senza browser;
  test dei componenti dove possibile.
- **Attribuzione**: dove si mostrano dati Google (POI, percorsi) va l'attribuzione prevista dai ToS
  ("Powered by Google"), e i dati Google in cache non oltre 30 giorni (i place ID sì).
- Riferimento: gli esempi ufficiali `github.com/googlemaps-samples/js-api-samples`
  (`place-text-search`: `AdvancedMarkerElement` + `InfoWindow`; clustering con markerClusterer).

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/src/components/TripMapView.tsx` — la mappa di oggi
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/src/services/mapboxService.ts` — il token Mapbox client
  (resta per la mappa; il routing è passato a Google, 213)
- `plugins/trips/web/` (da 177/179), `tickets/179`, `tickets/213`
- `web/src/core/ui/` — design system

## Acceptance / Done when

- Le tappe si vedono tutte come marker numerati e colorati per giorno; il click apre la tappa; il
  fit-bounds funziona su giorno e viaggio; i percorsi dei giorni si disegnano; il clustering regge
  molte tappe.
- Una tappa senza coordinate non rompe la mappa e si segnala nella timeline.
- `bun run typecheck && bun test && bun run build:web` verdi.

## Risks

- `mapbox-gl` nel bundle: resta lazy (come deciso in 179).
- Il token Mapbox pubblico per la mappa nel browser va ristretto per referrer.
