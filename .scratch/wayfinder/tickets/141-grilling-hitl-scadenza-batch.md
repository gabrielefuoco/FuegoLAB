---
id: 141
title: "HITL: scadenza delle proposte e batch atomic vs partial"
label: wayfinder:grilling
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

Due decisioni di prodotto, entrambe già toccate in passato ma mai chiuse davvero:

**1. Scadenza delle proposte.** La decisione *Contratti di integrità dei dati* dice
`pending_actions` **senza scadenza**. Il senior raccomanda il contrario: `dedupe_key` +
`expires_at` per tipo (es. `diet.daily_log` 48 h, `book.upsert` 30 giorni), stato `expired`,
scadenza pigra + sweep ogni 15 min, e passaggio a `expired` quando la chat viene archiviata.
Motivo: le card non confermate restano per sempre come pallini arancioni e la cronologia diventa
illeggibile.

**2. Batch-confirm.** Lo spec (`G-03`) chiedeva transazione con **risultato per item e 207**;
l'implementazione ha scelto **atomic** (invariante #3: un item invalido non lascia stati
intermedi). Il senior chiede quale delle due sia la UX voluta: tutto-o-niente, oppure conferma i
validi ed evidenzia i falliti.

## Material

- Review senior: [Q12 — Ciclo di vita delle proposte](../../../docs/reviews/senior-2026-12-11/Q12-ciclo-di-vita-delle-proposte.txt) (tabella delle alternative, `expired`, indice parziale, sweep) e [Q11 — Idempotenza oltre il tap (P6, P7)](../../../docs/reviews/senior-2026-12-11/Q11-idempotenza-oltre-il-tap-p6-p7.txt)
  (`mode: "atomic" | "partial"`, 207)
- `server/src/core/hitl/propose.ts` (`extractEntityIdFromPayload`), `service.ts`
  (`batchConfirm`), `shared/src/hitl.ts` (`PendingActionStatus`)
- `web/src/core/hitl/HitlCarousel.tsx` (già tratta `status !== "pending"` come ricevuta)
- Decisioni passate: *Contratti di integrità dei dati* (nessuna scadenza), *Motore HITL*
  (invariante #3 atomic), `docs/spec/90-gaps.md` G-03 (207)

## Le decisioni da prendere

1. Le proposte scadono? Per quali `actionType` e dopo quanto? Oppure solo alla archiviazione
   della chat?
2. Una proposta scaduta: sparisce dalla chat, resta come "Scaduta" non confermabile, o viene
   cancellata dal DB (perdendo la cronologia)?
3. Il cleanup periodico gira ogni quanto, e chi lo esegue (timer nel processo, o lazy)?
4. `batch-confirm`: default `atomic` (come oggi) o `partial` con 207? E la UI deve mostrare
   l'esito per card o un messaggio unico?
5. Cosa vede l'utente quando una conferma arriva su un'azione già scaduta (409 con
   `currentAction`)?

## Acceptance / Done when

In `## Resolution`:

- tabella `actionType → TTL` (o "nessuna scadenza") e motivazione;
- comportamento di una proposta scaduta nella UI e nel DB;
- default del batch e formato della risposta (200 / 207 / 409);
- una riga su come si aggiorna la card quando il conflitto arriva da un altro dispositivo.

## Risks

- Cancellare le righe scadute perde la traccia di cosa l'agente aveva proposto: se serve audit,
  `expired` è meglio di `DELETE`.
- 207 complica la UI e i test; atomic è più semplice ma può obbligare l'utente a rifare tutto.
- Una TTL troppo corta fa scadere proposte che l'utente stava per confermare (la PWA resta
  aperta per giorni).

## Resolution

**Niente TTL a tempo. La scadenza è un evento, non un orologio.**

| Decisione | Scelta |
| --------- | ------ |
| Quando scade | (a) quando la chat viene archiviata; (b) quando parte un **nuovo turno** nella chat (`turnId` diverso) |
| Cosa diventa | `status = expired`, riga conservata |
| Cosa vede l'utente | la card resta nella chat, **tutta grigia**, non modificabile, senza pulsante di conferma |
| Batch | `partial` con `207`: i validi si confermano, i falliti si evidenziano; ogni item resta atomico |
| Conflitto | `409 HITL_CONFLICT` con `currentAction` nel body; la card si aggiorna con lo stato reale |

Il principio: una proposta è valida **nel contesto in cui è nata**. Se l'utente scrive un altro
messaggio, il contesto è cambiato e la card non è più affidabile; se archivia la chat, ha chiuso
il discorso. Non serve un timer, e non si perde la cronologia.

Casi limite fissati qui:

- **`steer` non fa scadere nulla**: il messaggio entra nello stesso turno, il contesto è lo stesso;
- **archiviazione**: `PATCH /chats/:id { archived: true }` porta a `expired` tutte le pending della
  chat nella stessa transazione; il ripristino non le riapre;
- **gara conferma / nuovo turno**: vince chi committa prima; l'altro riceve `409` (conferma) o
  trova `expired` (proposta). Nessuno stato intermedio;
- **`pendingCount`** continua a contare solo `status = 'pending'`: le scadute non fanno pallino.

Follow-up:

- ticket 146 (nuovo): stato `expired` + i due trigger + card grigia + test;
- ticket 127: il default del batch è `partial` (deciso qui), l'atomic resta disponibile via `mode`;
- ticket 128: `dedupe_key` resta valido, **senza** `expires_at` né sweep (non ci sono TTL).
