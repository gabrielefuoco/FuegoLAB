---
id: 135
title: "defineRoute tipizzato e split di fitness/index.ts (81 handler)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H2
created: 2026-12-11
closed: 2026-12-11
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

## Metrica (dopo la prima tranche)

`plugins/fitness/server/index.ts`:

| file                              | righe | handler |
| --------------------------------- | ----: | ------: |
| prima (`index.ts`)                |   956 |      41 |
| dopo — `server/index.ts` (wiring)  |   189 |       0 |
| dopo — `routes/profile.ts`         |    37 |       3 |
| dopo — `routes/gym.ts`             |   231 |      19 (2 `defineRoute`) |
| dopo — `routes/diet.ts`            |   234 |      19 (1 `defineRoute`) |
| dopo — `routes/schemas.ts`         |   306 |       0 (schemi) |
| dopo — `routes/parseBody.ts`       |    32 |       0 (validazione legacy) |

Totale fitness server: 956 → 1029 righe (+73 di intestazioni/import fra sei file), ma
`index.ts` perde 767 righe (-80%) e nessun file supera le ~310 righe.

Tre rotte riscritte con `defineRoute` (path param, body, query): 71 → 43 righe (-39%).

Nota: il ticket parlava di 81 handler; i `api.<method>` del file erano **41** (gli altri
contano tool e azioni HITL del plugin). La tabella `(method, path)` è identica prima/dopo.

## Resolution

Commit `4feec9c`, integrato in master il 2026-12-11. `defineRoute` tipizzato (params/query/body TypeBox, 400 con `details`) e split di `fitness/index.ts` 956→189 righe in `routes/{profile,gym,diet,schemas,parseBody}.ts`; 3 rotte riscritte (71→43 righe). 5 test nuovi.
