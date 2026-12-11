---
id: 147
title: "Compaction nativa di Pi: auto su soglia/overflow e comando /compact"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [150]
milestone: H2
created: 2026-12-11
closed: 2026-12-11
---

## Question

Oggi la sessione viene creata con `session.setAutoCompactionEnabled(false)`: il contesto cresce
finché il provider non rifiuta, e non c'è modo di compattarlo a mano. L'utente vuole il
comportamento **nativo di Pi**: compaction automatica quando il contesto arriva al limite
(soglia con `reserveTokens`, overflow con retry) e il comando `/compact [istruzioni]`.

Il SDK 1.8.0 lo supporta: `setAutoCompactionEnabled(true)`, `session.compact(customInstructions?)`,
eventi `compaction_start { reason: manual|threshold|overflow }` e
`compaction_end { reason, result, aborted, willRetry, errorMessage? }`, con
`CompactionResult { tokensBefore, estimatedTokensAfter?, summary, usage? }`.

## Material

- SDK installato: `server/node_modules/@earendil-works/pi-coding-agent/dist/core/agent-session.d.ts`
  (eventi e `compact()`), `docs/compaction.md` (soglia, `reserveTokens` 16k, `/compact`)
- `server/src/core/pi/sessionHost.ts` (`setAutoCompactionEnabled(false)`),
  `server/src/core/chat/routes.ts` (subscribe eventi, `runTurn`, timeout 90 s),
  `shared/src/sse.ts`
- Decisione: ticket *Capacità e saturazione* (compaction nativa, niente pool)

## Acceptance / Done when

- `setAutoCompactionEnabled(false)` rimosso; un test asserisce `session.autoCompactionEnabled === true`
  sul factory reale (contract test) e sul fake;
- gli eventi `compaction_start` / `compaction_end` sono mappati in SSE:
  `compaction_start { reason }` e `compaction_end { reason, tokensBefore, tokensAfter, aborted, errorMessage? }`;
  la UI mostra un divisore "Contesto compattato: X → Y token" (e uno stato "compattazione…"
  durante l'evento);
- `/compact [istruzioni]` in `POST /messages` viene intercettato prima di creare un turno normale:
  apre la sessione dal JSONL, chiama `session.compact(istruzioni)`, emette gli eventi e chiude lo
  stream; non crea messaggi utente/assistente (il divisore è l'unica traccia visibile, e non
  sopravvive al reload: la compaction vera è nel JSONL di Pi);
- **il timeout del turno non uccide la compaction**: alla ricezione di `compaction_start` il timer
  dei 90 s viene sospeso e riarmato a `compaction_end` (una compaction può superare i 90 s);
- se la compaction automatica avviene dentro un turno, il turno prosegue e `turn_end` arriva
  normalmente; `willRetry` (overflow) non deve produrre due `turn_end`;
- errori: `compaction_end` con `errorMessage` → evento `error { code: "COMPACTION_FAILED" }` e il
  turno resta utilizzabile;
- test: fake session che emette `compaction_start/end`; `/compact` con e senza istruzioni; timer
  sospeso durante la compaction; reducer/UI che non perde testo.

## Risks

- La compaction è una chiamata LLM in più: costa token e latenza, e con `/compact` manuale
  l'utente può farla partire senza motivo.
- `reserveTokens` (16k) è tarato su modelli grandi: con un contesto piccolo la soglia va
  verificata sul modello reale.
- Il riassunto può perdere dettagli: è il comportamento nativo richiesto, ma va detto all'utente
  che il contesto viene riassunto, non solo troncato.
- `compact()` abortisce l'operazione in corso: non va chiamato mentre un turno è attivo (il
  comando `/compact` deve rispondere 409 se la chat è busy).

## Resolution

Implementato il 2026-12-11. `setAutoCompactionEnabled(false)` rimosso; l'auto-compaction si attiva in
`createSessionForTurn` (quindi anche per un `sessionFactory` custom) e un test la asserisce sul fake,
più un check sul contratto dell'SDK in `server/scripts/contract.ts`.

- **Eventi**: `compaction_start { reason }` e `compaction_end { reason, tokensBefore, tokensAfter,
  aborted, willRetry?, errorMessage? }` in `SseEvent` e in `SSE_EVENT_MAP`; `BoundedSseWriter` li
tratta come critici (test dedicato a coda piena). `compaction_end` con `errorMessage` emette anche
`error { code: "COMPACTION_FAILED" }`; `willRetry` non produce un secondo `turn_end` (il turno ha un
solo `turn_end`, verificato nel golden `compaction-mid-turn`).
- **UI**: nuova `StreamPart` `compaction` + `CompactionDivider` — «Compattazione del contesto…»
  durante la chiamata, «Contesto compattato: X → Y token» alla fine, «Compattazione non riuscita» con
  errore. Il testo prima e dopo il divisore resta intatto (`buildGroups` chiude i passi aperti).
- **`/compact [istruzioni]`** in `POST /messages`: 409 `CHAT_BUSY` se la chat è occupata, 400
  `VALIDATION` con allegati; apre la sessione dal JSONL, chiama `session.compact(istruzioni)`, emette
  gli eventi e chiude lo stream. Nessun messaggio utente/assistente: il divisore è solo live e non
  sopravvive al reload, mentre la compaction resta nel JSONL di Pi. Una compaction avvenuta dentro un
  turno è invece persistita nelle `parts` dell'assistente (sanitize aggiornato) e torna al reload.
- **Timeout**: `runTurn` sospende il timer dei 90 s su `compaction_start` e lo riarma pieno su
  `compaction_end`; due test con un fake che emette gli eventi (sospensione e riarmo).

Verifica: `bun run typecheck`, `bun test` (426 pass, 2 skip noti), `bun run build:web`.

## Resolution

Commit `d089a52`, integrato il 2026-12-11 (merge `9ba814d`). `setAutoCompactionEnabled(true)` nel
host (vale anche per i fake), eventi `compaction_start/end` in `SseEvent` + `SSE_EVENT_MAP` e
critici nel writer, `StreamPart` `compaction` e divisore in chat, `/compact [istruzioni]` con 409
se busy e nessun messaggio utente/assistente, timer del turno sospeso durante la compaction e
riarmato col budget pieno. +12 test (fake, rotte, golden `compaction-mid-turn`, property).
