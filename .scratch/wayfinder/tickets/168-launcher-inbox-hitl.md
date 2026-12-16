---
id: 168
title: "Launcher: inbox HITL con il widget del plugin (approva/rifiuta in loco) + esiti delle routine"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [161, 162]
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

Un'azione HITL lasciata in sospeso in un'altra app/agente è solo un puntino rosso nella sidebar
locale; i fallimenti delle routine in background sono invisibili finché non si apre `/routines`.
Serve un **inbox** nel launcher (`/`), con:
- HITL in sospeso (tutte le app) e
- esiti recenti delle routine (fallite/completate).

Decisione presa (grilling 2026-12-16): **mostrare e usare tutto il widget HITL del plugin anche dal
launcher**, reso responsivo — si conferma/rifiuta da lì con la stessa logica della chat, un'unica
implementazione.

Vincoli di prodotto: il launcher **non** deve conoscere i domini; i renderer sono quelli dichiarati
dai plugin (`hitlRenderers`), già usati da `HitlCarousel`.

## Acceptance

- rotta server unica (aggregata e paginata) che restituisce: HITL pendenti dell'utente con `appId`,
  `agentId`, `chatId`, `actionType`, `payload`, `turnId`/`id`; e gli ultimi run di routine con stato e
  motivo. Solo i propri dati (`userId`), stessi DTO quando possibile;
- nel launcher: sezione HITL con la **card del plugin** (stesso renderer della chat, in un contenitore
  che a 390px non sborda) e Conferma/Rifiuta che chiamano le stesse rotte della chat
  (`confirm`/`reject`) e, quando previsto, la persistenza del turno resta quella di sempre
  (HITL policy invariata);
- quando l'azione si risolve, sparisce dall'inbox e lo stato del turno è coerente (il turno riprende
  come oggi: `resolve` + coda/steer invariati);
- sezione routine con gli ultimi run (stato, motivo, app/agente) e link a `/routines`;
- badge numerici coerenti (stesso conteggio della sidebar per la chat corrente almeno per una app);
- test server (aggregato, solo i propri dati, dopo `confirm` l'elemento non c'è più);
  test web (render con renderer del plugin, conferma chiama la rotta, errore 409 mostrato con toast);
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi.

## Risks

- È il ticket più grande: server + frontend. Va spezzato internamente (rotta → sezione HITL →
  sezione routine) e verificato passo passo.
- Non toccare `hitlPolicy` né il flusso di conferma esistente: il launcher **usa** le rotte, non ne
  introduce di nuove per approvare.

## Resolution

Chiuso il 2026-12-16 in `a141efd`; deploy su `mate` (`index-Cle8U86Q.js`).
