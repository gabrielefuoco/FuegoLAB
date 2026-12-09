---
id: 020
title: "Motore HITL: propose, confirm, reject, batch transazionale"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [014, 016]
milestone: M0
created: 2026-12-08
closed: 2026-12-09
---

## Question

Un'azione proposta si conferma una e una sola volta, con il draft modificato dall'utente, e un
«Conferma tutti» è atomico.

## Material

- `docs/source/transcript.txt:6400-6700` (`hitl/routes.ts` completo)
- `docs/spec/01-core-backend.md` (sezione *HITL engine*), `docs/spec/90-gaps.md` G-03, G-14

## Lavoro

1. `POST /api/actions/:id/confirm`: ownership su `userId`, `status !== pending` → ritorna la riga
   (idempotenza contro il doppio tap), altrimenti risolve `hitlHandlers[actionType]` dell'app,
   esegue `confirm({ userId, action, editedPayload })`, salva `payloadJson` (il draft **modificato**),
   `resultJson`, `status`, `resolvedAt`.
2. `POST /api/actions/:id/reject` con `reject?` opzionale dell'handler.
3. `POST /api/actions/batch-confirm` **dentro `db.transaction`** (G-03): o tutte o nessuna. Risposta
   con l'esito per item. Se una fallisce, rollback e 409 con quale item ha fallito e perché.
4. Handler mancante per un `actionType` → 500 con messaggio esplicito, mai silenzioso.
5. Deduplica e ciclo di vita delle pending secondo la regola decisa nel ticket 014 (G-14).
6. `emitHitlProposed` non deve poter scrivere su uno stream già chiuso: guardia sul flag.

## Done when

- confermare due volte la stessa azione non duplica il libro e la seconda risposta è identica.
- `batch-confirm` con un item invalido in mezzo: **nessuna** riga cambia stato.
- confermare l'azione di un altro utente → 404, e nessuna informazione sull'esistenza.
- `payloadJson` dopo la conferma contiene il draft modificato (voto corretto dallo stepper), non quello
  proposto dall'LLM.

## Risks

- `db.transaction` con `bun:sqlite` e Drizzle va verificato: se non è disponibile in modo sincrono, la
  atomicità va ottenuta diversamente (e va documentato).
- Un handler che lancia dopo aver scritto su DB non fa rollback da solo: serve la transazione anche
  dentro `confirm` quando tocca più di una tabella.

## Note dalla review (2026-12-08)

Le review hanno riscritto il cuore di questo ticket. Tre regole non negoziabili:

1. **Claim atomico, non read-then-write**: `UPDATE pending_actions SET status='confirmed', … WHERE id = ?
   AND user_id = ? AND status = 'pending'` e controllo di `changes === 1`. Se 0 → l'azione è già stata
   risolta: rispondere `409` se lo stato esistente è **incompatibile** (rejected su confirm), altrimenti
   restituire la riga (idempotenza).
2. **Nessun `await` di rete dentro `db.transaction`**: le copertine si scaricano **prima** della
   transazione; i file si cancellano **dopo** il commit. `db.transaction` di `bun:sqlite` è sincrono e
   un `fetch` da 8 s dentro tiene il lock oltre `busy_timeout=5000`, bloccando auth e chat.
3. **`editedPayload` validato con schema TypeBox dichiarato dall'handler**; `mode: "update"` con
   `bookId` inesistente o altrui → `409`, mai un insert silenzioso.

Da chiarire anche la contraddizione con `90-gaps.md` G-03: la risposta del batch è **rollback totale +
409** (scelta di questo ticket), non `207` con lista parziale.

## Resolution (verificato da me)

9 test HITL, **36/36 nella suite**, `typecheck` 0.

Le tre regole sono nel codice e non solo nel report:

- **claim atomico**: `UPDATE … WHERE status = 'pending'` dentro una transazione sincrona (commento
  esplicito al rigo 262 di `service.ts`);
- **I/O fuori dalla transazione**: `resolveAssets` prima (riga 308), `cleanup` dopo il commit (159-167),
  e una **guardia** che rifiuta un handler che sospende su un `await` dentro `db.transaction`
  (`Bun.peek`, riga 109-131) — meglio di quanto chiedessi: rende il difetto impossibile da reintrodurre;
- **validazione** del `payloadSchema` e `409` sui casi incompatibili.

In più: `cleanupPendingActionsForChat()` per la cancellazione della chat (riga 240), e gli asset risolti
per tutti gli item **prima** della transazione nel batch (573-578).
