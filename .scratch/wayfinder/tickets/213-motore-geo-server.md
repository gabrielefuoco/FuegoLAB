---
id: 213
title: "Motore geo (server): Google Places per i POI, Google Routes per il routing, ottimizzatore su matrice e freni di budget"
label: wayfinder:task
status: open
assignee: null
blocked_by: [177]
milestone: M15
created: 2026-12-16
closed: null
---

## Question

Deciso nel grilling del 2026-12-16: la parte geografica di Viaggetto si rifà, perché le cose che
funzionavano male erano tre (ricerca posti, resa sulla mappa, routing). Qui il **lato server**: il
plugin `trips` parla con **Google Maps Platform**.

- **Ricerca POI — Google Places API (New)**: `searchText` / `searchNearby` con **field mask
  Essentials** (nome, posizione, indirizzo, categoria) per non pagare prezzi Pro; Geocoding come
  ripiego per gli indirizzi. Sostituisce `searchPlaces` (Mapbox Geocoding v6, che i POI non li
  cerca proprio: Mapbox li ha tolti da lì).
- **Routing — Google Routes API** (`computeRoutes`, modi a piedi e auto in v1): i waypoint di un
  giorno, distanza/tempo per tratta. Sostituisce `getRoute` (Mapbox Directions, senza steps e senza
  traffico).
- **Ottimizzatore**: matrice di distanze vera (Routes `computeRouteMatrix`) + **2-opt** al posto del
  nearest-neighbor su Haversine (`utils/spatialUtils.ts`); parte dall'ancora del giorno, rispetta
  l'ordine.
- **Freni di budget** (decisi dopo la domanda «50/giorno è troppo poco»): contatore giornaliero e
  mensile in tabella, con **`GEO_DAILY_CAP=300`** e **`GEO_MONTHLY_CAP=5000`** da `.env` (sotto le
  10.000/mese gratuite Essentials), **cache** dei risultati (la stessa ricerca due volte non si
  paga), solo campi Essentials. Documentare nella README la **quota hard sul progetto Google Cloud**
  (~500/giorno per API) e il budget alert; la chiave Google sta lato server (non nel bundle web).
- **Test**: `fetch` finto (niente rete): ricerca, routing, ottimizzatore, e i freni (oltre la soglia
  il tool risponde «limite raggiunto», la cache evita la chiamata).

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/mapboxService.ts` — da sostituire (`searchPlaces`,
  `getRoute`)
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/utils/spatialUtils.ts` — `optimizeRouteTSP`
- `plugins/trips/server/` (da 177), `tickets/178` — i tool del Pianificatore che la chiamano
- Google Places API (New) e Routes API — docs correnti (field mask, SKU)
- `server/src/core/env.ts` — `GEO_*`, chiave Google

## Acceptance / Done when

- `search_places` / `find_nearby_places` trovano POI (non solo indirizzi) con categoria e vicinanza;
  `calculate_route` dà distanza/tempo per modo; `optimize_day_route` usa la matrice vera e 2-opt.
- Con la soglia raggiunta il tool si ferma; la cache evita le chiamate ripetute; nessuna chiave nei
  log.
- `bun run typecheck && bun test` verdi.

## Risks

- Google Cloud: carta collegata → i freni sono la quota del progetto e il contatore; il `fieldMask`
  sbagliato (un campo Pro) fa salire il prezzo di tutta la chiamata. Documentare i campi ammessi.
- Due API da imparare (Places + Routes): il payload delle Routes è più verboso del Directions di
  Mapbox.
