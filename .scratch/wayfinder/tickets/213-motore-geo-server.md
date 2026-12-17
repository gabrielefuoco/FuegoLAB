---
id: 213
title: "Motore geo (server): ricerca POI e geocoding con la Maps Demo Key (senza carta), link a Google Maps, niente routing"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [177]
milestone: M15
created: 2026-12-16
closed: 2026-12-17
---

## Question

Dopo il grilling del 16–17/12 (deepsearch + la prova dello slave agy + la mappa 10): il motore geo
di Viaggi si riduce a **trovare posti e indirizzi** e a costruire **link a Google Maps**. **Niente
routing, niente ottimizzatore, niente carta.** I voti non sono un campo strutturato: li racconta uno
**slave agy** con la sua ricerca Google, in prosa (mappa 10).

- **Dove vive**: il client Places (Demo Key, contatore `GEO_DAILY_CAP`, field mask, cache 30
  giorni, ToS) nasce come **servizio del Core** (`core/places`) — generico e riusabile da qualunque
  agente/plugin; il plugin Viaggi aggiunge solo le rotte/tappe e i tool
  `search_places`/`find_nearby_places` del Pianificatore.
- **Fonte: Google Places API (New)** con la **Maps Demo Key** (nessun account di fatturazione, nessuna
  carta; **100 richieste/giorno per API**; l'account Google personale). Una chiamata
  `places:searchText` o `places:searchNearby` con field mask: `displayName`, `formattedAddress`,
  `location`, `primaryType`, `regularOpeningHours`, `id` (place_id), `googleMapsUri` → fino a 20
  risultati. **Niente `rating`/`userRatingCount`/foto** (la Demo Key esclude gli UGC: voti e
  recensioni restano fuori). `openNow`, `includedType`, `locationRestriction`/`locationBias`
  disponibili.
- **Chi consiglia, chi compila** (aggiornato il 17/12): il consiglio sui posti lo dà uno **slave
  agy** (ricerca Google, `--effort low`) che chiude il report con un blocco **YAML** leggero (nome,
  voto, indirizzo); il Pianificatore legge il blocco (`slave_show`) e chiama `search_places` per
  ogni nome (Demo Key → coordinate, `place_id`, orari), poi propone le tappe. (Uno slave pi può fare
  lo stesso giro con `web_search` + `search_places`: è un'opzione.)
- **Niente routing né ottimizzatore**: l'ordine delle tappe lo decide il Pianificatore in chat.
  Le indicazioni le dà **Google Maps con un click**:
  - tappa: `https://www.google.com/maps/search/?api=1&query=<lat>,<lng>&query_place_id=<id>`
  - giro del giorno: `https://www.google.com/maps/dir/?api=1&origin=<…>&destination=<…>&waypoints=<a>|<b>|<c>`
  Funzioni pure, testate.
- **ToS Google**: il `place_id` si può tenere; coordinate/indirizzi in cache al massimo 30 giorni → lo
  stage salva `place_id` + indirizzo, le coordinate si riprendono; niente dati Google su mappa non
  Google → la mappa è **Google Maps JS** (214).
- **Budget/freni**: il freno fisico è **la Demo Key stessa** (100/giorno per API, poi si ferma: zero
  addebiti possibili). In più un contatore locale in tabella (**`GEO_DAILY_CAP=100`**, letto da
  `.env`) con un messaggio chiaro. **Nessuna carta, nessun billing, nessun credito.** Se un giorno
  arriverà una carta (chiave standard), i voti strutturati di Places saranno un ticket a parte: oggi
  fuori scope.
- La chiave AI Studio (Gemini) resta **inutilizzata**: il Grounding Google Maps è paid-only — nota
  per chi la ritrova.

## Material

- `C:/Users/gabri/Documents/Second_Brain/Senza nome 1.md` — la deepsearch (sezioni 1, 2, 4, 5, 6)
- Google Maps Demo Key: `https://developers.google.com/maps/billing-and-pricing/demo-key-setup` —
  100 richieste/giorno per API, UGC escluso («foto e recensioni non disponibili»)
- Google Places API (New): `places:searchText`, `places:searchNearby`, *Place Data Fields*
- `plugins/trips/server/` (da 177), `tickets/178` — i tool del Pianificatore
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/mapboxService.ts` — da sostituire
- `server/src/core/env.ts` — `GOOGLE_MAPS_API_KEY` (Demo Key), `GEO_DAILY_CAP`
- `tickets/216`, `tickets/217` — i tool slave che il Pianificatore usa per i consigli

## Acceptance / Done when

- `search_places` / `find_nearby_places` ritornano posti con nome, indirizzo, coordinate, `place_id`,
  orari (se il campo risponde) e link a Google Maps; i filtri `openNow`/`includedType` funzionano; i
  campi di voto **non** vengono chiesti.
- I link (tappa e percorso del giorno) sono costruiti da funzioni pure con test.
- Oltre `GEO_DAILY_CAP`/giorno il tool risponde «limite raggiunto» e non chiama Google; nel README
  c'è come ottenere la Demo Key.
- `bun run typecheck && bun test` verdi (fetch finto, niente rete).

## Risks

- I termini della Demo Key la dicono «for testing and prototyping, not designed for production» e
  Google può revocarla o cambiarne le quote: per un'app personale a due utenti è la zona grigia in
  cui viviamo; se sparisce, il ripiego è Geoapify (3.000 crediti/giorno, senza carta) o Mapbox.
- Un campo di troppo nel field mask potrebbe chiedere uno SKU non concesso dalla Demo Key (rating è
  UGC) — la maschera sta in un posto solo.
- La chiave Maps JS sta nel browser: va ristretta per referrer (214).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `2f94b5b`): servizio del Core `server/src/core/places/` — `createPlacesClient` / `createPlacesClientFromEnv` con `searchText` e `searchNearby` (Places API New, **Maps Demo Key** da `GOOGLE_MAPS_DEMO_KEY`, field mask `displayName`/`formattedAddress`/`location`/`primaryType`/`regularOpeningHours`/`id`/`googleMapsUri`, niente rating/foto), freno giornaliero `GEO_DAILY_CAP` (default 100) con errore tipizzato, cache con TTL ≤ 30 giorni (ToS), link a Google Maps come funzioni pure (tappa: `maps/search/?api=1&query=<lat>,<lng>&query_place_id=<id>`; giro: `maps/dir/?api=1&origin=…&destination=…&waypoints=…`). 37 test con fetch finto. I tool `search_places`/`find_nearby_places` del Pianificatore sono del 178.
