---
id: 243
title: "Grilling: posti senza chiave Google — pipeline agy → Nominatim → scraping Google Maps"
label: wayfinder:grilling
status: closed
assignee: null
blocked_by: []
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

Il 20 dicembre la Maps Demo Key di Places API ha preso 429 (`SearchTextRequest per day`) per le
chiamate del Pianificatore. I test locali del 24 dicembre (Vienna 10 posti, Roma 20, Atene 20 in
due giri) hanno mostrato una pipeline keyless che regge: **agy** per la discovery (nome+indirizzo,
lingua originale), **Nominatim** normalizzato per ancora/validazione (20/20 con indirizzo in
lingua locale + query via+civico, niente quartiere, prima via negli incroci), **scraping Google
Maps** (`search?tbm=map` + `maps/preview/place`) per coordinate, indirizzo (EN + locale),
`place_id`, orari, rating, foto — 0,6–0,9 s/posto, 20/20 risolti.

Restavano da decidere: cosa fare della mappa (ancora Google JS?), orchestrazione e forma dei tool,
prompt di agy, rating/ToS, lingua indirizzo, numero foto, pin approssimativo, soglia di
validazione, identificativi, persistenza, TTL/cache, fallback.

## Resolution (24 dic 2026)

Questionario compilato in `to-questionnaire-posti-viaggi.md` (decisioni finali in coda al file).

- **Mappa**: Leaflet + tile OSM, zero chiavi (ticket a sé per `TripMap`; la Demo Key resta solo per
  la mappa attuale finché non si migra) → ticket «Trips web: TripMap su Leaflet».
- **Orchestrazione**: **tool separati**, l'agente compone l'ordine — slave agy per la discovery,
  `enrich_places` (Nominatim, batch), tool di scraping Google Maps, tool di geocode (indirizzo
  singolo). I tool **fanno upsert da soli** dei dati.
- **agy**: base nome + indirizzo in **lingua originale**; budget di ricerche deciso da
  utente/agente (10 o 100, nessun limite fisso); benvenuto l'extra che la ricerca restituisce di
  default.
- **Rating/recensioni**: mostrati, **nessuna attribuzione** da nessuna parte (anche foto/orari).
- **ToS**: scraping accettato, con **fallback pulito** (placeholder se Google blocca).
- **Indirizzo mostrato**: lingua locale primaria + traduzione EN/IT secondaria.
- **Foto**: 1 in card + fino a 10 nel visore; persistiti **solo gli URL** (nessun byte).
- **Pin**: se Maps non risolve, pin approssimativo con etichetta «posizione stimata» **solo per
  giorno/ancora**; per la tappa **nessun pin**.
- **Orari**: normalizzati (giorni/ore) nel dettaglio tappa.
- **Risultati**: nessun limite fisso.
- **Soglia di validazione**: **200 m** (da verificare sul prossimo test).
- **Identificativi**: `place_id` + `osm_id`.
- **Persistenza**: tabella POI in `app.db` (dati + URL foto); **i tool stessi** fanno upsert al
  momento; Redis solo cache calda quando arriverà.
- **Cache/TTL**: dettagli `place_id` 30 g · query→`fid` 7 g · geocode 30 g · foto 7 g · negativi
  1 h · rate-limit scraping 1 req/s globale fra tenant.
- **Fallback totale**: tappa senza coordinate + carosello con link nome+indirizzo + placeholder
  foto.

## Material

- `to-questionnaire-posti-viaggi.md` — questionario con le risposte e l'esito
- Test locali del 24 dic (script in `%TEMP%`, non versionati): `atene_v4.ts`, `roma_final2.ts`
- `docs/spec/09-provider.md`, ticket 213 (motore geo con Places Demo Key — da sostituire)
