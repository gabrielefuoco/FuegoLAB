---
id: 245
title: "Core: geocoding Nominatim keyless con query normalizzata e rate-limit 1 req/s"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

Serve il rimpiazzo keyless della geocodifica (oggi `@core/places` con Places Demo Key): un client
**Nominatim** del Core, senza chiave, che regga i casi visti nei test.

Dai test del 24 dic (Roma, Atene in latino e in greco) le regole che fanno la differenza:

- **Query normalizzata**: dalla stringa di agy prendere **la prima parte** (via + civico), **via il
  quartiere** (Kolonaki, Syntagma, Trastevere…), se c'è un incrocio (`A & B`, `A/B`, `A e B`)
  tenere **la prima via**, poi aggiungere `, <città>` (in lingua locale: `Αθήνα`, `Roma`…).
  Senza normalizzazione: Grecia 11/20; con normalizzazione: 20/20. A Roma l'indirizzo pieno
  funzionava già.
- **Lingua**: Nominatim non traslittera — l'indirizzo deve essere in lingua originale (decisione
  243); `countrycodes=<cc>` quando disponibile, `accept-language` coerente.
- **Header**: `User-Agent` identificativo (app + contatto), come da usage policy.
- **Rate-limit**: **1 req/s globale** (coda serializzata, condivisa fra tenant); timeout ~8 s,
  2 tentativi con backoff su 5xx/timeout, mai rumore in errore (ritorna `null`).
- **Ritorno**: `{ lat, lon, displayName, osmId, addressParts }` oppure `null`.

## Material

- `to-questionnaire-posti-viaggi.md` — «Soglia 200 m», «Cache/TTL»
- `server/src/core/places/client.ts` — forma dell'oggetto `Place` e gestione errori/redazione da
  riusare come modello (senza chiave)
- Test del 24 dic: `nom_simpl.ts` (normalizzazione Atene), `roma_final2.ts` (Roma)
- API Nominatim: `https://nominatim.openstreetmap.org/search?q=…&format=jsonv2&limit=1&addressdetails=1&countrycodes=…`

## Acceptance / Done when

- Modulo `places/nominatim` con builder di query normalizzata + fetch + parsing, testato con
  fixture (via+civico, quartiere rimosso, incrocio, greco, latino, 0 risultati).
- Throttle 1 req/s testato (clock iniettabile, nessun `sleep` reale nei test).
- Nessuna chiave, nessun riferimento a Places; cache geocode 30 g / negativi 1 h via store 244.

## Risks

- Località senza `countrycodes` affidabile: senza filtro paese Nominatim può pescare omonimi
  (Athens, Georgia USA).
- Nomi di via traslitterati (se agy non dà la lingua originale) restano un buco: fallback =
  restituire `null` (oggi già tollerato: tappa senza coordinate).

## Resolution

**Fatto (24 dic 2026).** `server/src/core/places/nominatim.ts` (export da `@core/places`), zero
chiavi: nessun riferimento a Places né a `places.googleapis.com` (verificato nei test).

- `normalizeNominatimQuery({ address, city? })`, pura: prima parte prima della virgola (via +
  civico), quartiere e città buttati via, negli incroci (`A & B`, `A / B`, `A e B`) resta la
  **prima** via, poi `, <città>` in lingua originale (`Σκουφά 4, Κολωνάκι` + `Αθήνα` →
  `Σκουφά 4, Αθήνα`). Una via che contiene `E` (`Corso Vittorio Emanuele II`) non è un incrocio.
- `createNominatimClient({ fetchImpl?, now?, sleep?, minIntervalMs?, timeoutMs?, cache?,
  userAgent? })` → `geocode({ address, city?, countryCode?, language? })`: chiama
  `nominatim.openstreetmap.org/search` con `q` normalizzata, `format=jsonv2`, `limit=1`,
  `addressdetails=1`, `countrycodes=<cc>` quando c'è; header `User-Agent` identificativo
  (`FuegoLAB/0.1 (…)`) e `accept-language` coerente (default `it,en`). Ritorna `{ lat, lon,
  displayName, osmId, addressParts }` (osmId in forma store: `N`/`W`/`R` + numero) oppure `null`.
- **Rate-limit 1 req/s globale**: coda serializzata (una richiesta per volta, ≥ 1000 ms fra due
  partenze) con clock e `sleep` iniettabili — nei test nessuno sleep reale. Timeout 8 s, 2
  tentativi con backoff su 5xx/timeout (4xx no), 0 risultati / errore / rete giù → `null`, mai un
  throw.
- **Cache**: positivi 30 g, negativi 1 h (chiave = query normalizzata + countryCode +
  accept-language) via `cache.ts`; cache iniettabile, così due client possono condividerla.
- **Istanza condivisa del server**: `defaultNominatimClient` e `geocodeAddress` — chi geocodifica
  (tool `enrich_places`/`geocode_place`, Trips) passa da qui, quindi il rate-limit è davvero
  globale fra tenant e moduli.

Test: `places/__tests__/nominatim.test.ts` (fetch finto, fixture Atene reale, clock iniettato):
via+civico, quartiere rimosso, incroci, greco e latino, 0 risultati, 4xx/5xx/timeout, cache
positiva/negativa, throttle anche in parallelo. `bun test server/src/core/places` 115 pass;
`bun run typecheck` pulito.
