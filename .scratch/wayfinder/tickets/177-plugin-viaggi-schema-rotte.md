---
id: 177
title: "Plugin Viaggi: schema, capabilities, servizio e rotte (i dati di Viaggetto dentro FuegoLAB)"
label: wayfinder:task
status: open
assignee: slave-177
blocked_by: [170, 171]
milestone: M7
created: 2026-12-16
closed: null
---

## Question

Portare il dominio di Viaggetto dentro FuegoLAB come plugin: **il viaggio è l'istanza** (non c'è
più una tabella `trips`), i giorni, le tappe e i documenti sono tabelle del plugin con
`instanceId`.

- Plugin `trips` (id, basePath `/trips`, accenti e manifest da decidere fra quelli esistenti),
  capabilities: `tablePrefix: "trips_"`, `routePrefix: "/trips"`.
- Tabelle (da `C:/Users/gabri/APP/Other/viaggio/viaggetto/supabase_schema.sql` e `types.ts`):
  `trips_days` (title, subtitle, zones, dateStr, dayName, anchorAddress, anchorLat, anchorLng,
  sortOrder), `trips_stages` (dayId, sortOrder, timeSlot, icon, activityTitle, description, lat,
  lng, locationAddress, subSteps json, imageUrl), `trips_documents` (stageId, file,
  fileName, fileType, createdAt) — tutte con `instanceId`.
- Servizio e rotte CRUD scoped sull'istanza (giorni, tappe, documenti), con test. I documenti
  vanno nel workspace dell'istanza (`inbox/` o `out/`): il riferimento è un file, non un bucket.
- Niente `trips`/`public_share_token`/RLS/Supabase: fuori scope (vedi mappa).

## Material

- `C:/Users/gabri/APP/Other/viaggio/viaggetto/supabase_schema.sql` — le quattro tabelle, i campi
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/types.ts` — `DayRecord`, `StageRecord`, `StageDocumentRecord`
- `C:/Users/gabri/APP/Other/viaggio/viaggetto/services/dbService.ts` — il CRUD da portare
- `docs/spec/08-plugins.md` — contratto del plugin, capability, `defineBackendApp`
- `plugins/books/` — il plugin completo come esempio

## Acceptance / Done when

- Plugin registrato (`bun run plugins:gen`), rotte `/api/trips/*` scoped all'istanza, tabelle
  `trips_*` con `instanceId`, test del servizio verdi.
- Le capability passano la validazione del confine (prefisso + istanza); `bun test` verde.

## Risks

- Esiste già il plugin `files`: il prefisso `trips_` non collide; ma i file dei documenti vanno
  scelti con cura (attachment del Core vs file nel workspace).
- Nessuna tabella `trips`: se serve un titolo del viaggio, è il nome dell'istanza — non
  duplicarlo in tabella.
