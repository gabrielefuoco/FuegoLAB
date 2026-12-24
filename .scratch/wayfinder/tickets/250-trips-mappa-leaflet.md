---
id: 250
title: "Trips web: TripMap su Leaflet + tile OSM — zero chiavi nel progetto"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

La mappa è l'ultimo pezzo che usa la Demo Key (Google Maps JavaScript API). Decisione 243:
**Leaflet + tile OSM**, zero chiavi in tutto il progetto. `TripMap` deve restare alla pari con
quello che fa oggi: marker numerati e colorati per giorno, polilinee di giornata (da `routeLines`),
fit-bounds, filtro giorno/tutto il viaggio, popup con nome/orario/indirizzo/link a Google Maps.

- Sostituire l'interno di `plugins/trips/web/components/TripMap.tsx` con Leaflet (marker, popup,
  polyline, fitBounds); `mapUtils.ts` resta puro e testato, cambia solo il renderer.
- Rimuovere `plugins/trips/web/googleMaps.ts` e le variabili `VITE_GOOGLE_MAPS_DEMO_KEY` /
  `VITE_GOOGLE_MAPS_MAP_ID` da `.env.example`, `Dockerfile`, `docker-compose.yml`, `web/src/vite-env.d.ts`
  e dal bundle.
- Attribuzione: per le tile OSM è obbligatoria (riga piccola «© OpenStreetMap contributors»); non
  c'entra con la decisione «nessuna attribuzione» (che riguarda i dati Google).
- Il pin approssimativo (`approx`) solo su giorno/ancora, con etichetta «posizione stimata» (vedi
  251): il renderer deve poterlo distinguere.

## Material

- `plugins/trips/web/components/TripMap.tsx`, `plugins/trips/web/mapUtils.ts`, `plugins/trips/web/googleMaps.ts`
- Test: `plugins/trips/web/__tests__/mapUtils.test.ts`, `tripsView.test.tsx`
  (aggiornare i mock: non più `google.maps` ma Leaflet)
- `DESIGN.md` (tokens), dipendenza `leaflet` nel workspace web (da aggiungere a `package.json`)
- Ticket 214 (mappa Google JS attuale), decisione 243 («Mappa»)

## Acceptance / Done when

- `TripMap` funziona con Leaflet/OSM: marker per giorno con numero e colore, popup con link Maps,
  polilinea di giornata, fit-bounds, filtro giorno; test aggiornati e verdi.
- nessuna occorrenza di `googleapis.com/maps` né di `VITE_GOOGLE_MAPS_*` in codice/config/bundle.
- Controllo visivo desktop+telefono, chiaro/scuro (token di `DESIGN.md`).

## Risks

- Attribuzione OSM e tile pubbliche: uso familiare ok; se cresce il traffico, valutare tile
  provider/self-host.
- Leaflet non ha AdvancedMarker: i pin numerati sono `divIcon` HTML (riusare lo stile attuale).

## Resolution

Fatto (commit `044cd48`, mergiato in `b426807`; ritocchi dalla review in `4819e81`):
`TripMap` riscritto su **Leaflet + tile OSM** (attribuzione «© OpenStreetMap contributors»),
marker numerati/colorati per giorno come `divIcon`, polilinee di giornata, fit-bounds, popup con
link a Google Maps, stato vuoto e avviso tappe senza coordinate; **filtro Giorno / Tutto il viaggio**
con `SegmentedControl` (scope `day`/`trip` su `visibleMarkers`/`routeLines`/`fitPoints`);
**marker dell'ancora** quando `anchorApprox` con etichetta «posizione stimata» (badge `Chip` con
tono `warning`, condiviso con `TripsPanel`). Rimossi `plugins/trips/web/googleMaps.ts` e le
variabili `VITE_GOOGLE_MAPS_DEMO_KEY`/`VITE_GOOGLE_MAPS_MAP_ID` da `.env.example`, `Dockerfile`,
`docker-compose.yml` e i18n; aggiunte `leaflet` + `@types/leaflet` nel workspace web. Test web
aggiornati (fake Leaflet adapter in `tripsView.test.tsx`, `mapUtils.test.ts` senza Google);
`bun test plugins/trips/web` verde, typecheck e build web puliti; nessun `googleapis.com/maps` né
`VITE_GOOGLE_MAPS_*` residuo nel codice/config.
