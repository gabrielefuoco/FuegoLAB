---
id: 215
title: "Processi dentro il container con SANDBOX_MODE=agent: il supervisor deve chiudere il comando, non solo il proprio docker exec"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M4
created: 2026-12-16
closed: 2026-12-17
---

## Question

Voce 1 del ticket 159, spostata qui il 2026-12-16 perché **la sua condizione non è scattata**:
il default è `SANDBOX_MODE=single`, dove l'executor chiude il gruppo del comando e quindi il caso
è coperto.

Scatta quando: **si passa a un container per agente** (`SANDBOX_MODE=agent`).

Cosa manca: il supervisor chiude il proprio `docker exec` (gruppo suo), non il comando **dentro**
il container. Serve un verbo in più nel protocollo del supervisor — l'agente esegue `setsid` e
lascia il pid — cioè la divisione che le note del ticket 156 prevedevano.

## Material

- `.scratch/wayfinder/tickets/159-debito-rimasto.md` — la voce originale (chiuso il 2026-12-16)
- `.scratch/wayfinder/tickets/156-*.md` — le note sulla divisione e sull'executor
- `supervisor/` (protocollo e `docker exec`), `sandbox/` (executor), `server/src/core/sandbox/`
- `shared/src/process.ts` — la chiusura dei gruppi (test POSIX chiusi il 14/12)

## Acceptance / Done when

- Con `SANDBOX_MODE=agent`, un comando dell'agente che lascia un processo figlio viene chiuso dal
  supervisor alla fine del turno (test che lo dimostra: il pid non sopravvive).
- `bun run typecheck && bun test` verdi.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `1b0537d`): con `SANDBOX_MODE=agent` il comando gira in un
gruppo proprio dentro il container (`setsid` + pidfile + evento NDJSON `pid`), nuovo verbo firmato
`/kill` nel protocollo del supervisor (SIGTERM → 250 ms → SIGKILL), chiusura interna dal supervisor
appena l'exec esce (o in abort, o allo shutdown); client vecchi compatibili (ignorano l'evento
`pid`). Test puri + POSIX in `supervisor/__tests__/agentExec.test.ts` (i POSIX sono `skip` su
Windows: da eseguire su Linux/mate). `bun run typecheck && bun test` verdi (1000 pass, 8 skip).

## Risks

- Tocca il protocollo supervisor ↔ sandbox: i client vecchi devono continuare a funzionare (o la
  versione cresce insieme).
- Se la condizione non scatta mai (si resta su `single`), il ticket resta chiuso nella nebbia: è
  debito, non un piano.
