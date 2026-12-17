# Mappa 5 — Briefing: il morning briefing come superficie nativa

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `181`–`188`

Nasce dal brainstorming del 2026-12-16; le decisioni sono state prese nel grilling del 2026-12-16
(con `domain-modeling` → `CONTEXT.md` e due ADR). Seconda per priorità: è quella che l'utente
userebbe di più.

## Destination

Ogni mattina alle 06:00 un agente — il **Curatore**, unico agente dell'app — legge gli item nuovi
delle fonti (RSS/Atom e canali YouTube, con due tier: importante e normale), rilegge gli ultimi
briefing e **scrive il briefing di oggi come artefatto**: un documento markdown reso dal motore
ricco (widget, embed, mermaid, HTML). La persona lo trova nella superficie Artefatti, di pari
importanza alla chat; le fonti si gestiscono in chat (più spesso) o dal pannello. Notion resta
fuori. La routine delle 06:00 esiste già nel Core: si usa.

## Notes

- **Core ↔ plugin**: renderer ricco (181), artefatti (182–183), routine (186), istanze, notifiche →
  **Core**, già lì. Il **plugin Briefing** è leggero: `briefing_sources`/`briefing_items`, il job di
  fetch, il Curatore e la sua skill, il pannello Fonti.
- **Da dove viene**: skill `rss-feed` (`C:/Users/gabri/.agents/skills/rss-feed`: `manage_feeds.py`,
  `fetch_feeds.py`, `notion_publisher.py`, `feeds.json` con 41 fonti — 19 RSS, 20 YouTube, 2
  Reddit; 6 lead / 11 watch / 24 normal; 9 categorie).
- **Le due fondamenta che questa mappa porta con sé** (servono anche a Studio, Delphi e Media):
  il **renderer ricco condiviso** (181: mermaid, HTML sanificato, embed YouTube, anteprime link) e
  gli **artefatti come documenti** (182–183: tool `save_artifact`, tabella, superficie Artefatti
  come terzo pannello, File nelle impostazioni). Vedi ADR 0002.
- **Cosa cambia rispetto alla skill**: la UI è il pannello + l'artefatto (la pagina Notion
  sparisce); la memoria sono due tabelle (`briefing_sources`, `briefing_items`) e la deduplica è
  una query; Notion è fuori scope.
- **La routine**: `routines` del Core (cron + timezone + storico + wait/skip), una per istanza;
  presuppone `routines`/`waits`/`inbox` con `instanceId` (nota aggiunta a 170).
- **Niente ricerca web in v1**: il tool di ricerca (e un feed RSS «vero e proprio») sarà fornito in
  una prossima sessione — vedi *Not yet specified*. Gli item hanno quello che dà il feed (titolo,
  link, data, sommario).
- Skill da consultare: `domain-modeling` (glossario), `ponytail` (gli script da portare).

## Decisions so far

Dal grilling del 2026-12-16 (le decisioni sono scritte nei ticket che le attuano):

- [Renderer ricco condiviso](tickets/181-renderer-ricco-condiviso.md) — **chiuso il 2026-12-17**
  (`9ae24ec`): si estende il motore della chat (mermaid lazy, HTML sanificato, embed YouTube,
  anteprime link lato server); un motore solo per chat, artefatti e viste.
- [Artefatti come documenti](tickets/182-artefatti-documenti-core.md) — **chiuso il 2026-12-17**
  (`5f05a36`): un artefatto è un documento (markdown o pagina HTML) nel workspace, registrato dal
  tool `save_artifact(path)`; notifica solo se non stai guardando; HITL facoltativo.
- [Superficie Artefatti e File in impostazioni](tickets/183-superficie-artefatti-file-in-impostazioni.md)
  — **chiuso il 2026-12-17** (`95b9c7a`): il terzo pannello è Artefatti, pieno e di pari
  importanza alla chat; i File si raggiungono dalle impostazioni.
- [Plugin Briefing: fonti, item e fetch](tickets/184-plugin-briefing-fonti-item-fetch.md) —
  **chiuso il 2026-12-17** (`61ef28d`): fonti dell'app Briefing; RSS/Atom + YouTube; job
  deterministico con ETag e finestra 24–48h; seed delle 41 fonti.
- [Il Curatore](tickets/185-curatore-agente-tool-skill.md) — **chiuso il 2026-12-17** (`8b1f465`):
  un agente solo, i tool delle fonti e degli item, la skill a divulgazione progressiva
  (`<workspace>/skills/briefing/`).
- [La routine delle 06:00](tickets/186-routine-0600-briefing.md) — **chiuso il 2026-12-17**
  (`cfa502e`): cron 06:00 Europe/Rome, `beforeRun` = fetch, il briefing si scrive sempre; «fammi il
  briefing» a mano.
- [Vista Briefing](tickets/187-vista-briefing-fonti.md) — **chiuso il 2026-12-17** (`e2592a5`):
  il pannello Fonti (tier, active, aggiungi con discovery, ultimo errore, «Genera adesso»); i
  briefing sono artefatti per data.
- [Briefing end-to-end](tickets/188-briefing-e2e-docs.md) — **chiuso il 2026-12-17** (`5c96242`):
  il giro completo con feed finti, e la documentazione.

Risolte nel grilling delle nebbie (2026-12-16):

- **La categoria della fonte resta un'etichetta facoltativa e libera** (non un elenco chiuso):
  raggruppa la lista delle fonti nel pannello, non governa la struttura del briefing → 184.
- **Il criterio di «stai guardando» è il battito di presenza** (mappa 8, ticket 190).

Risolte nel giro corto (2026-12-16):

- **`save_artifact` su un path esistente fa upsert** (stesso path = stesso artefatto) ed è
  silenzioso: la notifica arriva solo alla prima creazione, non sugli aggiornamenti → 182.
- **Regola editoriale dell'HITL sugli artefatti**: decide l'agente in base a cosa salva, default
  salva diretto; il briefing e le lezioni si salvano senza conferma, la regola sta nella
  skill/prompt e non nel codice → 182.

Decisioni prese senza ticket, sempre nel grilling del 2026-12-16:

- **Il briefing è un artefatto** (documento markdown), non un oggetto strutturato in tabella; gli
  `item` restano in tabella per il dietro le quinte (fetch, dedupe).
- **Un solo agente, il Curatore**; l'approfondisci si chiede in chat e lo fa lui, scrivendo file
  `.md` o salvando dove preferisce.
- **Ogni app ha le sue fonti** (Briefing non le condivide con Media).
- **Due tier**: importante / normale.
- **Aggiunta delle fonti**: discovery sia dal pulsante UI sia in chat (più spesso in chat).
- **Item unici** per guid/URL in tabella; per «già uscito nei giorni scorsi» il Curatore rilegge
  gli ultimi briefing.
- **Notifica** all'artefatto salvato solo se non stai guardando.
- **Notion fuori scope**; niente RSSHub né social in v1.

## Not yet specified

<!-- in scope, ma non abbastanza nitido per un ticket -->

- **Il feed RSS «vero e proprio»** (l'elenco di fonti da assemblare): l'utente lo prepara in una
  prossima sessione. Il **tool di ricerca web** per tutti gli agenti arriva dall'estensione
  `pi-web-access` (mappa 9, ticket 212): con `fetch_content` torna anche l'estrazione del testo
  intero dell'articolo.

## Out of scope

- **Notion** come UI, come memoria o come export.
- **RSSHub e i social** (X, Telegram, Bluesky, Reddit come tipo a sé): in v1 RSS/Atom + YouTube.
- **Scrivere un nuovo scheduler**: le routine ci sono già.
- **Un feed reader generalista**: il briefing è un curatore, non un lettore RSS.
- **Lo stato «letto/salvato» sugli item**: non c'è, il briefing è un documento da leggere.
