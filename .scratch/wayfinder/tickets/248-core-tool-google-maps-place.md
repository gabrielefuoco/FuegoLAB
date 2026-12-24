---
id: 248
title: "Core: tool google_maps_place — scraping + validazione 200 m + merge con Nominatim + upsert"
label: wayfinder:task
status: open
assignee: null
blocked_by: [244, 245, 246]
milestone: M19
created: 2026-12-24
closed: null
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
