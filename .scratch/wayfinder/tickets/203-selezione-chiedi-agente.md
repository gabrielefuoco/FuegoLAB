---
id: 203
title: "Selezione in un artefatto → «chiedi all'agente»: la citazione col contesto va in chat"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [181, 183]
milestone: M13
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 7): «mi spiega la parte che sottolineo» è una **funzione
del renderer condiviso** (vale per tutti gli artefatti, non solo Studio): si seleziona del testo in
un artefatto e un'azione lo manda in chat all'agente come citazione col contesto.

- Nel renderer degli artefatti (`web/`): alla selezione di testo compare un'azione discreta
  («chiedi all'agente» / «spiega»). Al click si va alla chat dell'**agente attivo** dell'istanza
  (o si apre la chat) con il composer precompilato (stile «Modifica in chat» del ticket 165: si vede
  il testo, si può correggere, non parte da solo).
- Messaggio: la citazione, il contesto minimo — titolo e path dell'artefatto, il titolo di sezione
  più vicino — e l'istruzione (es. «Spiega questo passaggio: …»).
- V1: la citazione è **testo**, non un puntatore al file (se la lezione viene riscritta, la
  citazione resta quello che era). Un'eventuale ancora (offset) è nella nebbia della mappa.
- Test: funzione pura che compone il messaggio (quote + contesto → testo), e il comportamento del
  renderer (selezione → azione → messaggio).

## Material

- `web/src/core/markdown/Markdown.tsx`, `web/src/core/widgets/AssistantBody.tsx` (renderer condiviso)
- `web/src/core/artifacts/*` — la superficie dove si legge l'artefatto
- `tickets/165-artefatti-completi.md` — «Modifica in chat»: il precedente del composer precompilato
- `web/src/core/chat/` — invio messaggio
- `CONTEXT.md` — Artefatto

## Acceptance / Done when

- Selezionando testo in un artefatto si apre l'azione; al click la chat si apre col messaggio
  precompilato (citazione + artefatto + sezione) e l'invio parte da lì.
- Funziona su un artefatto markdown qualunque (briefing, lezione, digest); non su chat o file HTML
  (o si decide).
- `bun run typecheck && bun test` verdi.

## Risks

- La selezione è fragile su mobile (touch): decidere se l'azione compare anche lì o solo desktop.
- Se il testo selezionato è lunghissimo, il messaggio va troncato o riportato come blocco citazione.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `b2177b8`): `askAgent.ts` (`composeArtifactQuestion`: istruzione + quote in blocco `>` troncata a 1200 caratteri + titolo/path dell'artefatto + sezione più vicina) e `selection.tsx` (`ArtifactSelectionAction`: toolbar discreta «Spiega» / «Chiedi all'agente» sulla selezione, `nearestHeadingText` dal DOM; solo markdown, non chat né HTML); al click stessa strada di «Modifica in chat»: si apre la chat dell'artefatto (o una nuova dell'agente attivo) con la bozza precompilata (`requestArtifactDraft`, senza `send` — non parte da sola). Test: `askAgent.test.ts`, `selection.test.ts`.
