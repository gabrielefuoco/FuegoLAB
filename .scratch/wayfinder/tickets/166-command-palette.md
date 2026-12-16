---
id: 166
title: "Command palette ⌘K: navigazione + poche azioni"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

Oggi per spostarsi fra app, agenti, chat, artefatti e routine servono 3-4 click e non c'è alcun
accesso da tastiera. Serve una **command palette** globale (`Ctrl/⌘+K`).

Decisioni prese (grilling 2026-12-16): **navigazione + poche azioni non distruttive**.

Contenuto:
- App (`Libri`, `Fitness`, `File`…) e agenti dell'app corrente;
- chat dell'app corrente (titolo, filtro testuale) e artefatti fissati;
- `/routines`, impostazioni;
- azioni: «Nuova chat», «Impostazioni», «Pausa coda» / «Riprendi coda» (se la chat attiva ha coda).

## Acceptance

- montata una volta nel guscio (funziona dal launcher **e** dentro un'app), si apre con `Ctrl+K` e
  `⌘K`, si chiude con `Esc`, frecce + `Enter`;
- il click su un risultato naviga davvero (rotta attesa) e la palette si chiude;
- le azioni chiamano i percorsi esistenti (`newChat`, apertura impostazioni, `queue/pause|resume`),
  nessuna azione distruttiva (niente cancella/archivia);
- accessibilità: `role="dialog"`/`combobox` come da ricetta shadcn `Command`, focus intrappolato,
  `aria-activedescendant`;
- su 390×844 si apre a foglio basso e non sborda; chiaro/scuro corretti (token, niente colori
  letterali);
- test: filtro, navigazione con `Enter`, `Esc` chiude, apribile da `/` e da dentro `/books`;
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi.

## Risks

- Nessuna dipendenza nuova se si scrive la palette su `Dialog` (id 161) + filtro locale; con
  `cmdk` si aggiunge una dipendenza leggera: decidere e scriverlo nel commit.
- Se l'id 161 non è ancora in `master`, non toccare quei file: la palette vive nel suo componente.

## Resolution

Chiuso il 2026-12-16 in `8baf1c6`; deploy su `mate` (`index-Cle8U86Q.js`).
