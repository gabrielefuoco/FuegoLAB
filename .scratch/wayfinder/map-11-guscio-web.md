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
  `web/vite.config.ts` (`VitePWA`, `globIgnores`), `web/src/core/pwa/useAppUpdate.ts` e
  `swRegistration.ts`, `web/src/core/markdown/preload.ts`, `web/src/core/widgets/preload.ts`,
  `web/src/core/widgets/WidgetRenderer.tsx` (`lazy` di `OpenUIRenderer`).
- Skill da consultare: `diagnosing-bugs` (per il primo), `ponytail` (preload minimo, niente
  infrastruttura nuova).

## Decisions so far

- [Aggiornamento PWA su mobile](tickets/224-aggiornamento-pwa-mobile.md) — **chiuso il 2026-12-22**
  (`24c9466`…`772de8d`): `Cache-Control` espliciti nel server statico (`no-cache` + ETag/304 sul
  guscio, `immutable` su `/assets/*`), `updateViaCache: "none"` condiviso fra `useAppUpdate` e
  `push`, `installing` seguito fino a `installed` (niente race su `updatefound`), `update()` anche
  su `focus`/`pageshow` + timer leggero. Resta `prompt` + `streamGate`. Da provare su telefono
  reale dopo il deploy.
- [Caricamenti del client](tickets/225-caricamenti-client-markdown-widget.md) — **chiuso il
  2026-12-22** (`f9a5512`): preload del chunk Markdown in idle dopo il primo paint (CSS/KaTeX
  inclusi), fallback di `Suspense` con `Skeleton` al posto del testo grezzo, preload di
  `OpenUIRenderer` solo con capability `ui` e chat aperta (resta fuori dal precache), fallback del
  `lazy` con label «preparazione». Da provare a schermo (390×844 e desktop).

## Not yet specified

<!-- vuota -->

## Out of scope

- **`autoUpdate`** del service worker: ricaricherebbe la pagina a metà di un turno in streaming.
- **Offline-first / outbox**: già fuori dalla mappa 1.
- **Riscrittura dei componenti OpenUI**: non serve, il ponte token + override mirati basta (T17).
