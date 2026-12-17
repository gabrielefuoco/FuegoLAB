---
id: 214
title: "La mappa che si vede: Google Maps JS, marker numerati per giorno, frecce tra le tappe, link a Google Maps"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [179]
milestone: M15
created: 2026-12-16
closed: 2026-12-17
---

## Question

Decisa nel grilling del 2026-12-16 (dopo la deepsearch): la mappa della Vista Viaggio passa da
Mapbox a **Google Maps JavaScript API** (i dati dei posti sono di Google — «dati Google su mappa
Google», coerente coi ToS; il token Mapbox esce di scena). Niente percorsi stradali: i collegamenti
li disegna l'agente come frecce.

- **Marker leggibili**: numerati nell'ordine del giorno e **colorati per giorno**; popup con nome,
  **voto**, indirizzo; click → Google Maps (`googleMapsUri`/`place_id`). Le tappe **senza
  coordinate** non sono marker: si vedono come «da sistemare» nella timeline (il Pianificatore ha
  `fix_geocoding_for_day`).
- **Frecce tra le tappe**: una polilinea di **segmenti dritti** tra tappe consecutive, nell'ordine
  dell'itinerario, con una freccia che indica la direzione (nessuna strada: è uno schizzo). Se un
  giorno ha molte tappe, si disegna solo quello selezionato.
- **Fit-bounds** automatico su giorno/viaggio; legenda dei giorni; filtro «giorno» / «tutto il
  viaggio».
- **Link**: «Apri in Google Maps» su ogni tappa e **«Percorso del giorno»** (link con i waypoint,
  costruito in 213) dalla vista del giorno.
- **Chiave e caricamenti**: Maps JavaScript API con la **Maps Demo Key** (stessa chiave del
  server, ristretta per referrer), `AdvancedMarkerElement` richiede un **`mapId`** (gratis in
  console, legato al progetto). **100 caricamenti/giorno** dalla Demo Key, poi si ferma (nessun
  addebito possibile) — il contatore app in 213.
- **Attribuzione** Google sulla mappa. Funzioni pure (bounds, colori, ordinamento, link) testabili
  senza browser.

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/src/components/TripMapView.tsx` — la mappa di oggi
  (react-map-gl/Mapbox: da riscrivere)
- `plugins/trips/web/` (da 177/179), `tickets/179`, `tickets/213`
- Google Maps JavaScript API: `AdvancedMarkerElement` + `mapId`, `InfoWindow`, `Polyline`,
  `fitBounds`; gli esempi `googlemaps-samples/js-api-samples`
- `web/src/core/ui/` — design system

## Acceptance / Done when

- Le tappe si vedono come marker numerati e colorati per giorno; il popup mostra nome e voto; il
  click apre Google Maps; il fit-bounds funziona su giorno e viaggio; le frecce collegano le tappe
  nell'ordine; il link «Percorso del giorno» apre Google Maps con i waypoint.
- Una tappa senza coordinate non rompe la mappa e si segnala nella timeline.
- `bun run typecheck && bun test && bun run build:web` verdi.

## Risks

- `AdvancedMarkerElement` senza `mapId` non si disegna: il mapId va creato in console e messo in env.
- La chiave Maps JS sta nel bundle: restrizioni per referrer obbligatorie; i caricamenti oltre le
  100/giorno sono bloccati dalla Demo Key (213).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `8233fd6`): `TripMap` lazy (Google Maps JavaScript API caricata solo nel chunk della vista Viaggio) con `VITE_GOOGLE_MAPS_DEMO_KEY` + `VITE_GOOGLE_MAPS_MAP_ID` e placeholder chiaro senza chiave/mapId; marker numerati e colorati per giorno (`AdvancedMarkerElement`) con popup (nome, orario, indirizzo, descrizione, «Apri in Google Maps»), frecce dritte (`Polyline`) tra tappe consecutive del giorno selezionato, fit-bounds giorno/viaggio, legenda e filtro, «Percorso del giorno» con waypoint, attribuzione Google, avviso per le tappe senza coordinate; link puri replicati dal 213 (stesse stringhe). 12 test nuovi; `bun run build:web` verde (Google solo nel chunk lazy).
