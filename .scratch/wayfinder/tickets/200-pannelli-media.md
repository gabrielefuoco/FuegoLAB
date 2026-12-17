---
id: 200
title: "I pannelli dei due agenti Media: Musica (raccolte, coda delle proposte) e Video (canali, video); sessione in impostazioni"
label: wayfinder:task
status: open
assignee: slave-200
blocked_by: [195, 196]
milestone: M12
created: 2026-12-16
closed: null
---

## Question

Le due viste di Media nel pannello che **segue l'agente attivo** (decisione del grilling del
2026-12-16, con la regola generale di 195):

- **Con `musica` attivo**: le **raccolte** (locali e collegate a YouTube Music: nome, numero di
  brani, id remoto se c'è) e la **coda delle proposte** in attesa (create/aggiungi/togli — cliccabili
  per aprire la chat/card HITL). Si legge la raccolta e i suoi brani (titolo, artista, durata).
- **Con `video` attivo**: i **canali seguiti** (lista, attiva/spegni, aggiungi con URL/handle,
  rimuovi) e i **video** (titolo, canale, data; stato «trascritto» sì/no).
- **Impostazioni**: lo stato della **sessione YouTube Music** (viva / morta via `doctor`) e il
  caricamento del file della sessione (`ytm auth --from-file`) — il segreto non si mostra mai (nome
  file/data e basta). Con sessione morta, un avviso chiaro.
- I **riassunti** lunghi sono artefatti: si leggono nella superficie Artefatti come gli altri
  (nessuna vista nuova).
- Mobile 390, tap target 44px, design system.

## Material

- `plugins/media/web/` (da 196), `plugins/media/web/manifest.ts` — i due pannelli dichiarati
- `web/src/core/registry/types.ts` + `AppWorkspace` (da 195) — pannello per agente
- `web/src/core/ui/` — design system
- `tickets/196`, `tickets/197`, `tickets/198`, `tickets/199`

## Acceptance / Done when

- Cambiando agente nel rail il pannello passa da Musica a Video e viceversa, con i dati veri
  dell'istanza.
- Aggiungi canale, aggiungi/togli/attiva una fonte funzionano; la sessione si carica dalle
  impostazioni e il suo stato si vede.
- `bun run typecheck && bun test && bun run build:web` verdi.

## Risks

- La coda delle proposte nel pannello e la card HITL in chat dicono la stessa cosa: usare la stessa
  fonte (le `pending_actions` dell'istanza) e non duplicare la logica.
