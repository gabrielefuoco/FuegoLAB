---
id: 211
title: "Launcher senza inbox: via «Azioni in attesa» e «Routine»; le notifiche in un popup a schermo intero"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [189, 192]
milestone: M10
created: 2026-12-16
closed: 2026-12-17
---

## Question

Decisione dell'utente (2026-12-16, sul launcher): le due viste dell'inbox del launcher — **Azioni in
attesa** (proposte HITL) e **Routine** (gli ultimi run) — **spariscono** dal launcher.

- **Le routine vanno nelle impostazioni**: la gestione delle routine (la pagina `RoutinesPage` che
  esiste già, oggi raggiunta da `/routines` col bottone nel launcher) si sposta nelle impostazioni,
  nella parte dell'**agente** ma **visibile anche globalmente** (un elenco di tutte le routine, con
  l'agente/app a cui appartengono). Lo storico dei run vive lì. Il bottone `/routines` nel launcher
  sparisce.
- **Le azioni in attesa sono notifiche**: la proposta HITL è già un tipo di notifica (189, tipo
  `hitl`); nel nuovo posto si mostra come **card HITL** (conferma/annulla in loco, come faceva
  `LauncherHitlSection`), non come riga da aprire.
- **Le notifiche in un pulsante → popup**: un pulsante nel launcher (con il numero delle non lette)
  apre un **popup a schermo intero con lo sfondo oscurato**; le notifiche sono **pagine scorrevoli
  lateralmente** (una per pagina: swipe su telefono, frecce/scroll su desktop) — spazio per la
  responsività e le notifiche restano **isolate** dal resto della pagina.
- `LauncherInbox`, `LauncherHitlSection`, `LauncherRoutinesSection`, `useInbox` e la rotta
  `GET /api/inbox` (o la parte che serve) si smontano o si riusano dentro il popup; i test del
  launcher si aggiornano.

## Material

- `web/src/core/launcher/LauncherPage.tsx` — l'inbox e il bottone `/routines`
- `web/src/core/launcher/LauncherInbox.tsx`, `LauncherHitlSection.tsx`, `LauncherRoutinesSection.tsx`,
  `hitlRenderers.ts`, `useInbox.ts`, `inboxLabels.ts`
- `web/src/core/launcher/__tests__/launcherInbox.test.tsx`
- `web/src/core/routines/RoutinesPage.tsx`, `web/src/App.tsx:80` (la rotta `/routines`)
- `web/src/core/layout/SettingsDialog.tsx`
- `server/src/core/inbox/` (`store.ts`, `routes.ts`), `shared/src/inbox.ts`
- `tickets/189`, `tickets/192`

## Acceptance / Done when

- Il launcher non mostra più «Azioni in attesa» né «Routine»; il bottone delle routine non è più nel
  launcher ma nelle impostazioni (per agente, con vista globale).
- Il pulsante delle notifiche apre il popup a schermo intero (sfondo oscurato) con le pagine
  scorrevoli lateralmente: le non lette si contano, il click segna letta, le proposte HITL si
  confermano/annullano da lì.
- A 390px il popup è usabile (tap target 44px); `bun run typecheck && bun test` verdi.

## Risks

- Le notifiche HITL sono azionabili: il popup deve reggere conferma/annulla e l'invalidazione delle
  cache (`invalidateApp`) come faceva l'inbox.
- Un popup a schermo intero deve tenere il focus e la tastiera (Esc chiude, niente trappole).

## Resolution

Risolto il 2026-12-17 (stesso slave di 192, commit `8199fbb`): via «Azioni in attesa» e «Routine» dal launcher (`LauncherInbox`, `LauncherHitlSection`, `LauncherRoutinesSection`, `useInbox` smontati); rotta `/routines` rimossa e voce della command palette tolta; `RoutinesPage` in modalità `embedded` dentro le impostazioni (gruppo Agente, elenco globale di tutte le routine con `app · agente`, creazione, pausa, elimina, segreti webhook, storico run con `GET /api/routines/:id/runs`); `GET /api/inbox` resta sul server per risolvere le card HITL del popup.
