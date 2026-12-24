---
id: 247
title: "Core: tool enrich_places (Nominatim, batch) e geocode_place (indirizzo singolo)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [244, 245]
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

Esporre al server i tool keyless che l'agente compone (decisione 243: **tool separati**, l'agente
decide l'ordine):

- `enrich_places`: dato un elenco di luoghi trovati da agy (`{ name, address, city, zone? }`, tutti
  in lingua originale), per ognuno fa la geocodifica Nominatim normalizzata (245), fa **upsert del
  POI** nello store (244) e restituisce `{ lat, lng, addressNormalized, displayName, osmId, approx }`
  oppure `{ notFound: true, reason }`. Batch con risultato per elemento, nessun fail totale.
- `geocode_place`: singolo indirizzo → coordinate (per l'ancora del giorno, la geocodifica di una
  tappa o un indirizzo libero).

Entrambi: nessuna chiave, errori silenziosi verso il chiamante, descrizione del tool chiara per il
modello (quando usarli rispetto allo scraping e rispetto ad agy).

## Material

- `to-questionnaire-posti-viaggi.md` — «Orchestrazione», «Pin», «Persistenza»
- `server/src/core/places/nominatim` e `places/store` (ticket 245, 244)
- Modello di tool del Core: `plugins/*/server/tools.ts`, registro in
  `server/src/core/registry/` (vedi tool del Core tipo `propose_form`/`notify_user`)
- Tool attuali da sostituire: `plugins/trips/server/tools.ts` (`search_places`, `find_nearby_places`)

## Resolution (24 dic 2026)

Implementato in `server/src/core/places/tools.ts` (esportato da `@core/places` via `index.ts`) e
registrato come **tool del Core** in `server/src/core/providers/pi/adapter.ts` (`planCoreToolNames`
+ `coreTools`), etichette in `CORE_TOOL_LABELS` (`attachments/readTool.ts`).

- **`enrich_places`** (`createEnrichPlacesTool({ database?, store?, nominatim?, maps? })`): input
  `{ places: [{ name?, address, city?, zone?, countryCode? }], language? }` in lingua originale.
  Per ogni elemento: Nominatim (`geocodeAddress`/client condiviso, 1 req/s globale, cache 30 g) e
  **upsert** nello store (`source: nominatim`, `approx: true`, `osm_id` quando Nominatim lo dà,
  `addressLocal` = `road` + `house_number`, città dai `addressParts`). Output per elemento
  `{ ok: true, name, lat, lng, addressNormalized, displayName?, osmId?, approx: true }` oppure
  `{ ok: false, name?, address, reason }`: nessun fail totale (un elemento che lancia diventa
  `ok: false`). La descrizione dichiara il batch serializzato (20 luoghi ≈ 20 s) e che il pin è
  approssimativo.
- **`geocode_place`** (`createGeocodePlaceTool`): singolo `{ address, city?, countryCode?,
  language? }` → `{ ok: true, lat, lng, addressNormalized, displayName?, osmId?, approx: true }`
  oppure `{ ok: false, reason }`. **Nessun upsert**: un indirizzo (ancora del giorno, tappa) non è
  un POI e non deve sporcare il catalogo `places`.
- `zone` è accettato ma non entra nella query (Nominatim vuole via + civico + città: il quartiere
  lo scarta già `normalizeNominatimQuery`).
- Test offline in `server/src/core/places/__tests__/tools.test.ts` (DB `:memory:` con migration
  vera, client finti + due giri completi con `fetch` finto su client veri): batch misto (hit,
  miss, senza indirizzo), `osm_id` assente, upsert verificato, input non valido, client che lancia.
- Aggiornati i test che fissano l'elenco dei tool del Core: `pi/__tests__/capabilities`,
  `sessionHost`, `toolPolicy`, `webAccess`, `invariants`, `mediaE2E`, `studioE2E`.

## Acceptance / Done when

- Due tool registrati e descritti, testati con fetch finta: batch di 20 (hit, miss, mix),
  upsert verificato nel DB, singolo indirizzo, input non validi → errore leggibile.
- Il risultato include `osm_id` e `approx: true` per i pin Nominatim (non sono pin esatti).

## Risks

- `enrich_places` con liste lunghe: il rate-limit 1 req/s di Nominatim rende 20 nomi ≈ 20–25 s —
  il tool deve dichiararlo e non andare in timeout lato turno; eventualmente limite/streaming.
