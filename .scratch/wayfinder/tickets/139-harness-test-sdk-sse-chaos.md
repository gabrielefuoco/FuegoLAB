---
id: 139
title: "Harness di test: contract Pi SDK, golden SSE, property-based reducer, chaos"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [132]
milestone: H3
created: 2026-12-11
closed: 2026-12-11
---

## Question

I 244 test usano `FakeAgentSession`: dimostrano la nostra logica, non il contratto dell'SDK.
L'unico test reale (`bun run smoke`) è fuori dalla suite e manuale. Manca un modo per accorgersi
che un evento SDK cambia forma, che il protocollo SSE perde pezzi, o che un reducer si rompe su
una sequenza che non abbiamo immaginato.

## Material

- Review senior: [Q18 — Osservabilità e test per un'app LLM](../../../docs/reviews/senior-2026-12-11/Q18-osservabilita-e-test-per-un-app-llm.txt) §2 (contract test v1.8.0, golden transcript, property-based reducer, 3 test
  di caos)
- `server/src/core/pi/fakeSession.ts`, `server/src/core/testing/*`, `server/scripts/smoke.ts`,
  `shared/src/sse.ts`, `server/src/core/__tests__/invariants.test.ts`
- Ticket *createCore(config)* (per i test di caos con due core), ticket *Turni durevoli*

## Acceptance / Done when

- **contract test** contro `@earendil-works/pi-coding-agent@1.8.0`: tool attivi esatti,
  `agent_settled` come fine turno, `getContextUsage().tokens`, `abort()` che risolve; gira
  **solo** con chiave API (`bun run test:contract`), non nella suite offline;
- **golden transcript**: una sequenza di eventi SDK (fixture) → sequenza SSE attesa + righe DB
  attese, confronto esatto; aggiungere un caso per `attachment_delivered`, `hitl_proposed`,
  `error`, `turn_end` con abort;
- **property-based** sul reducer: sequenze casuali di `SseEvent` non devono mai produrre
  `StreamPart` con testo perso, tool `running` a fine turno, o thinking duplicato;
- **chaos**: (1) disconnessione a metà stream con messaggio completo al refetch; (2) crash/
  restart con `chat_turns` orfano chiuso da `recoverOrphanedTurns()`; (3) timeout provider muto
  con `error TURN_TIMEOUT` + `turn_end` + `isBusy=false` + metrica;
- tutto dentro `bun test` offline (tranne il contract), < 10 s aggiunti alla suite.

## Risks

- Il golden test è rigido: ogni cambio di protocollo richiede di aggiornare la fixture, ed è
  voluto. Va documentato come si rigenera.
- Il property-based test può essere flaky se genera stati impossibili: restringere il dominio
  agli eventi validi per fase.
- Il contract test richiede rete e chiave: non deve mai girare in CI senza segreti.

## Resolution

Commit `4e3edc4`, integrato il 2026-12-11. **18 test nuovi + 2 skip**, suite offline 322 pass in
~13 s. Contract test Pi SDK 1.8.0 in `server/scripts/contract.ts` (`bun run test:contract`,
gated dalla chiave: 5/5 con chiave, exit 0 "skipped" senza); 5 golden transcript SSE con
confronto esatto e rigenerazione `GOLDEN_UPDATE=1`; property-based sul reducer (6 seed × 60
sequenze, invarianti su testo/tool/thinking e idempotenza di `finalizeStreamParts`); caos
disconnessione (detach, refetch completo) e timeout (parziale + `turn_end` + chat riusabile).
P4 chiuso: `SSE_EVENT_MAP` + `isKnownSseEvent` in `shared/src/sse.ts`, parser client esaustivo.
Skip motivati: restart con `chat_turns` (ticket 123) e `error TURN_TIMEOUT` (ticket 125).
