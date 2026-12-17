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

- **Ricerca POI — Google Places API (New)** via REST (`places:searchText` / `places:searchNearby`,
  header `X-Goog-Api-Key` + `X-Goog-FieldMask`). Attenzione ai prezzi verificati (2026-12): per
  Text/Nearby Search i campi utili (`displayName`, `location`, `formattedAddress`, `primaryType`)
  sono **SKU Pro** — 5.000 eventi gratis/mese, poi **$32/1.000** per la ricerca; `Place Details Pro`
  $17/1.000. La via più economica: **Text Search (IDs only, gratis) → Place Details Pro** sui
  primi N (5.000 gratis/mese, $17/1.000). Geocoding come ripiego per gli indirizzi. Sostituisce
  `searchPlaces` (Mapbox Geocoding v6, che i POI non li cerca proprio).
- **Routing — Google Routes API** (`directions/v2:computeRoutes`, modi a piedi e auto in v1): SKU
  **Essentials** = funzioni base con **fino a 10 waypoint intermedi** (10.000 gratis/mese, $5/1.000);
  `TRAFFIC_AWARE` o `optimizeWaypointOrder` → **Pro** (5.000 gratis/mese, $10/1.000). Massimo 25
  waypoint per richiesta.
- **Ottimizzatore — `optimizeWaypointOrder` di Google, non più 2-opt + matrice**: si manda il giro
  al Routes con `optimizeWaypointOrder: true` (senza waypoint `via: true` e senza
  `TRAFFIC_AWARE_OPTIMAL`) e si legge `routes.optimizedIntermediateWaypointIndex` — Google ordina i
  waypoint per tempo, distanza e svolte (SKU Pro, $10/1.000). La matrice (`computeRouteMatrix`, **a
  elemento**: origini×destinazioni, max 625 elementi per richiesta) serve solo per i tempi fra
  tappe. (Per orari di apertura o più veicoli esiste la Route Optimization API — fuori v1.)
- **Zero euro per davvero: si parte dalla Google Maps Demo Key** (deciso il 2026-12-16, dopo che
  l'utente ha detto «manco un euro»). Niente account di fatturazione, niente carta: **100 richieste
  al giorno per API** (Places API (New), Compute Routes, Maps JS, Geocoding v4) e poi si ferma fino
  al giorno dopo — nessun addebito possibile; account Google personale (@gmail), niente
  recensioni/foto (UGC esclusi), termini «testing/prototyping». Il freno è il suo; in più un
  contatore locale (`GEO_DAILY_CAP=100`) per fermarsi con un messaggio chiaro e la **cache** (ToS:
  contenuti in cache al massimo **30 giorni**; i **place ID** si possono tenere per sempre).
  **Passare alla chiave propria** poi è un cambio di `.env` (`GOOGLE_MAPS_API_KEY` + billing): da lì
  valgono `GEO_DAILY_CAP`/`GEO_MONTHLY_CAP` (5.000/mese per SKU Pro), quota hard sul progetto Cloud
  (~500/giorno per API) e budget alert — documentato nel README. **Attribuzione** «Powered by
  Google» dove si mostrano i dati Google. La chiave sta lato server (non nel bundle web).
- **Niente SDK**: le librerie ufficiali Node (`@googlemaps/places` 3.2.0 preview, `@googlemaps/routing`
  3.3.0) sono client gRPC pesanti; il plugin usa REST + `fetch` (testabile con `fetch` finto). In
  sviluppo esiste la **Maps Demo Key** (gratis, senza billing, limiti giornalieri) per prototipare.
- **Test**: `fetch` finto (niente rete): ricerca, routing, ottimizzatore, e i freni (oltre la soglia
  il tool risponde «limite raggiunto», la cache evita la chiamata).

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/mapboxService.ts` — da sostituire (`searchPlaces`,
  `getRoute`)
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/utils/spatialUtils.ts` — `optimizeRouteTSP`
- `plugins/trips/server/` (da 177), `tickets/178` — i tool del Pianificatore che la chiamano
- Google Places API (New) e Routes API — docs correnti: `places/.../data-fields` (campi→SKU),
  `routes/usage-and-billing` (SKU), `routes/opt-way` (`optimizeWaypointOrder`), la pagina dei prezzi
  (`maps/billing-and-pricing/pricing`), `places/.../policies` + ToS §3.2.3 (cache 30 giorni, place
  ID per sempre, attribuzione), `maps/billing-and-pricing/demo-key-setup` (Maps Demo Key)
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
