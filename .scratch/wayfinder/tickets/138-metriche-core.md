---
id: 138
title: "Metriche del Core e GET /api/metrics"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [131]
milestone: H3
created: 2026-12-11
closed: 2026-12-11
---

## Question

Oggi c'è solo un log JSON per richiesta con `requestId`. Non si sa: quanti turni al minuto, la
latenza p95, i token per turno, il tasso di errore per tool, la profondità massima della coda
SSE, l'RSS del processo. Quando il container sul mate rallenta, l'unica fonte è `docker logs`.

## Material

- Review senior: [Q18 — Osservabilità e test per un'app LLM](../../../docs/reviews/senior-2026-12-11/Q18-osservabilita-e-test-per-un-app-llm.txt) §1 (`MetricsRegistry`, `CoreMetricsSnapshot`, `/api/metrics`)
- `server/src/core/http/logger.ts`, `server/src/core/chat/routes.ts`,
  `server/src/core/pi/sessionHost.ts`
- Ticket *Backpressure SSE, I/O non bloccante e tetto ai turni concorrenti* (stats del
  writer), ticket *createCore(config)* (dove registrare le metriche)

## Acceptance / Done when

- `MetricsRegistry` in memoria con: turni (started/completed/aborted/failed/timedOut,
  perMinuteLast5m, latenza p50/p95/max, token per turno), tool (calls/errors/byTool), SSE
  (activeStreams, maxQueueDepth, coalesced, dropped, errorCodes), turni attivi
  (active/max, RSS del processo);
- `GET /api/metrics` protetto (sessione admin o token con scope dedicato), JSON conforme a
  `CoreMetricsSnapshot`;
- i punti di raccolta sono espliciti: inizio/fine turno, `tool_execution_end`, apertura/chiusura
  stream, errori SSE, snapshot dei turni attivi;
- test: un turno completato incrementa i contatori giusti; un timeout incrementa `timedOut`; un
  tool in errore incrementa `byTool[name].errors`; `/api/metrics` senza credenziali → 401.

## Risks

- Le metriche in memoria si perdono al riavvio: va detto, non è un sistema di storico.
- Il calcolo dei percentili non deve allocare su ogni richiesta: campioni circolari, come nel
  codice del senior.
- Non loggare contenuti di messaggi: solo contatori.

## Resolution

Commit `158bf65`, integrato il 2026-12-11. `MetricsRegistry` in memoria (ring-buffer 500, nessuna
allocazione per campione) con turni/latenza/token, tool `byTool`, SSE (stream, coda, coalescing,
drop, errori), turni attivi e RSS; `GET /api/metrics` dentro il router protetto (401 senza
credenziali); registro creato in `createCore` e iniettato, niente singleton. +7 test.
Limite dichiarato: in memoria, si azzera al riavvio.
