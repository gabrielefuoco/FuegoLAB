---
id: 131
title: "Backpressure SSE, I/O non bloccante e tetto ai turni concorrenti"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

Con la decisione *Capacità e saturazione* non c'è più un pool di sessioni da budgetare: la RAM è
proporzionale ai **turni attivi**. Restano però tre problemi reali:

1. `writeQueue` nelle rotte SSE è una catena di Promise **illimitata**: un client lento fa
   crescere la memoria senza che nulla lo dica; `void emit()` non attende nessuno;
2. `validateJsonlFile` legge e parsa l'**intero** JSONL a ogni apertura sessione, e senza pool
   succede a ogni turno;
3. `workspaceUsage` cammina fino a 20k nodi **sincronamente** sul thread che serve SSE e
   transazioni.

In più, senza pool serve un tetto esplicito ai turni simultanei: oltre il tetto il turno nasce
`failed` con `PROVIDER_BUSY` e il messaggio compare in chat (decisione del ticket 142).

## Material

- Review senior: Q9 (`BoundedSseWriter` con coalescing, `validateJsonlFile` head+tail,
  `workspaceUsage` async). La parte `PoolMemoryBudget` / `503` **non si applica**: niente pool.
- `server/src/core/chat/routes.ts` (`writeQueue`, `emit`), `server/src/core/pi/sessionHost.ts`,
  `server/src/core/workspace/usage.ts`, `server/src/core/sandbox/exec.ts`
- Ticket *Capacità e saturazione* (decisione), ticket *Turni durevoli* (stati del turno),
  ticket *Metriche del Core*

## Acceptance / Done when

- `BoundedSseWriter`: coda limitata, coalescing dei `text_delta`, drop dei `thinking_delta`
  quando la coda è piena, **mai** drop di `turn_end` / `error` / `hitl_proposed` /
  `attachment_delivered`; statistiche esposte (`maxObservedQueueDepth`, `coalescedTextDeltas`,
  `droppedThinkingDeltas`);
- `validateJsonlFile` valida header + ultime 2 righe con lettura di testa/coda (64 KB) invece di
  `readFileSync` completo;
- `workspaceUsage` asincrono (`fs.promises`) con yield ogni ~200 nodi; nessuna scansione
  sincrona sul percorso di una richiesta;
- **tetto ai turni concorrenti** configurabile (default 4): oltre il tetto `POST /messages`
  crea il turno `failed` con `error_code = PROVIDER_BUSY`, persiste il messaggio utente ed emette
  `error { code: "PROVIDER_BUSY", message }` + `turn_end { aborted: true }`; la UI lo mostra in
  chat, non come toast;
- test: client lento (1 chunk/s) non supera il limite di coda; turno lungo senza bloccare
  l'heartbeat; JSONL da 50 MB aperto in < 100 ms; workspace con 20k file non congela un
  `POST /messages` concorrente; quinto turno simultaneo → `failed` con `PROVIDER_BUSY` e messaggio
  visibile.

## Risks

- Il coalescing dei delta cambia la granularità degli eventi, non il reducer: il testo finale
  deve restare identico (test).
- Il tetto ai turni è globale: un turno bloccato per 90 s occupa uno slot; va misurato con
  l'uso reale, non scelto a caso.
- `Bun.sleep(0)` non è un vero yield su I/O: se serve, usare `fs.promises`.
- Il turno `failed` per saturazione deve comunque liberare lo slot in `finally`.

## Resolution

Implementato su `activity/h-backpressure-mxj52tlh` (ticket 131, la parte `PoolMemoryBudget`/`503` non si
applica: niente pool, ticket 150).

- **`BoundedSseWriter`** (`server/src/core/chat/sseWriter.ts`): coda di 64 slot per turno (configurabile),
  coalescing dei `text_delta` (anche attraverso thinking droppabili quando la coda è piena), drop di
  heartbeat e `thinking_*` sotto pressione, **mai** drop di `turn_start`, `steer_queued`, `tool_start/end`,
  `hitl_proposed`, `attachment_delivered`, `turn_end`, `error`. Statistiche: `maxObservedQueueDepth`,
  `coalescedTextDeltas`, `droppedThinkingDeltas`, `droppedThinkingEvents`, `droppedHeartbeats`,
  `overflowedQueue`. `drain()` prima di chiudere la risposta; `markClosed()` su abort.
- **`validateJsonlFile`**: solo testa (64 KB) + coda (64 KB, ultime due righe), con `openSync`/`readSync`
  e chiusura garantita. 50 MB validati in ~14 ms (prima: 85 ms e +53 MB di heap sul file intero).
- **`workspaceUsage`**: `async`, `fs.promises`, yield ogni ~200 nodi. 20 000 nodi in ~185 ms con un gap
  massimo dell'event loop di ~8 ms.
- **Tetto ai turni**: `MAX_CONCURRENT_TURNS` (default 4) su `PiSessionHost.openSession` (prenotazione
  sincrona, nessun await fra controllo e `set`). Oltre il tetto `POST /messages` persiste il messaggio
  utente e risponde `error { code: "PROVIDER_BUSY" }` + `turn_end { aborted: true }`: niente 503, niente
  toast, il messaggio compare in chat (decisione del ticket 142).
- Test: `server/src/core/chat/__tests__/backpressure.test.ts`, `.../pi/__tests__/jsonlHeadTail.test.ts`,
  `.../workspace/__tests__/usage.test.ts` (+2 test esistenti aggiornati alla granularità coalesced).

Residuo: `SessionManager.open` dell'SDK riapre e parsa tutto il JSONL (~825 ms su 50 MB). Non è
`validateJsonlFile`: va affrontato col ticket *Turni durevoli*. Metriche (`turns.active`/`turns.max`)
restano al ticket 138.

## Resolution

Commit `a1bc78e`, integrato il 2026-12-11. `BoundedSseWriter` (coda 64, coalescing text, drop thinking, mai drop critici), `validateJsonlFile` head/tail (50 MB: 85→13,6 ms), `workspaceUsage` async (gap event loop < 8 ms su 20k file), tetto 4 turni con `PROVIDER_BUSY` via SSE e messaggio utente persistito. +16 test; fixture golden rigenerate per il coalescing.
