---
id: 247
title: "Core: tool enrich_places (Nominatim, batch) e geocode_place (indirizzo singolo)"
label: wayfinder:task
status: open
assignee: null
blocked_by: [244, 245]
milestone: M19
created: 2026-12-24
closed: null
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

## Acceptance / Done when

- Due tool registrati e descritti, testati con fetch finta: batch di 20 (hit, miss, mix),
  upsert verificato nel DB, singolo indirizzo, input non validi → errore leggibile.
- Il risultato include `osm_id` e `approx: true` per i pin Nominatim (non sono pin esatti).

## Risks

- `enrich_places` con liste lunghe: il rate-limit 1 req/s di Nominatim rende 20 nomi ≈ 20–25 s —
  il tool deve dichiararlo e non andare in timeout lato turno; eventualmente limite/streaming.
