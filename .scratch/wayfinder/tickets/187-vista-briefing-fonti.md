---
id: 187
title: "Vista Briefing: il pannello Fonti (lista, tier, attiva, aggiungi) e i briefing nella superficie Artefatti"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [183, 184, 185]
milestone: M9
created: 2026-12-16
closed: 2026-12-17
---

## Question

La faccia dell'app Briefing (grilling del 2026-12-16): **chat** + **pannello Fonti** + **pannello
Artefatti** (dove i briefing si leggono per data, oggi in cima, archivio sotto).

- **Pannello Fonti** (la `RootComponent` del plugin web): elenco delle fonti dell'istanza con nome,
  tipo (rss/youtube), **tier importante/normale** (si cambia in un click), attiva/spegnila, ultimo
  fetch, stato dell'ultimo errore. Pulsante **«Aggiungi fonte»**: incolli l'URL → discovery (la
  stessa del tool `briefing_add_source` di 185, lato server) → conferma nome/tier. Cancella fonte.
  Pulsante **«Genera adesso»** (manda il messaggio al Curatore).
- **Briefing**: gli artefatti dell'app sono i briefing; la superficie Artefatti del Core (183) li
  elenca per data e li rende col motore condiviso (181) — widget, embed, mermaid, HTML. Il plugin
  non disegna una vista sua per il briefing: è un artefatto.
- **Aggiunta di una fonte**: sia dal pulsante sia in chat (più spesso in chat, dove l'agente valida
  e sistema).
- Mobile 390: il pannello Fonti a vista piena, tap target 44px.

## Material

- `plugins/briefing/web/` (da 184), `plugins/briefing/web/manifest.ts`
- `plugins/books/web/` — esempio di RootComponent/pannello
- `web/src/core/ui/` — design system (ListRow, Chip, SegmentedControl, Dialog)
- `web/src/core/layout/shell.ts` — la superficie `panel` (dopo 183)
- `tickets/181`, `tickets/183`, `tickets/185`

## Acceptance / Done when

- Il pannello Fonti elenca le fonti, cambia tier e active, aggiunge una fonte via discovery e la
  cancella; «Genera adesso» produce/aggiorna il briefing del giorno.
- I briefing si leggono nella superficie Artefatti per data, resi dal motore condiviso.
- `bun run typecheck && bun test && bun run build:web` verdi.

## Risks

- La discovery dal pulsante e quella dal tool sono la stessa cosa: un solo endpoint/una sola
  funzione, o divergono.
- Un elenco di 41 fonti in un pannello stretto: serve una ricerca/raggruppamento per tier o
  categoria, o si perde.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `e2592a5`): pannello **Fonti** del plugin Briefing (`SourcesPanel`, `hasPanel: true`): elenco con nome, tipo RSS/YouTube, categoria, attiva/sospesa, ultimo fetch, **ultimo errore** (colonne `last_error`/`last_error_at` su `briefing_sources`, migration plugin `0001_source_last_error.sql`), tier importante/normale in un click, attiva/spegni, cancella con conferma a due tempi, ricerca e raggruppamento per tier, «Aggiungi fonte» (URL → `POST /api/briefing/discover`, stessa `discoverFeed` del tool 185 → conferma nome/tier), «Genera adesso» → manda `pendingDraft { text: «Fammi il briefing di oggi», agentId: curator, send: true }`; guscio chat esteso con **`pendingDraft.send`** (default `false` = pre-compila; `true` = invia subito) + guard sul nonce; i briefing restano artefatti nella superficie Artefatti del Core. Test server (discovery, last_error) e web (`SourcesPanel`, `briefingApp`, chat composer). Su master `bun run typecheck && bun test` verdi (1625 pass, 8 skip).
