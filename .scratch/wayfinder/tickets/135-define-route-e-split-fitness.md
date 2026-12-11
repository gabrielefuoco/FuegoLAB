---
id: 135
title: "defineRoute tipizzato e split di fitness/index.ts (81 handler)"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: H2
created: 2026-12-11
closed: null
---

## Question

`plugins/fitness/server/index.ts` ha 956 righe e **81 handler**: validazione TypeBox inline,
`jsonError` ripetuto, nessun helper condiviso. Aggiungere un campo significa toccare quattro
punti dello stesso file, e le rotte del core ripetono lo stesso schema di validazione a mano.

## Material

- Review senior: [Q15 — La rotta monolitica (P13)](../../../docs/reviews/senior-2026-12-11/Q15-la-rotta-monolitica-p13.txt) (`defineRoute`, inferenza params/query/body, mappatura errori)
- `plugins/fitness/server/index.ts`, `plugins/books/server/index.ts`,
  `server/src/core/http/errors.ts`
- `docs/spec/03-fitness.md` (matrice delle rotte), `docs/spec/02-books.md`

## Acceptance / Done when

- `defineRoute({ params?, query?, body?, handler })` con:
  - tipi inferiti da TypeBox (`Static<>`) per params/query/body;
  - validazione automatica → `400 VALIDATION` con `details`;
  - `user` garantito dal middleware, non riletto;
  - risposta tipata e `jsonError` centralizzato;
- tre rotte riscritte come prova: una con path param (`PATCH /exercises/:id`), una con body
  (`POST /workouts`), una con query (`GET /foods?q=`), con i test esistenti verdi;
- `plugins/fitness/server/index.ts` spezzato in `routes/{profile,gym,diet}.ts` un gruppo alla
  volta, mantenendo gli export e le URL;
- metrica nel ticket: righe prima/dopo e numero di handler per file.

## Risks

- 81 handler sono troppi per un ticket: la migrazione è incrementale, il ticket si chiude con il
  pattern + 3 rotte + lo split dei file, non con tutte le rotte convertite.
- L'inferenza TypeBox può richiedere `as const` sui literal: non perdere la validazione runtime.
- Non introdurre un router DSL nuovo: è Hono con un wrapper.
