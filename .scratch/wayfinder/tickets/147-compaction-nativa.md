---
id: 147
title: "Compaction nativa di Pi: auto su soglia/overflow e comando /compact"
label: wayfinder:task
status: open
assignee: null
blocked_by: [150]
milestone: H2
created: 2026-12-11
closed: null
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
