# Mappa 11 — Guscio web: aggiornamento PWA su mobile e caricamenti

`wayfinder:map` · aperta 2026-12-22 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `224`–`225`

Nasce da tre domande fatte guardando l'app in funzione (2026-12-22): dopo un deploy su mobile si
deve cancellare i dati dell'app per vedere la versione nuova; il markdown appare grezzo per mezzo
secondo prima di renderizzarsi; il primo widget aspetta il suo chunk. Le prime due diventano
ticket; la terza (integrazione OpenUI) è già coperta da T17/DESIGN.md e non ha lavoro.

## Destination

L'app installata su telefono **si aggiorna da sola** al deploy successivo (banner «nuova versione
disponibile» → «Ricarica», senza cancellare dati e senza ricaricare a metà stream), e la prima
risposta di una sessione **non mostra mai testo grezzo** né fa aspettare la rete al primo widget.

## Notes

- **Core web** (`web/src/core/`): i due fix stanno nel guscio (server statico + `core/pwa` +
  `core/markdown` / `core/widgets`); nessun plugin toccato.
- Regola già in vigore: l'aggiornamento resta `prompt` + `streamGate` (mai `autoUpdate`, mai reload
  mentre si streamma: `web/src/core/pwa/streamGate.ts`).
- Ancore nel codice: `server/src/core/core.ts` (`mountStatic`, fallback `app.get("*")`),
  `web/vite.config.ts` (`VitePWA`, `globIgnores`), `web/src/core/pwa/useAppUpdate.ts`,
  `web/src/core/widgets/AssistantBody.tsx` (`lazy` di `Markdown`, fallback `whitespace-pre-wrap`),
  `web/src/core/widgets/WidgetRenderer.tsx` (`lazy` di `OpenUIRenderer`).
- Skill da consultare: `diagnosing-bugs` (per il primo), `ponytail` (preload minimo, niente
  infrastruttura nuova).

## Decisions so far

<!-- i due ticket sono task: nessuna decisione di prodotto aperta -->

## Not yet specified

<!-- vuota -->

## Out of scope

- **`autoUpdate`** del service worker: ricaricherebbe la pagina a metà di un turno in streaming.
- **Offline-first / outbox**: già fuori dalla mappa 1.
- **Riscrittura dei componenti OpenUI**: non serve, il ponte token + override mirati basta (T17).
