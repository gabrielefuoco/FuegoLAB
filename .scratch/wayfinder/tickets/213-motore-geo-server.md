---
id: 213
title: "Motore geo (server): ricerca POI con voti e orari (Google Places New), link a Google Maps, niente routing"
label: wayfinder:task
status: open
assignee: null
blocked_by: [177]
milestone: M15
created: 2026-12-16
closed: null
---

## Question

Dopo il grilling del 2026-12-16 (sulla deepsearch: `C:/Users/gabri/Documents/Second_Brain/Senza
nome 1.md`) il motore geo di Viaggi si riduce a **trovare posti** (dove mangiare, cosa vedere) con
**voti, numero di recensioni e orari**, e a costruire **link a Google Maps**. **Niente routing, niente
ottimizzatore**: l'ordine delle tappe lo decide il Pianificatore in chat (ha le coordinate).

- **Fonte: Google Places API (New)** con **chiave standard** (billing + quota). Una chiamata
  `places:searchText` (o `places:searchNearby` quando l'agente ha già un punto) con field mask:
  `displayName`, `formattedAddress`, `location`, `primaryType`, `rating`, `userRatingCount`,
  `regularOpeningHours`, `googleMapsUri`, `id` (place_id) → fino a **20 risultati** con voto, orari,
  indirizzo e link. `rating`, `userRatingCount` e `regularOpeningHours` sono **SKU Enterprise** →
  la chiamata è Enterprise: **1.000 eventi/mese gratis**, poi $35/1.000 (Text Search Enterprise);
  `Place Details Enterprise` $20/1.000 se serve il dettaglio. `openNow`, `includedType`,
  `locationRestriction`/`locationBias` disponibili nella richiesta.
- **Cosa ci fa l'agente**: cerca nei dintorni («in via X» = l'ancora del giorno o un indirizzo
  detto in chat), poi **sceglie i migliori** (voto, numero di recensioni, aperto adesso, vicino) e
  li propone in chat; l'utente sceglie → tappa.
- **Niente routing né ottimizzatore**: si buttano Routes API, `optimizeWaypointOrder`, matrice,
  2-opt. Le indicazioni stradali le fa **Google Maps**, con un click.
- **Link a Google Maps (nessuna API, nessuna chiave)**:
  - tappa: `https://www.google.com/maps/search/?api=1&query=<lat>,<lng>&query_place_id=<id>`
  - giro del giorno: `https://www.google.com/maps/dir/?api=1&origin=<…>&destination=<…>&waypoints=<a>|<b>|<c>`
    (fino a ~9 tappe intermedie). Funzioni pure, testate.
- **ToS Google**: il **`place_id` si può tenere per sempre**; indirizzi e coordinate Google in
  cache al massimo **30 giorni**. Lo stage salva `place_id` (durevole) + l'indirizzo; le coordinate
  si riprendono dal `place_id` quando serve. Niente dati Google su mappa non-Google → la mappa è
  **Google Maps JS** (214).
- **Freni di budget** (decisi il 16/12): contatore in tabella, **budget app 95/giorno e 950/mese**
  (95% del gratis) con stop e messaggio chiaro; **quota hard Google Cloud: 100/giorno** su Places
  API (New) e **100/giorno** su Maps JavaScript API (100×31 = 3.100 < 10.000 gratis: lì lo zero è
  garantito da Google); **budget alert a 0,01 €**. Chiave lato server; la chiave Maps JS del
  browser va ristretta per referrer.

## Material

- `C:/Users/gabri/Documents/Second_Brain/Senza nome 1.md` — la deepsearch (sezioni 1, 2, 4, 5, 6)
- Google Places API (New): `places:searchText`, `places:searchNearby`, *Place Data Fields* (rating,
  userRatingCount, regularOpeningHours → Enterprise), prezzi
- `plugins/trips/server/` (da 177), `tickets/178` — i tool del Pianificatore che la chiamano
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/mapboxService.ts` — da sostituire (il
  geocoding diventa Places)
- `server/src/core/env.ts` — `GOOGLE_MAPS_API_KEY`, soglie del budget

## Acceptance / Done when

- `search_places` / `find_nearby_places` ritornano posti con **voto, n. recensioni, orari**,
  indirizzo, `place_id` e link a Google Maps; i filtri `openNow`/`includedType` funzionano.
- I link (tappa e percorso del giorno) sono costruiti da funzioni pure con test.
- Oltre 95/giorno o 950/mese il tool risponde «limite raggiunto» e non chiama Google; nel README i
  passi per la quota Cloud (100/giorno su Places e su Maps JS) e l'alert a 0,01 €.
- `bun run typecheck && bun test` verdi (fetch finto, niente rete).

## Risks

- La quota Cloud è giornaliera, non mensile: il tetto di 950/mese lo tiene il contatore dell'app
  (in tabella, testato) + l'alert a 0,01 €.
- Un campo di troppo nel field mask cambia lo SKU (rating e orari portano a Enterprise): tenere la
  maschera scritta in un posto solo.
- La chiave Maps JS sta nel browser: va ristretta per referrer (214).
