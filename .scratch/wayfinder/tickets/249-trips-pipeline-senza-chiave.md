---
id: 249
title: "Trips: adozione della pipeline keyless (tool, geocodifica, prompt) e rimozione del client Places"
label: wayfinder:task
status: open
assignee: null
blocked_by: [247, 248]
milestone: M19
created: 2026-12-24
closed: null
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
