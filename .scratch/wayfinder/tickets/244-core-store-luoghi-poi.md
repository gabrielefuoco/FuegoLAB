---
id: 244
title: "Core: store dei luoghi (tabella POI in app.db) con upsert e cache TTL"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

La pipeline keyless raccoglie luoghi da due fonti (Nominatim, scraping Google Maps) e i tool devono
**persistere** i dati: tabella POI in `app.db`, **URL foto soltanto** (nessun byte su disco), upsert
fatto dai tool al momento (decisione 243). Serve un servizio del Core, riusabile da qualunque
plugin: store + lookup per identificativi + cache calda con i TTL decisi, con un seam per il Redis
condiviso che arriverà dopo.

- **Tabella** (migration nuova in `server/drizzle/`, dopo `0029`): id surrogato, `place_id`
  (ChIJ…, opzionale), `osm_id` (opzionale), nome locale, nome secondario, `address_local`,
  `address_en`, `lat`, `lng`, `hours_json` (giorni/ore normalizzati), `rating`, `reviews`,
  `photos_json` (array di URL), `source` (`nominatim` | `google_maps`), `approx` (pin
  approssimativo), `created_at`, `updated_at`. Catalogo **globale** (dato pubblico, non per
  istanza).
- **Upsert**: chiave di ricerca `place_id` → poi `osm_id` → fallback (nome normalizzato + lat/lng
  entro ~50 m). Aggiorna i campi non nulli; non cancella i dati già presenti se il nuovo record è
  più povero.
- **Lookup**: per id, per `place_id`, per `osm_id`.
- **Cache**: modulo in memoria con le chiavi/TTL decisi — dettagli `place_id` 30 g · query→`fid`
  7 g · geocode 30 g · foto 7 g · negativi 1 h — dietro un'interfaccia minima sostituibile con
  Redis (decisione: quando Redis arriverà, è lui la cache; la tabella POI resta la persistenza).

## Material

- `to-questionnaire-posti-viaggi.md` — decisioni «Persistenza», «Identificativi», «Cache/TTL»
- `server/src/core/db/` (`client.ts`, `migrate.ts`, `pluginMigrations.ts`) e `server/drizzle/`
- `server/src/core/places/` — il servizio attuale (`client.ts`, `photos.ts`, `routes.ts`)
- Esempio di servizio Core con tabella propria: `server/src/core/artifacts/`, `attachments/`
- Convenzione Core/plugin: `docs/spec/00-overview.md`

## Acceptance / Done when

- Migration + schema Drizzle + servizio `places/store` (export da `@core/places`) con test:
  upsert per `place_id`, upsert per `osm_id`, fallback nome+coord, lookup, aggiornamento parziale,
  foto solo URL.
- Cache in memoria con le chiavi/TTL sopra, testata (hit/miss/scadenza), dietro interfaccia
  pronta per Redis.
- Nessuna dipendenza dalla rete nei test.

## Risks

- Unicità quando mancano sia `place_id` sia `osm_id` (fallback per prossimità): soglia da tenere
  stretta (~50 m) per non fondere due locali vicini.
- `source` e `approx` devono restare distinti: un record Nominatim non è un pin esatto.

## Resolution

**Fatto (24 dic 2026).** Tabella `places` in `app.db` (migration `0030_places.sql`, schema Drizzle in
`server/src/core/db/schema.ts`): catalogo globale, `place_id`/`osm_id` opzionali con **indici unici
parziali** (`WHERE … IS NOT NULL`), `hours_json`, `photos_json`, `source` (`nominatim` |
`google_maps`), `approx`, `created_at`/`updated_at` `timestamp_ms`. I campi JSON si leggono e
scrivono solo dallo store.

`createPlaceStore(db)` (`server/src/core/places/store.ts`, export da `@core/places`):
`upsert` / `byId` / `byPlaceId` / `byOsmId`, tipi `PlaceRecord` e `PlaceUpsertInput`.

- **Chiave dell'upsert**: `place_id` → `osm_id` → fallback (nome normalizzato, senza accenti né
  maiuscole, + coordinate entro **50 m** in haversine). Il fallback **salta** i candidati che
  portano un identificativo diverso da quello del nuovo record: due `place_id` distincti non sono
  lo stesso locale.
- **Merge**: i campi non nulli del nuovo arrivano, quelli già presenti non si cancellano se il
  nuovo è più povero (un array vuoto di foto non azzera quelle salvate). Un record `nominatim`
  **non declassa** un pin `google_maps`: tiene coordinate esatte, `source` e `approx`.
- **Foto**: solo URL `http(s)`, deduplicati; data URI, base64 e path locali scartati in scrittura
  (e in lettura). Nessun byte su disco — verificato nel test che `photos_json` resta `NULL`.
- **Timestamp** epoch ms nel record pubblico, orologio e generatore di id iniettabili.

`server/src/core/places/cache.ts`: `createTtlCache({ now?, maxEntries? })` con `get/set(key,
value, ttlMs)/delete` (tre metodi: è il seam per Redis), clock iniettabile, tetto di voci (default
500) e pruning delle scadute. TTL: `PLACE_DETAILS_TTL_MS` 30 g · `QUERY_FID_TTL_MS` 7 g ·
`GEOCODE_TTL_MS` 30 g · `PHOTO_TTL_MS` 7 g · `NEGATIVE_TTL_MS` 1 h.

Test: `places/__tests__/store.test.ts` (DB `:memory:` con la migrazione vera) e
`places/__tests__/cache.test.ts`. `bun test server/src/core/places` 115 pass; `bun run typecheck`
pulito. `bun run db:generate` non emette altro rumore: «No schema changes, nothing to migrate».
