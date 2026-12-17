---
id: 219
title: "L'elenco vero delle fonti RSS: l'utente lo prepara, poi si importa in Briefing"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M9
created: 2026-12-17
closed: null
---

## Question

Promosso dalla nebbia della mappa 5 (2026-12-17): il **feed RSS «vero e proprio»** — l'elenco di
fonti che l'utente vuole davvero — lo prepara **l'utente** in una prossima sessione. Le 41 fonti
importate oggi (`plugins/briefing/server/seed/importFeeds.ts`, da `~/.agents/skills/rss-feed/feeds.json`)
sono il punto di partenza, non la lista definitiva.

- **L'utente** fornisce la lista (quali fonti tenere, quali togliere, quali aggiungere, i tier
  importante/normale, le categorie etichetta).
- Poi: aggiornare il seed/la CLI di import (`bun run --cwd plugins/briefing seed`) perché rifletta la
  lista vera — idempotente — e, se l'istanza di default esiste già, riallineare le fonti senza
  duplicare né perdere gli item già scaricati.
- Se il formato della lista cambia (es. un file JSON/Markdown dell'utente), il seed lo legge e lo
  documenta nel README.

## Material

- `plugins/briefing/server/seed/importFeeds.ts` + CLI `bun run --cwd plugins/briefing seed`
- `C:/Users/gabri/.agents/skills/rss-feed/feeds.json` — le 41 fonti attuali
- `docs/spec/08-plugins.md` §«Caso di studio: il plugin Briefing»

## Acceptance / Done when

- La lista dell'utente è importata nell'istanza Briefing con tier e categorie giusti; secondo giro
  idempotente.
- `bun run typecheck && bun test` verdi; il README dice dove sta la lista e come si importa.

## Risks

- Un riallineamento fatto male cancellerebbe fonti con storico: meglio disattivare che cancellare.
