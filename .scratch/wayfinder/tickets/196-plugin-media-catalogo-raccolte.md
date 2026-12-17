---
id: 196
title: "Plugin Media: catalogo, raccolte e canali nel database dell'istanza"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170, 171]
milestone: M12
created: 2026-12-16
closed: 2026-12-17
---

## Question

Lo schema e le rotte della app **Media** (grilling del 2026-12-16, mappa 6): il motore unico con
cui `musica` e `video` lavorano — catalogo per `videoId`, raccolte, canali seguiti.

- Plugin `media` (id, basePath `/media`, capabilities `tablePrefix: "media_"`, `routePrefix: "/media"`),
  **istanza di default** dichiarata: «I miei media».
- Tabelle, tutte con `instanceId`:
  - `media_items`: catalog (videoId, kind `music | video`, title, artists, album, durationMs,
    channelTitle, thumbnailUrl, firstSeenAt) — unico per (instanceId, videoId). `videoId` è lo
    stesso id per un video e per la sua traccia musicale.
  - `media_collections`: raccolte (id, name, description, remotePlaylistId opzionale,
    createdAt, updatedAt). **Una raccolta è un insieme di `videoId` e può mescolare brani e
    video** (una playlist di YouTube Music lo fa). Le **playlist già esistenti su YouTube Music**
    entrano come raccolte collegate: si leggono con `ytm playlist list/show` e si **modificano con
    proposta** in v1.
  - `media_collection_items`: (collectionId, videoId, position, addedAt), unico per
    (collectionId, videoId).
  - **Nessuna potatura del catalogo** in v1: `media_items` cresce con ciò che si è visto.
  - `media_channels`: i **canali seguiti** di Media (id, name, channelId, url/handle, active,
    addedAt) — lista propria dell'app (non quella di Briefing).
- Rotte CRUD scoped all'istanza: raccolte e i loro item, catalogo (lettura), canali.
- Test del servizio con DB temporaneo; capability valide al confine.

## Material

- `plugins/books/` — esempio di plugin completo (schema, servizio, rotte, capability)
- `docs/spec/08-plugins.md` — contratto e confine del plugin
- `CONTEXT.md` — Catalogo, Raccolta
- `tickets/170`, `tickets/171` — istanze e `instanceId`

## Acceptance / Done when

- Plugin registrato (`bun run plugins:gen`), tabelle `media_*` con `instanceId`, rotte `/api/media/*`
  scoped all'istanza, capability valide.
- CRUD raccolte/items/canali con test verdi; nessuna query fuori dall'istanza.

## Risks

- Il catalogo cresce a ogni ricerca: in v1 non si pota (vedi la nebbia della mappa), ma `media_items`
  deve restare piccolo (solo ciò che si è visto: niente mirror di libreria/history).
- Non c'è una tabella `proposals`: le proposte stanno in `pending_actions` (HITL, ticket 174). Non
  duplicarle qui.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `c06fe76`): plugin `media` (schema `media_items`,
`media_collections`, `media_collection_items`, `media_channels` con `instanceId` + migration
`plugins/media/server/drizzle/0000_init_media.sql`), servizio e rotte CRUD scoped all'istanza,
manifest web con `defaultInstanceName` «I miei media», registry rigenerati, dipendenza workspace in
`server/package.json` e `web/package.json`. 8 test del servizio. Su master:
`bun run typecheck && bun test` verdi (1090 pass, 8 skip).
