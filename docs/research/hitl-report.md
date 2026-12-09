# HITL Engine Report (Ticket 020)

## Le tre regole non negoziabili
1. **Claim atomico (`WHERE status = 'pending'`):** `confirmAction`, `rejectAction` e `batchConfirmActions` eseguono `UPDATE pending_actions SET ... WHERE id = ? AND user_id = ? AND status = 'pending' RETURNING id` dentro `db.transaction(..., { behavior: "immediate" })` e controllano `claimedRows.length === 1`. Se `0`: stato incompatibile (`rejected` su confirm, `confirmed` su reject) → `409 HITL_CONFLICT`; stato identico → restituisce la riga (idempotenza); assente o altro utente → `404 NOT_FOUND`.
2. **Nessun I/O di rete dentro `db.transaction`:** `handler.resolveAssets?.(payload)` gira **prima** della transazione (`Promise.allSettled` nel batch); `handler.cleanup?.(assets)` gira **dopo** il commit (solo per item effettivamente committati). Dentro la transazione sincrona, `runSyncConfirmHandler` ispeziona la Promise di `handler.confirm` via `Bun.peek`: estrae `{ result }` se `fulfilled`, rilancia l'errore se `rejected` (rollback immediato), e abortisce con `500` se `pending` (evitando commit fuori transazione su `await`).
3. **Validazione TypeBox e conflitti:** `editedPayload` è validato con `typebox/value` (`Value.Check`/`Value.Errors`) contro `handler.payloadSchema` → `400 VALIDATION`. Handler mancante → `500` con `actionType` nel messaggio. `batch-confirm` è tutto-o-niente in una sola transazione sincrona: su fallimento roll-back completo e `409` con `failedActionId` e `reason`.

## Ciclo di vita, deduplica e SSE
- **Deduplica:** `proposePendingAction` deduplica in transazione su `(chatId, turnId, actionType, bookId/dedupeEntityId)` senza scadenza automatica.
- **Cleanup chat:** DB `ON DELETE CASCADE` su `chat_sessions`; esposto anche `cleanupPendingActionsForChat(userId, chatId)` per il ticket 019.
- **Nessun evento SSE:** le route HITL non emettono SSE (`emitHitlProposed` resta su `ToolContext`); dopo confirm/reject/batch-confirm il client aggiorna stato dalla risposta HTTP e ricarica le liste via REST.

## Firma esportata
- `shared/src/hitl.ts`: aggiunti `HitlErrorCode`, `HitlErrorResponse` (additivo).
- `server/src/core/hitl/routes.ts`: `hitlRoutes`, `createHitlRoutes(deps?)` (`POST /actions/batch-confirm`, `POST /actions/:actionId/confirm`, `POST /actions/:actionId/reject`).
- `server/src/core/hitl/service.ts`: `confirmAction`, `rejectAction`, `batchConfirmActions`, `proposePendingAction`, `cleanupPendingActionsForChat`, `toPendingActionDto`, `validatePayloadWithSchema`.
- `server/src/core/hitl/errors.ts`: `HitlHttpError`, `HitlValidationError`, `HitlNotFoundError`, `HitlConflictError`, `HitlMissingHandlerError`.

## Indicazioni per il ticket 021 (handler `book.upsert` e `book.delete`)
- **Regola critica su `confirm`:** per l'atomicità di `db.transaction`, `confirm` **non deve eseguire `await` al suo interno** (usare query Drizzle sincrone `.run()/.get()/.all()` in `booksService`, pur restando `async confirm(...)` per soddisfare `Promise<{ result }>` in `HitlHandler`).
- **`book.upsert`:** `payloadSchema` TypeBox su `BookUpsertPayload`; `resolveAssets` scarica la copertina fuori transazione; `confirm` fa upsert sincrono per `userId` e lancia `HitlConflictError` (`409`) se `mode === "update"` con `bookId` inesistente/altrui; `cleanup` rimuove eventuali `<bookId>.*` obsoleti dopo il commit.
- **`book.delete`:** `payloadSchema` TypeBox su `BookDeletePayload`; `resolveAssets` inizializza il contenitore `{ coverPath?: string }` per `cleanup`; `confirm` cancella la riga `WHERE id = ? AND user_id = ?` sincrono; `cleanup` elimina il file copertina dal disco dopo il commit.

## Test (`server/src/core/hitl/__tests__/hitl.test.ts` — 9/9 verdi)
- `doppio confirm sulla stessa azione: un solo effetto e seconda risposta identica (idempotenza)`
- `doppio confirm concorrente durante resolveAssets: claim atomico esegue l'handler una sola volta`
- `confirm su azione già rejected -> 409 e reject su azione già confirmed -> 409`
- `batch-confirm con item che fallisce a metà -> rollback completo (409 con failedActionId) e nessuno stato cambia`
- `confirm di un'azione di un altro utente -> 404 senza rivelare esistenza`
- `editedPayload con campo invalido -> 400 VALIDATION; update su bookId inesistente -> 409; handler mancante -> 500`
- `resolveAssets con fetch lento non sta dentro db.transaction: scrittura SQLite concorrente non viene bloccata`
- `deduplica su (chatId, turnId, actionType, bookId) e cleanup alla cancellazione chat`
- `batch-confirm happy path: risolve asset prima della tx, applica tutto atomico, esegue cleanup e resta idempotente`

REPORT: hitl — Motore HITL (claim atomico, sync db.transaction con resolveAssets/cleanup fuori tx, validazione TypeBox, batch-confirm atomico, deduplica e lifecycle) implementato e verificato con 9/9 test HITL (36/36 suite) e typecheck exit 0.
