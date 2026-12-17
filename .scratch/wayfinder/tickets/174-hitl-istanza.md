---
id: 174
title: "Proposte HITL dell'istanza: autore e confermatore, conferma da qualunque membro"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170, 172]
milestone: M6
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16: in un'istanza condivisa **qualunque membro** può confermare o
annullare una proposta HITL, e la proposta mostra chi l'ha proposta e chi l'ha confermata (o
annullata). Oggi `pending_actions` è legata a `userId` (chi ha fatto il turno) e la conferma è di
quella persona soltanto.

- `pending_actions`: portare la proposta all'istanza; aggiungere `proposedBy` (l'autore del
  messaggio che ha generato il turno) e `decidedBy` (chi ha confermato/annullato, con la data).
- Le rotte di conferma/annullamento accettano qualunque membro dell'istanza della chat.
- La card HITL mostra «proposto da X · confermato da Y»; gli handler e il commit transazionale
  dei plugin restano com'erano.
- Test: proposta nata dalla richiesta di A, confermata da B → commit fatto, `decidedBy = B`.

## Material

- `server/src/core/hitl/propose.ts` — `PendingAction`, `proposeAction`
- `server/src/core/hitl/` — rotte di conferma (la `userId` da sostituire con appartenenza)
- `server/src/core/db/schema.ts` — `pendingActions`
- `web/src/core/hitl/HitlCarousel.tsx` — la card da arricchire
- `plugins/books/server/hitlHandlers.ts`, `plugins/fitness/server/hitlHandlers.ts` — esempi di handler

## Acceptance / Done when

- B (membro) vede la proposta di A e può confermarla o annullarla; la card mostra entrambi i nomi.
- C (non membro) non vede e non può toccare la proposta (404).
- Un solo `decidedBy` per proposta (conferma o annulla, non entrambe) e il commit resta atomico.
- `bun run typecheck && bun test` verdi.

## Risks

- La sovrascrittura di `decidedBy` in caso di doppio click: serve l'idempotenza che già c'è sulla
  conferma, da verificare con due membri in parallelo.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `de4d934`): `pending_actions.instance_id`, `proposed_by`, `decided_by` (+ data) con migration `0019_pending_instance.sql`; qualunque membro dell'istanza della chat conferma o annulla (non membro → 404), un solo `decidedBy`; la card HITL mostra «proposto da X · confermato da Y»; handler e commit transazionale dei plugin invariati; `ToolContext` porta `chatInstanceId`/`authorId`. Test `instanceHitl.test.ts`: proposta nata dalla richiesta di A, confermata da B → commit fatto, `decidedBy = B`. Su master `bun run typecheck && bun test` verdi (1370 pass, 8 skip).
