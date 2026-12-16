---
id: 167
title: "Ispettore della coda: si vede cosa aspetta e si annulla un elemento"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

`ChatWorkspace.tsx` mostra la coda solo come «N richieste in attesa» + Pausa/Riprendi, ma `queue.items`
(arriva dal server, `GET /chats/:id/queue`) contiene già testi, posizione e motivo di attesa: non si
vede cosa è accodato né si può togliere.

Decisione presa (grilling 2026-12-16): **vedere l'elenco e annullare un singolo elemento**. La rotta
`DELETE /api/chats/:chatId/queue/:itemId` esiste già: quasi tutto è frontend.

## Acceptance

- cliccando la striscia della coda si apre un popover/pannello sopra il composer con l'elenco
  numerato (`#1`, `#2`), il testo (troncato ma leggibile), il motivo di attesa tradotto
  (`server-busy`, `chat-busy`, …) e lo stato;
- ogni elemento ha «Annulla»: chiama la `DELETE`, rimuove la riga, la striscia si aggiorna (se la
  coda resta vuota la striscia sparisce);
- errore della `DELETE` (404 perché era già partito, 401) gestito con toast e rilettura della coda;
- su 390×844 il popover sta nello schermo e i bottoni sono ≥44px;
- test: rendering della lista, annulla chiama la rotta giusta e toglie l'elemento, errore 404 non
  rompe la UI;
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi.

## Risks

- `QueueStrip` non deve coprire il composer né la pillola superfici.
- Se `queue.items` non è popolato in qualche percorso, va letto dalla `GET .../queue` prima di
  aprire il popover (niente stato vuoto ingannevole).

## Resolution

Chiuso il 2026-12-16 in `4a5acb0`; deploy su `mate` (`index-Cle8U86Q.js`).
