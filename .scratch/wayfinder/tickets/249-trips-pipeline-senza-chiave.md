---
id: 249
title: "Trips: adozione della pipeline keyless (tool, geocodifica, prompt) e rimozione del client Places"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [247, 248]
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

Togliere la Places API (Demo Key) da Viaggi e farlo passare alla pipeline keyless, con i **tool
separati** composti dall'agente (decisione 243):

- **Tool del Pianificatore**: via `search_places`/`find_nearby_places` basati su Places. Restano i
  tool del Core `enrich_places`, `geocode_place`, `google_maps_place` (con `allowlist` aggiornata in
  `plugins/trips/server/index.ts` e `TRIPS_TOOL_NAMES`).
- **Prompt** (`plugins/trips/server/prompt.ts`): flusso «spawna agy per la ricerca (nome+indirizzo
  in lingua originale, budget deciso da utente/agente: 10 o 100, nessun limite fisso; benvenuto
  l'extra) → `enrich_places` → `google_maps_place` → componi la card (PlacesCarousel) / proponi
  tappe». Togliere i riferimenti ai limiti Places e alla «Demo Key»; aggiornare le note su
  rating/foto (ora disponibili dallo scraping, senza attribuzione).
- **Geocodifica interna** (`tripsService.geocodeStage/geocodeDayAnchor`, `defaultGeocode`): usa
  Nominatim (245/247); con coordinate o `placeId` espliciti non si geocodifica (comportamento
  attuale da conservare); nessuna chiave.
- **Rotta** `GET /trips/places/search`: usare Nominatim (o toglierla se resta senza chiamante web).
- **Rimozione Places**: `plugins/trips/server/places.ts`, l'uso di `@core/places/client` in
  `tripsService`/`tools`/`routes`, il `placesForPhotos` con `resolvePlaceId` in
  `server/src/core/core.ts` (le foto restano solo scraping), e dal server le variabili
  `GOOGLE_MAPS_API_KEY`/`GOOGLE_MAPS_DEMO_KEY`/`GEO_DAILY_CAP` (`server/src/core/env.ts`,
  `.env.example`, docs). Le `VITE_GOOGLE_MAPS_*` restano finché non si fa 250.
- **Pin tappa**: con risultato Google → coordinate; con solo Nominatim (`approx`) → tappa senza
  coordinate; l'ancora del giorno può avere pin approssimativo etichettato (vedi 251).

## Material

- `to-questionnaire-posti-viaggi.md` — decisioni su agy, rating, pin, fallback
- `plugins/trips/server/{tools.ts,places.ts,routes.ts,tripsService.ts,prompt.ts,index.ts}`
- `server/src/core/core.ts` l. 623–639 (foto + resolvePlaceId), `server/src/core/env.ts`
- Test: `plugins/trips/server/__tests__/*`, `server/src/core/places/__tests__/*`
- Ticket 213/178 (design superato) e 243 (decisioni)

## Acceptance / Done when

- Nessun percorso di codice server chiama più `places.googleapis.com` né legge una chiave Google
  lato server (grep + test).
- Tool del Pianificatore e prompt aggiornati; test del planner e delle rotte aggiornati e verdi.
- Geocodifica tappe/giorni via Nominatim; casi senza risultato gestiti come oggi (tappa senza
  coordinate, niente errore).
- `.env.example` e spec aggiornati sulle variabili rimosse.

## Risks

- Regressioni nel planner (il modello deve imparare il nuovo flusso a tool separati): tenere i
  test di prompt/strumenti e provare un giro reale su un'istanza di prova.
- La rotta `/trips/places/search` è oggi senza chiamante nel web: decidere se aggiornarla o
  rimuoverla (nel dubbio, aggiornarla a Nominatim).

## Resolution (24 dic 2026)

- **Tool del Pianificatore**: via `search_places` e `find_nearby_places` (tool, schemi, label,
  `placeView`, l'hint «quota Places»); restano i tool del Core `enrich_places`,
  `geocode_place`, `google_maps_place` (già in `planCoreToolNames` per tutti gli agenti,
  verificato dal test `keyless.test.ts`). `TRIPS_TOOL_NAMES`/`TRIPS_TOOL_LABELS` non li citano.
- **Geocodifica interna**: le **tappe** non si geocodificano più (né Places né Nominatim): o il
  chiamante passa `lat/lng` + `placeId` da `google_maps_place`, o la tappa resta senza pin e il
  risultato del tool lo dice (`coordinates: { ok: false, hint }`, invito a chiamare
  `google_maps_place`). L'**ancora del giorno** usa Nominatim (`geocodeAddress`, iniettabile) e
  salva `anchor_approx` (migration plugin `0002_day_anchor_approx.sql`): pin approssimativo,
  etichetta «posizione stimata» in UI (251). `initialize_day_geography` e l'`anchorName` di
  `generate_full_itinerary` passano da Nominatim con `anchorApprox: true`; coordinate esplicite →
  `anchorApprox: false`. `fix_geocoding_for_day` non geocodifica le tappe: ricalcola l'ancora
  (Nominatim) e restituisce `stagesNeedingCoordinates` + hint.
- **Servizio** (`tripsService`): via `places`/`PlacesClient`, `defaultGeocode` Places e
  `geocodeStage`; `geocodeDayAnchor` → Nominatim con `approx: true`;
  `splitNominatimAddress`/`nominatimGeocode` esportati.
- **Rotte**: POST/PATCH tappe senza geocodifica (PATCH con indirizzo nuovo e nessun `placeId`
  azzera il `placeId` vecchio); POST/PATCH giorni salvano `anchorApprox`. `GET /trips/places/search`
  **aggiornata a Nominatim** (`{ name, address, lat, lng, osmId }`, un risultato, niente
  `placeId`; via `nearLat/nearLng`): nessun chiamante web, resta utile al campo Luogo.
- **Prompt** riscritto: flusso agy (nome+indirizzo in lingua originale, budget di ricerche deciso
  da utente/agente, nessun limite fisso, extra benvenuto) → `enrich_places` (Nominatim) →
  `google_maps_place` (coordinate esatte, `place_id`, indirizzo locale+EN, orari, rating, foto) →
  PlacesCarousel/tappe; rating/foto/orari senza attribuzione; pin: tappa senza coordinate se solo
  Nominatim, ancora approssimativa. Rimossi ogni riferimento a Places, Demo Key, quota,
  `search_places`/`find_nearby_places`.
- **Rimozione Places lato server**: cancellati `server/src/core/places/client.ts`,
  `server/src/core/places/env.ts`, `plugins/trips/server/places.ts` e
  `server/src/core/places/__tests__/places.test.ts`; `FetchLike` in `places/fetch.ts`; `photos.ts`
  senza `resolvePlaceId`/`photosViaPlaces` (foto solo scraping); `core.ts` con
  `createPlacePhotosService({})`; `places` fuori da `env.ts`; `.env.example` senza
  `GOOGLE_MAPS_API_KEY`/`GOOGLE_MAPS_DEMO_KEY`/`GEO_DAILY_CAP` (docs: nessun riferimento).
- **Test**: `tripsPlanner/tripsRoutes/tripsService` riscritti su fake Nominatim (fetch iniettato
  nel client vero, `minIntervalMs: 0`); nuovi casi: tappa senza coordinate + hint, ancora con
  `anchorApprox`, rotte senza geocodifica, PATCH che azzera il `placeId` stantio, migration 0002,
  prompt/allowlist senza tool Places; nuovo `places/__tests__/keyless.test.ts` che scandisce i
  sorgenti server (`places.googleapis.com/v1`, chiavi, simboli Places) e verifica che `parseEnv`
  ignori le vecchie variabili. Suite intera verde (2422 pass), `bun run typecheck` pulito
  (shared/server/web/cli).

**Punti aperti**: `GET /trips/places/search` non ha chiamanti nel web (contratto cambiato in
`osmId`, senza `placeId`); l'etichetta «posizione stimata» per `anchorApprox: true` è della UI
(ticket 251); la verifica della soglia 200 m resta il ticket 252.
