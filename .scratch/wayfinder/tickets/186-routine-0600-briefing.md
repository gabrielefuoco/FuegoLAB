---
id: 186
title: "La routine delle 06:00: il briefing di oggi parte da solo, sempre; e «fammi il briefing» a mano"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [185]
milestone: M9
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16: **routine cron 06:00 Europe/Rome**, il briefing **si scrive
sempre** (anche a giornata vuota: dice «niente di rilevante»), e un «fammi il briefing» a mano resta
possibile dalla chat.

- La routine appartiene all'**istanza** (una routine per istanza Briefing): appId `briefing`,
  agente `curator`, `triggerKind: schedule`, `cron: 0 6 * * *`, `timezone: Europe/Rome`,
  istruzione: «Scrivi il briefing di oggi». L'orario è modificabile dalla UI delle routine.
  **Presupposto di 170**: anche `routines` (e `waits`, `inbox`) portano `instanceId` come il resto
  — vedi nota nella mappa.
- La routine fa girare il job di fetch (184) e poi il turno del Curatore? Decidere: il fetch lo
  chiama la routine come passo prima del messaggio (o il tool `briefing_get_items` scarica se è
  passato abbastanza). Scegliere una sola strada e scriverla.
- Nessuna conferma HITL per il briefing giornaliero: l'artefatto si salva direttamente (la
  conferma è facoltativa, la decide l'agente per altri artefatti).
- A mano: un messaggio in chat («fammi il briefing di oggi») produce lo stesso artefatto; il
  risultato è idempotente sul path (`briefings/AAAA-MM-GG.md` si aggiorna, non si duplica).

## Material

- `server/src/core/routines/` — `store.ts` (instruction, cron, timezone, limitPolicy), `scheduler.ts`, `routes.ts`
- `server/src/core/db/schema.ts` — `routines` (oggi ha `userId`, non `instanceId`)
- `docs/automation.md` — la porta di automazione
- `tickets/184`, `tickets/185`

## Acceptance / Done when

- Creata la routine, il tick delle 06:00 accoda il turno del Curatore e l'artefatto del giorno
  esiste; con item vuoti l'artefatto esiste lo stesso con «niente di rilevante» (test con turno
  finto/fixture).
- «Fammi il briefing» in chat produce/aggiorna lo stesso artefatto (nessun duplicato).
- `bun run typecheck && bun test` verdi.

## Risks

- La routine non deve scrivere il briefing di ieri se il tick arriva tardi: la data nel path è
  quella del giorno del turno, non quella di `scheduled_for` (o si decide l'inverso e si scrive).
- Doppio trigger (routine + manuale) nello stesso giorno: l'idempotenza sul path è la difesa.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `cfa502e`): contratto **`defaultRoutine`** nel registry dei plugin (validato all'avvio) e creazione **generica** della routine alla nascita dell'istanza (id deterministico `rt-default-<instanceId>` in `routines/defaults.ts`, idempotente; agganci in `ensureDefaultInstance`, `POST /api/v1/instances` e `ensure` alla lettura in `GET /routines` per il backfill). Il plugin Briefing dichiara `curator` · `0 6 * * *` · `Europe/Rome` · «Scrivi il briefing di oggi» con **`beforeRun` = job di fetch** (strada unica: lo scheduler lo esegue prima di accodare il turno; `briefing_get_items` resta in sola lettura). Prompt e skill aggiornati: il briefing si scrive sempre (giornata vuota → «Niente di rilevante oggi»), data = giorno del turno, nessuna conferma HITL; a mano il path `briefings/AAAA-MM-GG.md` fa upsert (idempotente). Test: `routines/__tests__/defaults.test.ts` (9) + `plugins/briefing/server/__tests__/routine.test.ts` (7). Su master `bun run typecheck && bun test` verdi.
