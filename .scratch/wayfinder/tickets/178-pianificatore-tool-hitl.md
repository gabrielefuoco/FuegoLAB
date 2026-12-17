---
id: 178
title: "Il Pianificatore: i tool di Viaggetto come tool del plugin (senza routing), e le modifiche in proposta HITL"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [174, 177, 213]
milestone: M7
created: 2026-12-16
closed: 2026-12-17
---

## Question

In v1 la Viaggi ha **un solo agente, il Pianificatore** (grilling, 2026-12-16). I suoi tool sono
quelli già scritti in Viaggetto: si portano, non si reinventano; le letture girano, le modifiche
diventano proposte HITL. **Senza routing** (deciso il 16/12 dopo la deepsearch): niente indicazioni
stradali né ottimizzatore — l'ordine delle tappe lo decide l'agente in chat e le indicazioni le dà
Google Maps con un link (213).

- **Lettura** (eseguono): `search_places` e `find_nearby_places` (POI con nome, indirizzo,
  coordinate, place_id via Places New — **Maps Demo Key**, 213), `get_weather_forecast`
  (open-meteo), `fetch_place_details` (Wikipedia it). **Si buttano** `calculate_route` e
  `optimize_day_route` (erano Mapbox Directions e il TSP su Haversine): l'agente propone l'ordine
  leggendo le coordinate, per le indicazioni c'è il link a Google Maps.
- **I tool slave** (mappa 10, 216–217) sono tra i suoi tool: per «dove mangio in via X» spawna uno
  slave **agy** col brief e **`effort: "low"`**, aspetta il risveglio e legge il report — un blocco
  **YAML** leggero (nome, voto, indirizzo). Poi **compila** lui: chiama `search_places` (Demo Key)
  per ogni nome → coordinate, `place_id`, orari → propone le tappe. (Uno slave pi con `web_search` e
  `search_places` può fare tutto: opzione.)
- **Modifica** (proposte, un handler `trips.*`): `add_trip_stage`, `update_trip_stage`,
  `delete_trip_stage`, `move_trip_stage`, `create_day`, `update_trip_day`, `delete_trip_day`,
  `initialize_day_geography`, `fix_geocoding_for_day`, `generate_full_itinerary`.
  Le proposte arrivano come `propose_*` sul modello di `books` (`propose_book_actions`), con un
  handler unico per l'itinerario (o più handler `trips.<azione>`): il commit deve restare
  transazionale. `needsApproval` di Viaggetto → HITL (confermabile da qualunque membro, vedi 174).
- **«Dove mangio in via X?»**: l'agente delega a uno slave agy il consiglio (ricerca Google,
  effort basso, output YAML leggero), poi geocodifica i nomi con `search_places` e ne fa tappe; ogni
  tappa porta il suo link a Google Maps (213/214).
- **Niente calcolo geografico in codice** salvo le funzioni dei link; il geocoding passa da Places.
- Chiavi esterne: `GOOGLE_MAPS_API_KEY` (server, 213), niente chiave per open-meteo/Wikipedia.
- System prompt del Pianificatore (in italiano, stile di Viaggetto: propone, non impone).

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/aiService.ts` — i tool, il loop, il gate
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/mapboxService.ts` — `searchPlaces`, `getRoute`
  (da sostituire: Places in 213; `getRoute` si butta)
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/weatherService.ts`, `wikipediaService.ts`
- `plugins/books/server/tools.ts`, `hitlHandlers.ts` — il modello `propose_*` + handler
- `plugins/fitness/server/prompts.ts` — forma del system prompt
- `plugins/trips/server/` (da 177)

## Acceptance / Done when

- L'agente legge l'itinerario dell'istanza e propone una modifica; la card HITL mostra il piano;
  alla conferma l'itinerario è aggiornato per tutti i membri.
- `search_places`/`find_nearby_places` (voti e orari), `fix_geocoding_for_day` e
  `generate_full_itinerary` esistono come tool e sono coperti da test con servizi finti (nessuna
  rete); `calculate_route` e `optimize_day_route` **non** esistono più.
- `bun run typecheck && bun test` verdi.

## Risks

- Le proposte di `generate_full_itinerary` possono essere grandi: la card HITL e il payload vanno
  tenuti leggibili e con un tetto (la vecchia `maxToolCalls: 5`).
- La chiave Google lato server non deve finire nel bundle web (quella della mappa è un'altra
  chiave, ristretta per referrer — 214).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `ab793d2`): **15 tool del Pianificatore** — lettura che eseguono: `get_itinerary`, `search_places`, `find_nearby_places` (via servizio Places del Core, Demo Key), `get_weather_forecast` (open-meteo), `fetch_place_details` (Wikipedia it) — senza `calculate_route` né `optimize_day_route`; **10 tool di modifica** che diventano proposte HITL con un **handler unico `trips.itinerary`** (commit sincrono transazionale con `TripsService.withTx`, rollback di tutto se un passo non regge, conferma di qualunque membro), geocodifica via Places e link Google Maps in ogni tappa; tetti (14 giorni, 15 tappe, 120 passi, 25 ricerche); il Pianificatore ha `policy.slaveTools: true` e un prompt italiano che delega a uno slave **agy** (`effort: low`, report YAML → `search_places` → `add_trip_stage`). 23 test nuovi (`tripsPlanner.test.ts`). Su master `bun run typecheck && bun test` verdi (1531 pass, 8 skip).
