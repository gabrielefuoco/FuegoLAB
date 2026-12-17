---
id: 184
title: "Plugin Briefing: fonti, item e il job di fetch (RSS/Atom e YouTube, ETag, finestra 24–48h)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170, 171]
milestone: M9
created: 2026-12-16
closed: 2026-12-17
---

## Question

Il lato dati del plugin **Briefing** (grilling del 2026-12-16, mappa 5). Le fonti sono dell'app
Briefing (ogni app le sue), e in v1 si supportano **RSS/Atom e canali YouTube**.

- Tabelle (prefisso `briefing_`, capability `tablePrefix: "briefing_"`, `routePrefix: "/briefing"`,
  tutte con `instanceId`):
  - `briefing_sources`: id, instanceId, name, url, kind (`rss | youtube`), tier (`important | normal`),
    category (etichetta libera facoltativa: raggruppa le fonti nel pannello, non governa la
    struttura del briefing), active, addedAt, lastFetchAt, etag, lastModified.
  - `briefing_items`: id, instanceId, sourceId, guid, url, title, summary, publishedAt, fetchedAt —
    unico per (instanceId, guid) e per (instanceId, url normalizzato, senza `utm_*`).
- **Job di fetch** (codice del plugin, non l'agente): per ogni fonte attiva scarica il feed con
  ETag/If-Modified-Since, normalizza (RSS 2.0 e Atom; YouTube XML), inserisce gli item nuovi. La
  finestra è dall'ultimo fetch riuscito (default 24h, safety cap 48h). **Niente `.state.json`**: lo
  stato sta nelle colonne della fonte.
- Rotte: CRUD fonti (con tier/active), `POST /briefing/fetch` (il job), lettura item nuovi.
  Test con feed XML di fixture (niente rete).
- **Import delle 41 fonti esistenti** (`~/.agents/skills/rss-feed/feeds.json`): script di seed o
  fixture; `youtube_xml` → `youtube`, `reddit_rss`/`direct_rss` → `rss`; `lead` → `important`,
  `watch`+`normal` → `normal`. Le categorie restano se si decide di tenerle (vedi mappa).

## Material

- `C:/Users/gabri/.agents/skills/rss-feed/scripts/fetch_feeds.py` — la logica da portare (ETag,
  finestra, `clean_html_text`, `normalize_tier`)
- `C:/Users/gabri/.agents/skills/rss-feed/feeds.json` — le 41 fonti (6 lead, 11 watch, 24 normal)
- `C:/Users/gabri/.agents/skills/rss-feed/CONTEXT.md` — il vocabolario della skill
- `plugins/books/` — esempio di plugin completo; `docs/spec/08-plugins.md`
- `CONTEXT.md` — Fonte, Item

## Acceptance / Done when

- Il job scarica da fixture locali (un RSS, un Atom, un YouTube), non duplica al secondo giro (ETag),
  salta gli item già visti, e rispetta la finestra e il cap.
- CRUD fonti con tier/active; test del servizio verdi; `bun run plugins:gen` aggiornato.
- Script/seed che importa le 41 fonti (in un'istanza di default «Il mio briefing»).

## Risks

- Il parsing XML a mano è fragile: usare un parser (o una libreria già presente) e testare feed
  reali sporchi (date strane, CDATA, HTML negli summary).
- Feed YouTube: verificare che il canale (handle → channel_id) sia risolvibile senza chiave API
  (la pagina del canale contiene il channel_id; altrimenti lo fa l'agente in 185).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `61ef28d`): plugin `briefing` (`briefing_`, `/briefing`, istanza di default «Il mio briefing»), tabelle `briefing_sources` e `briefing_items` (uniche per `(instanceId, guid)` e `(instanceId, url)` senza `utm_*`) + migration, parser RSS 2.0 / Atom / YouTube XML (`htmlparser2`) in `feedParser.ts`, job di fetch con ETag/If-Modified-Since, finestra dall'ultimo fetch riuscito (24h, cap 48h), dedupe, stato nelle colonne della fonte; rotte CRUD fonti, `POST /briefing/fetch`, `GET /briefing/items`; agente `curator` segnaposto (tool e skill in 185); seed delle 41 fonti (`server/seed/importFeeds.ts` + CLI `bun run --cwd plugins/briefing seed`). Su master `bun run typecheck && bun test` verdi.
