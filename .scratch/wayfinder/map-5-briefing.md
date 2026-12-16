# Mappa 5 — Briefing: il morning briefing come superficie nativa

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `18x`

Nasce dal brainstorming del 2026-12-16. Seconda per priorità: è quello che l'utente userebbe di più,
e il cron del Core esiste già.

## Destination

Ogni mattina un agente **Curatore** legge le fonti (RSS/Atom, canali YouTube, Substack, Reddit,
GitHub, social via RSSHub) con le loro priorità (lead / watch / normal), deduplica contro lo storico
e **scrive il briefing in FuegoLAB** — una vista che si legge nel pannello, non una pagina su Notion.
Da ogni item si può chiedere un approfondimento a un **Ricercatore**. Notion resta un export. La
routine (cron `06:00`, `Europe/Rome`) esiste già nel Core: si usa, non si costruisce.

## Notes

- **Da dove viene**: skill `rss-feed` (`C:/Users/gabri/.agents/skills/rss-feed`), i tre script
  (`manage_feeds.py`, `fetch_feeds.py`, `notion_publisher.py`) e la pipeline del briefing a priorità
  (lead/watch/normal, deduplica, deep-dive web).
- **Cosa cambia rispetto alla skill**: la UI è il pannello di FuegoLAB (la pagina Notion sparisce);
  la memoria è una tabella (`fonte`, `item`, `briefing`) e la deduplica è una query SQL, non una
  query Notion. Notion torna come export opzionale.
- **Cron**: `routines` del Core (cron + timezone + storico dei run + politica wait/skip) → una
  routine `06:00` che manda un messaggio al Curatore. `AUTOMATION=on` con i token della CLI è la
  porta già esistente.
- **Manca un tool web**: il Core dà solo read/write/bash in sandbox. Search e fetch sono roba del
  plugin (chiave API da decidere): è la prima domanda da sciogliere.
- **Dipende da**: markdown ricco nel core (per leggere il briefing). Vedi *Not yet specified*.
- Skill da consultare: `research` per il Ricercatore, `ponytail` per gli script da portare.

## Decisions so far

Presa a monte, in brainstorming (2026-12-16), senza ticket:

- **Briefing sta dentro FuegoLAB**, non è più "una skill che pubblica su Notion".
- **Tre oggetti**: fonte (url, piattaforma, categoria, tier), item (letto / deduplicato / punteggio),
  briefing (data, lead story, radar per tema, approfondimenti).
- **Due agenti**: Curatore (scrive il briefing ogni mattina) e Ricercatore (approfondisce un item su
  richiesta). L'Archivista non è un terzo agente: "salva" è una bandierina.
- **Karakeep non serve** (almeno non all'inizio).
- **Il cron c'è già**: routine del Core, non si costruisce uno scheduler.

## Not yet specified

<!-- in scope, ma non abbastanza nitido per un ticket -->

- **Chi possiede le fonti**: Briefing o Media? Un canale YouTube è sia una fonte del briefing sia un
  canale da trascrivere. Decide la mappa che arriva prima; l'altra legge dalla stessa tabella.
- **Search e fetch web**: quale fornitore (chiave API), e ha senso `curl` in sandbox come ripiego?
- **Tier e priorità dei canali**: la skill li ha (lead/watch/normal) — valgono nel plugin o si
  semplificano?
- **"Approfondisci" su un item**: cosa produce il Ricercatore (un documento nel workspace? un
  artefatto nella chat? un campo del briefing?) e dove finisce.
- **Memoria del briefing e deduplica**: come si comporta con feed che cambiano titolo o URL (stesso
  articolo con `?utm=…`)? La skill ha già ETag e `.state.json` da guardare.
- **Estrazione del testo**: RSS spesso dà solo l'excerpt; serve leggere la pagina (di nuovo: tool
  fetch) o ci si accontenta?
- **Notion come export**: vale la pena portarlo subito o si lascia a dopo?

## Out of scope

- **Notion come UI e come memoria**: la UI è il pannello, la memoria è il DB.
- **Scrivere un nuovo scheduler**: le routine ci sono già.
- **Un feed reader generalista**: il briefing è un curatore, non un lettore RSS.
