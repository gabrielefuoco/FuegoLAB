---
id: 178
title: "Il Pianificatore: i 16 tool di Viaggetto come tool del plugin, e le modifiche in proposta HITL"
label: wayfinder:task
status: open
assignee: null
blocked_by: [174, 177, 213]
milestone: M7
created: 2026-12-16
closed: null
---

## Question

In v1 la Viaggi ha **un solo agente, il Pianificatore** (grilling, 2026-12-16). I suoi tool sono
quelli già scritti in Viaggetto: si portano, non si reinventano; le letture girano, le modifiche
diventano proposte HITL.

- **Lettura** (eseguono): `search_places`, `calculate_route`, `get_weather_forecast`
  (open-meteo), `fetch_place_details` (Wikipedia it), `find_nearby_places`.
- **Modifica** (proposte, un handler `trips.*`): `add_trip_stage`, `update_trip_stage`,
  `delete_trip_stage`, `move_trip_stage`, `create_day`, `update_trip_day`, `delete_trip_day`,
  `initialize_day_geography`, `fix_geocoding_for_day`, `generate_full_itinerary`.
  Le proposte arrivano come `propose_*` sul modello di `books` (`propose_book_actions`), con un
  handler unico per l'itinerario (o più handler `trips.<azione>`): il commit deve restare
  transazionale. `needsApproval` di Viaggetto → HITL (confermabile da qualunque membro, vedi 174).
- **Calcolo deterministico in codice**, non nel prompt: `optimize_day_route` usa
  `optimizeRouteTSP` di `utils/spatialUtils.ts`; il geocoding e le rotte usano Mapbox
  (`services/mapboxService.ts`).
- Chiavi esterne: `MAPBOX_TOKEN` (server-side ora), niente chiave per open-meteo/Wikipedia.
- System prompt del Pianificatore (in italiano, stile di Viaggetto: propone, non impone).

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/aiService.ts` — i 16 tool, il loop, il gate
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/utils/spatialUtils.ts` — `optimizeRouteTSP`
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/mapboxService.ts` — `searchPlaces`, `getRoute`
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/weatherService.ts`, `wikipediaService.ts`
- `plugins/books/server/tools.ts`, `hitlHandlers.ts` — il modello `propose_*` + handler
- `plugins/fitness/server/prompts.ts` — forma del system prompt
- `plugins/trips/server/` (da 177)

## Acceptance / Done when

- L'agente legge l'itinerario dell'istanza e propone una modifica; la card HITL mostra il piano;
  alla conferma l'itinerario è aggiornato per tutti i membri.
- `optimize_day_route`, `fix_geocoding_for_day` e `generate_full_itinerary` esistono come tool e
  sono coperti da test con servizi finti (nessuna rete).
- `bun run typecheck && bun test` verdi.

## Risks

- Le proposte di `generate_full_itinerary` possono essere grandi: la card HITL e il payload vanno
  tenuti leggibili e con un tetto (la vecchia `maxToolCalls: 5`).
- Il token Mapbox lato server non deve finire nel bundle web.
