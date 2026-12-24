---
id: 248
title: "Core: tool google_maps_place — scraping + validazione 200 m + merge con Nominatim + upsert"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [244, 245, 246]
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

Il tool che trasforma il binomio agy+Nominatim in scheda completa, senza chiave: prende «ciò che
serve» — `name`, `address` (lingua originale e/o latin), `city`, `zone`, `coords`, `fid`,
`place_id` — fa lo scraping (246) e **valida** il risultato contro Nominatim (245) prima di
accettarlo e salvarlo.

- **Validazione** (decisione 243): accetta il pin Google se il nome combacia (token in entrambi gli
  script) **e** almeno uno tra: via/civico combacianti, distanza dal punto Nominatim **≤ 200 m**
  (soglia decisa, da verificare — ticket 252). Se il nome non combacia ma indirizzo+civico sì e la
  distanza ≤ 200 m, accetta. Altrimenti ritorna `notFound`/`uncertain` con il motivo (mai un pin
  sbagliato).
- **Merge**: arricchisce il POI nello store (244) con `place_id`, `osm_id`, indirizzo locale + EN,
  coordinate, orari normalizzati, rating/reviews, URL foto; `source: google_maps`, `approx: false`.
- **Cache/TTL**: dettagli `place_id` 30 g, query→fid 7 g, negativi 1 h; pacing 1 req/s globale.
- **Fallback**: se lo scraping fallisce, restituisce il dato Nominatim (già nello store) con
  `approx: true` e un flag; se manca anche quello, `notFound`.

## Material

- `to-questionnaire-posti-viaggi.md` — «Soglia 200 m», «Pin», «Rating», «Foto»
- Ticket 244 (store), 245 (Nominatim), 246 (scraper)
- Test del 24 dic: `atene_v4.ts` (validazione + match nome), `roma_final2.ts`
- Tool attuali: `plugins/trips/server/tools.ts`

## Resolution (24 dic 2026)

Implementato in `server/src/core/places/tools.ts` (`createGoogleMapsPlaceTool`) +
`server/src/core/places/validate.ts` (`validateGoogleMapsMatch`, `distanceMeters`,
`GOOGLE_MAPS_VALIDATION_MAX_METERS = 200`), esportati da `@core/places` e registrato come tool del
Core in `adapter.ts` (`planCoreToolNames` + `coreTools`).

- **Input flessibile**: `name`, `address`, `city`, `zone`, `countryCode`, `coords { lat, lng }`,
  `fid`, `placeId`, `language`. Serve almeno uno fra `name`/`address`/`city`, `coords`, `fid`,
  `placeId`; altrimenti `{ ok: false, reason: "input insufficiente…" }` senza toccare la rete.
- **Flusso**: geocode Nominatim del punto (da `address` o `name`+`city`, client condiviso → cache
  30 g e 1 req/s globale) → scraping (`maps.lookup`, client condiviso → cache query→`fid` 7 g,
  dettagli 30 g, negativi 1 h, pacing ~1 req/s) → validazione → merge/upsert. Senza
  indirizzo/coords (solo `fid`/`placeId`) il punto di riferimento si geocodifica
  dall'indirizzo che Google stesso dichiara.
- **Validazione** (`validateGoogleMapsMatch`, pura): accetta se **nome combacia** (token in
  entrambi gli script via `placeNamesMatch`, ora esportato da `googlemaps.ts`) **e** almeno uno
  fra via/civico combacianti (`road`+`house_number` di Nominatim presenti nell'indirizzo Google
  locale o EN) e distanza ≤ 200 m; oppure, con nome diverso, via+civico combacianti **e**
  distanza ≤ 200 m. Altrimenti `{ ok: false, reason, validation: { nameMatched,
  addressMatched, distanceMeters }, fallback? }` — mai un pin Google sbagliato nello store.
- **Upsert** su accettazione: `source: google_maps`, `approx: false`, `placeId`, `osmId`
  (dal matching Nominatim o già in store), `name` (+ `nameSecondary` = nome chiesto se diverso),
  `addressLocal`/`addressEn`, coordinate Google, `hours`, `rating`, `reviews`, `photos` (solo URL,
  cap 10). L'upsert **unisce** al record Nominatim già presente (stesso `osm_id`/prossimità).
- **Degrado**: Maps `null`/bloccato/payload degradato (o client che lancia) → `ok: false` con
  `fallback` Nominatim `approx: true` (e upsert `nominatim`/`approx` se c'era un geocode); se manca
  anche Nominatim, nessun fallback inventato.
- Test offline in `server/src/core/places/__tests__/tools.test.ts`: match perfetto (~9 m), match
  ~145 m, rifiuto 248 m con nome sbagliato, incrocio (senza civico → nome+distanza), nome Google
  diverso ma via+civico giusti, degrado Maps null, degrado totale, upsert verificato
  (`place_id`/`osm_id`/orari/rating/foto), solo `placeId`, solo `coords`, giro completo con
  `fetch` finto su client veri.

## Acceptance / Done when

- Tool registrato con schema d'ingresso flessibile (almeno uno tra nome+indirizzo, coords, fid,
  place_id), testato con fetch finta su fixture: match perfetto (≤ 10 m), match al limite (~145 m),
  match rifiutato (248 m con nome sbagliato), incrocio, nome Google diverso ma indirizzo giusto.
- Upsert verificato: campi POI completi, `place_id` presente, `approx` corretto.
- Degrado pulito: Maps giù/payload degradato → ritorna il pin Nominatim con `approx: true`.

## Risks

- La soglia 200 m può scartare match legittimi se Nominatim sbaglia di più (a Roma si è visto un
  caso a 163 m, in Grecia 145 m) → verificare con 252; in caso, la regola nome+indirizzo resta la
  via principale e la distanza il controllo.
- Doppia chiamata di rete (Nominatim + Google) per ogni posto: ordine e cache vanno usati per non
  ripetere.
