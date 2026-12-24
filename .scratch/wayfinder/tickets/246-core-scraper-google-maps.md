---
id: 246
title: "Core: scraper Google Maps keyless — search tbm=map + preview/place con parser multi-formato"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

Portare in un servizio del Core lo **scraping Google Maps** validato nei test (Vienna/Roma/Atene):
niente chiave, due chiamate per posto, ~0,6–0,9 s. Deve reggere le varianti di payload viste:

- **Ricerca**: `GET /search?tbm=map&q=<nome + indirizzo>&hl=en&gl=us` con UA desktop, cookie
  consent, `accept-language`. Dal payload estrarre le coppie `(fid, nome)` `0x…:0x…`, scegliere il
  risultato col nome che combacia (token in **entrambi gli script**, greco/latino, con stopword);
  se il payload è compatto e non ha coppie, usare i `fid` grezzi e lasciar decidere la
  validazione.
- **Dettaglio**: `GET /maps/preview/place?authuser=0&hl=en&gl=us&pb=<PB del fid>` (PB già
  verificato, vedi sotto) e parsing di:
  - **coordinate legate al fid**: `[null,null,lat,lng],"0x…:0x…"` (mai il primo numero del payload);
  - **indirizzo strutturato** in più forme: 3 elementi `["Praxitelous 27","Athina 105 60","Greece"]`,
    4 elementi `["10","Panepistimiou st, 10671","Athina","Greece"]`,
    `["Nikis","Syntagma 23","Athina 105 57","Greece"]` → regola generale: array di stringhe con
    CAP+città + paese; tenere **sia** l'indirizzo EN/greco sia la stringa in lingua locale (spesso
    presente anche nel payload `hl=en`, ma più pulita chiedendo `hl=<lingua locale>`);
  - **`place_id`** `ChIJ…`, `name` legato al fid, **orari** (giorni/ore → normalizzati in JSON),
    **rating** + numero recensioni, **foto** (URL `lh*.googleusercontent.com` unici), sito,
    telefono.
- **Fragilità**: payload degradati (es. 4 KB, nessun fid) → ritentare con query di fallback;
  timeout 12 s; niente eccezioni verso l'alto (ritorna `null`/parziale con flag).
- **Ritmo**: pacing ~1 req/s globale fra tenant (stesso limite di 245, coda condivisa o coordinata).

## Material

- `to-questionnaire-posti-viaggi.md` — decisioni «Foto», «Orari», «Rating», «Cache/TTL»
- Script dei test: `atene_v3.ts` / `atene_v4.ts` (parser indirizzi multi-formato, coords bound,
  `place_id`, rating, foto), `roma_final2.ts`
- `server/src/core/places/photos.ts` — UA, cookie consent, PB `placeDetailsPb` e parsing protobuf
  già esistenti da riusare
- `server/src/core/places/client.ts` — `PlacesError`/redazione (la chiave non c'è più: solo la
  struttura di errore)

## Resolution

Implementato in `server/src/core/places/googlemaps.ts` (esportato da `@core/places` via `index.ts`):

- `parseSearchPairs(text)` estrae coppie uniche `{ fid, name }` (con unicode unescape) ignorando array compatti di soli `fid`; in assenza di coppie il client cade sui `fid` grezzi (max 3 candidati).
- `parseMapsPreview(text, fid)` parser puro su coordinate legate esplicitamente al `fid` (`[null,null,lat,lng],"<fid>"`, mai il primo numero del payload), nome legato al `fid`, `place_id` (`ChIJ…`), indirizzi strutturati in 3/4/5 parti con regola CAP `\d{3}\s?\d{2}` (mantenendo sia script locale sia EN, più fallback stringa singola greca), `rating`/`reviews` (`doc[6][4]` o fallback regex senza confondere coordinate), orari normalizzati best-effort (`doc[6][34][1]` / `doc[6][203][0]` / fallback, `undefined` se assenti), URL foto unici (riusando `extractPhotoUrls` di `photos.ts`, cap a 10 senza avatar), sito e telefono. Payload degradati senza `fid` ritornano `null`.
- `createGoogleMapsClient({ fetchImpl?, now?, sleep?, cache?, minIntervalMs?, timeoutMs?, mapsBaseUrl? })` + `defaultGoogleMapsClient` e `lookupGoogleMapsPlace`: due passi (`/search?tbm=map&q=…&hl=en&gl=us` → `/maps/preview/place?authuser=0&hl=en&gl=us&pb=…` con `placeDetailsPb` di `photos.ts`), header desktop/cookie `SOCS=…`, scelta per match di nome cross-script con stopword, timeout 12 s, 2 tentativi con backoff su 5xx/timeout/payload degradato, mai throw, pacing serializzato ~1 req/s, cache TTL via `cache.ts` (query→`fid` 7 g, dettagli `place_id`/`fid` 30 g, negativi 1 h).
- Test offline in `server/src/core/places/__tests__/googlemaps.test.ts` con fake fetch e clock/sleep iniettati (`18/18` ok; suite `server/src/core/places` `133/133` ok).

Note aperte:
- I payload `hl=en` non garantiscono sempre l'array/stringa in lingua locale: una futura chiamata opzionale `hl=<lingua locale>` (ticket 248) può rifinire `addressLocal` quando manca.
- Il formato orari in `preview/place` può variare in base a lingua/struttura Google; ora è best-effort (`undefined` se assente).
- La validazione distanza 200 m e il merge/upsert nello store POI restano nel ticket 248 (`google_maps_place`).

## Acceptance / Done when

- Servizio `places/googlemaps` con ricerca + preview + parser, testato su **fixture reali** dei
  payload (3 forme di indirizzo, greco, payload compatto, payload degradato).
- Restituisce `place_id`, `osm_id` se noto dal chiamante, nome, indirizzi (locale + EN),
  coordinate, orari normalizzati, rating/reviews, URL foto.
- Cache: query→fid 7 g, dettagli `place_id` 30 g, negativi 1 h (via store 244).
- Test con fake fetch, clock iniettato, nessuna rete.

## Risks

- Scraping fragile per natura (ToS accettato in 243 con fallback pulito): payload che cambiano,
  blocchi anti-bot, risposte degradate → il servizio deve dire «non risolto», mai inventare.
- Differenza nomi Google ≠ nome agy/OSM (es. «Llama» per Holy Llama, «Fairytale Athens - Luxury
  Suites»): il matching per token deve attraversare gli script e lasciare la parola finale alla
  validazione (ticket 248).
