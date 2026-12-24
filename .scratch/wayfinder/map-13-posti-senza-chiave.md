# Mappa 13 — Posti senza chiave Google: agy → Nominatim → scraping Google Maps

`wayfinder:map` · aperta 2026-12-24 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `243`–`252`

Nasce dal guasto della Demo Key (429 `SearchTextRequest` il 20 dicembre, ticket 213/178) e dai
test locali del 24 dicembre (Vienna/Roma/Atene) su una pipeline keyless per trovare luoghi,
geocodificare e arricchire schede (coordinate, indirizzo, `place_id`, orari, rating, foto).

## Destination

**Nessuna chiave Google nel server** per ricerca luoghi, geocoding e foto: i luoghi si trovano con
la ricerca web delegata ad **agy**, si ancorano/validano con **Nominatim** (query normalizzata,
lingua originale) e si completano con lo **scraping di Google Maps** (`search?tbm=map` +
`maps/preview/place`). I dati dei luoghi (con `place_id` + `osm_id`, indirizzi locale+secondario,
orari, rating, URL foto) vivono in una tabella POI del Core, con upsert fatto dai tool; Redis
sarà la cache calda più avanti (fuori mappa). La mappa `TripMap` passa a **Leaflet + OSM**: zero
chiavi in tutto il progetto.

- **Orchestrazione**: tool separati che l'agente compone — agy (discovery) → `enrich_places`
  (Nominatim, batch) → `google_maps_place` (scraping + validazione 200 m) → `geocode_place`
  (indirizzo singolo). I tool fanno upsert da soli.
- **Dati mostrati**: indirizzo in lingua locale primario + traduzione secondaria; orari
  normalizzati nel dettaglio tappa; rating/recensioni in UI **senza attribuzione**; 1 foto in card
  + fino a 10 nel visore; nessun limite fisso di risultati.
- **Pin**: Google Maps → coordinate esatte; solo Nominatim → pin approssimativo etichettato
  «posizione stimata» **solo** per giorno/ancora, **mai** per la tappa (resta senza coordinate).
- **Fallback pulito**: Maps giù/payload degradato → placeholder e dato Nominatim; niente errori
  bloccanti, niente pin inventati.

## Notes

- **Core ↔ plugin**: del **Core** sono lo store POI (`places/store`), il client Nominatim
  (`places/nominatim`), lo scraper Google Maps (`places/googlemaps`), la cache/TTL e i **tool**
  (`enrich_places`, `geocode_place`, `google_maps_place`); il plugin Viaggi dichiara solo il suo:
  prompt del Pianificatore con il nuovo flusso (agy in lingua originale, budget di ricerche deciso
  da utente/agente), geocodifica interna delle proposte su Nominatim, UI dei campi luogo, e la
  mappa Leaflet. Nessun plugin parla direttamente con Nominatim/Maps.
- **Decisioni**: questionario compilato in `to-questionnaire-posti-viaggi.md` (esito in coda al
  file) e ticket [243](tickets/243-grilling-posti-senza-chiave.md) chiuso.
- **Ancore nel codice**: `server/src/core/places/{client.ts,photos.ts,routes.ts}` (client Places
  da smontare, PB e scraping foto da riusare), `server/src/core/core.ts` l. 623–639 (fallback
  `resolvePlaceId` da togliere), `plugins/trips/server/{tools.ts,routes.ts,tripsService.ts,prompt.ts,places.ts}`,
  `plugins/trips/web/components/{TripMap.tsx,StageCard.tsx}`, `plugins/trips/web/{googleMaps.ts,mapUtils.ts}`,
  `server/drizzle/` (migration, ultima `0029`), `server/src/core/env.ts`, `.env.example`,
  `Dockerfile`, `docker-compose.yml`.
- **Numeri dai test del 24 dic** (per chi implementa): agy low effort 48–240 s per 20 posti;
  Nominatim normalizzato 20/20 (distanze 1–18 m, outlier 30–248 m); scraping Maps 20/20 in
  0,6–0,9 s/posto con `place_id` `ChIJ…` identico a Places API, orari 17–20/20, foto 20/20;
  run completo senza agy 55–71 s. Dettagli nelle Resolution di 243 e negli script dei test.
- **ToS**: scraping accettato con fallback pulito; nessuna attribuzione richiesta; `place_id`
  conservabile; foto = solo URL (nessun byte salvato).

## Decisions so far

- [Grilling: posti senza chiave Google](tickets/243-grilling-posti-senza-chiave.md) — **chiuso il 2026-12-24**: Leaflet/OSM per la mappa; tool separati composti dall'agente; agy con nome+indirizzo in lingua originale e budget ricerche libero; rating mostrati senza attribuzione; ToS scraping accettato con fallback; indirizzo locale + secondario; foto 1+10 solo URL; pin approssimativo solo giorno/ancora; orari nel dettaglio; nessun limite risultati; soglia 200 m; `place_id`+`osm_id`; store POI in app.db con upsert dai tool; TTL dettagli 30 g / query→fid 7 g / geocode 30 g / foto 7 g / negativi 1 h / rate-limit 1 req/s globale.
- [Core: store dei luoghi (tabella POI in app.db) con upsert e cache TTL](tickets/244-core-store-luoghi-poi.md) — **chiuso il 2026-12-24**: tabella `places` (migration `0030`), upsert `place_id` → `osm_id` → fallback nome normalizzato + 50 m che unisce i campi non nulli (un Nominatim non declassa un pin Google, foto solo URL), lookup per id/`place_id`/`osm_id`, cache TTL in memoria (dettagli/geocode 30 g, query→fid/foto 7 g, negativi 1 h) dietro `get`/`set`/`delete`.
- [Core: geocoding Nominatim keyless con query normalizzata e rate-limit 1 req/s](tickets/245-core-nominatim-normalizzato.md) — **chiuso il 2026-12-24**: `places/nominatim` senza chiave; query normalizzata (via+civico, via il quartiere, prima via negli incroci, `, <città>` in lingua originale), `countrycodes` + `accept-language` + `User-Agent` identificativo, coda serializzata 1 req/s globale su `defaultNominatimClient`/`geocodeAddress`, timeout 8 s con 2 tentativi su 5xx/timeout, sempre `null` in errore, cache 30 g / negativi 1 h.
- [Core: scraper Google Maps keyless](tickets/246-core-scraper-google-maps.md) — **chiuso il 2026-12-24**: `places/googlemaps` senza chiave (`tbm=map` + `preview/place`), `parseSearchPairs` con fallback sui `fid` grezzi, `parseMapsPreview` multi-formato (coordinate/nome legati al `fid`, indirizzi 3/4/5 parti locale+EN, `place_id`, rating/reviews, orari best-effort, foto URL unici via `photos.ts`, sito, telefono), matching cross-script con stopword, timeout 12 s / 2 tentativi su 5xx/timeout/payload degradati, mai throw, pacing globale ~1 req/s su `defaultGoogleMapsClient`/`lookupGoogleMapsPlace`, cache TTL (query→`fid` 7 g, dettagli 30 g, negativi 1 h).
- [Core: tool enrich_places e geocode_place](tickets/247-core-tool-enrich-geocode.md) — **chiuso il 2026-12-24**: `places/tools.ts` esportato da `@core/places` e registrato in `adapter.ts` (`planCoreToolNames` + `coreTools`, etichette in `CORE_TOOL_LABELS`); `enrich_places` = batch Nominatim (1 req/s dichiarato: 20 luoghi ≈ 20 s) con upsert `nominatim`/`approx: true` e `osm_id`, risultato per elemento senza fail totale; `geocode_place` = singolo indirizzo → coordinate `approx: true` senza upsert (un indirizzo non è un POI); descrizioni in italiano sul quando usarli.
- [Core: tool google_maps_place](tickets/248-core-tool-google-maps-place.md) — **chiuso il 2026-12-24**: `places/tools.ts` + `places/validate.ts` (`GOOGLE_MAPS_VALIDATION_MAX_METERS = 200`, `validateGoogleMapsMatch` pura, `placeNamesMatch` cross-script ora esportato da `googlemaps.ts`); input flessibile (`name`/`address`/`city`, `coords`, `fid`, `placeId`), validazione nome+via/civico oppure distanza ≤ 200 m (nome diverso ammesso solo con via+civico e ≤ 200 m), rifiuto con motivo e `fallback` Nominatim `approx: true`, upsert `google_maps`/`approx: false` con `place_id`, `osm_id`, indirizzi locale+EN, orari, rating/reviews, foto (cap 10); cache/TTL e pacing delegati ai client condivisi; test con DB `:memory:` in `places/__tests__/tools.test.ts` (25 test) + elenchi tool del Core aggiornati.
- [Trips: adozione pipeline keyless e rimozione client Places](tickets/249-trips-pipeline-senza-chiave.md) — **chiuso il 2026-12-24**: via `search_places`/`find_nearby_places` (l'agente usa `enrich_places`/`geocode_place`/`google_maps_place` del Core); le tappe non si geocodificano più (senza coordinate/`placeId` restano senza pin + hint), l'ancora del giorno va su Nominatim con `anchor_approx` (migration plugin `0002`); `fix_geocoding_for_day` ricalcola solo l'ancora ed elenca le tappe senza pin; `GET /trips/places/search` aggiornata a Nominatim; prompt riscritto sul flusso keyless (agy lingua originale → enrich_places → google_maps_place → PlacesCarousel/tappe, rating/foto/orari senza attribuzione); rimossi `places/{client,env}.ts`, `trips/places.ts`, `placesForPhotos`/`resolvePlaceId`, `places` da `env.ts` e le variabili Google da `.env.example`; test `keyless.test.ts` asserisce zero `places.googleapis.com`/chiavi nel codice server.
- [Trips web: campi luogo in UI](tickets/251-trips-ui-campi-luogo.md) — **chiuso il 2026-12-24**: server (`8eb7d98`) espone `TripStage.place` dallo store POI e serve le foto per `placeId` prima dello scraping; web mostra indirizzo locale principale + EN secondario (StageCard e popup TripMap), orari normalizzati solo nel dettaglio espanso, rating/recensioni in formato italiano **senza attribuzione**, `placeId` nelle URL foto e badge «posizione stimata» per giorni con `anchorApprox && anchorLat != null`.
- [Verifica soglia 200 m su una città nuova](tickets/252-verifica-soglia-200m.md) — **chiuso il 2026-12-24**: test sul campo su **Lisbona** (25 posti colazione/viennoiserie, lingua originale PT, Nominatim 25/25 + scraping Google Maps 25/25 in 51 s). **Tenere 200 m**: distribuzione bimodale senza casi 150–300 m (23/25 tra 2 e 90 m, p50 7 m, p90 35 m; 2 outlier a 12,8 km e 22,3 km per strade omonime nel distretto di Lisboa a Loures e Sintra). Non spostare su solo nome+indirizzo (gli outlier hanno nome+via identici; #7 è un POI piazza sbagliato a 16 m rifiutato da `validate.ts`). Bug collaterale emerso: `POSTAL_CODE_RE` in `googlemaps.ts` (`\d{3}\s?\d{2}`) lascia vuoto `addressLocal` su 25/25 indirizzi PT (`XXXX-XXX`), facendo rifiutare #10 (`doBeco`, 6 m) e #16 (`Copenhagen Coffee Lab`, 5 m) in produzione (20/25 vs 22/25 con regex PT).
- [Trips web: TripMap su Leaflet + tile OSM](tickets/250-trips-mappa-leaflet.md) — **chiuso il 2026-12-24**: `TripMap` su **Leaflet + tile OSM** (attribuzione OSM), marker numerati/colorati per giorno (`divIcon`), polilinea di giornata, fit-bounds, popup con link Maps, stato vuoto e tappe senza coordinate; **filtro Giorno / Tutto il viaggio** (`SegmentedControl`, scope `day`/`trip` su `mapUtils`); **marker dell'ancora** quando `anchorApprox` con etichetta «posizione stimata» su `Chip` (nuovo tono `warning`); rimossi `googleMaps.ts` e `VITE_GOOGLE_MAPS_*` da `.env.example`/`Dockerfile`/`docker-compose.yml`/i18n; `leaflet` + `@types/leaflet` nel workspace web; test aggiornati (fake Leaflet), typecheck e build puliti, zero `googleapis.com/maps` residui.

- **Review due assi (24 dic, commit `4ff84a1` + `4819e81`)**: sistemati i rilievi — CAP europei e fallback strutturato in `googlemaps.ts`, `placeNamesMatch` senza spazi, `addressMatches` con square/pedestrian e civici spaziati, tetto di sanità 1000 m (regola 200 m documentata), città ricavata dall'indirizzo in Nominatim, `upsert` protetto e `coords` del chiamante rispettate in `google_maps_place`, orari IT 24h nel DTO tappe, dedup http/haversine/geocode/`proposePlan`; UI: filtro giorno/viaggio, marker ancora approx, `Chip` warning, `text-data`.

## I ticket aperti

Nessuno.

## Not yet specified

- **Redis condiviso multi-tenant** (cache + contatori): lo imposta la persona più avanti; qui si
  lascia il seam con le chiavi/TTL decisi.
- **Dedupe fra POI** senza `place_id`/`osm_id` (fallback per prossimità): solo la soglia ~50 m nel
  ticket 244, da verificare se bastano i casi reali.
- **Cosa fare dei `place_id` già salvati** nelle tappe esistenti (restano validi; nessuna
  migrazione prevista).

## Out of scope

- **Redis** (implementazione e multi-tenancy): fuori da questa mappa, come deciso.
- **Routing/turn-by-turn e ottimizzatore**: restano fuori (link a Google Maps).
- **Fonti alternative di orari/rating** (OSM/Overpass, altri provider): non necessarie ora.
- **Attribuzione «Dati Google»**: scartata per decisione (nessuna attribuzione); resta solo
  l'attribuzione OSM obbligatoria per le tile.
