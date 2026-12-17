---
id: 218
title: "Un agente che delega: prova end-to-end (pi + agy) e documentazione del protocollo slaves"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [216, 217]
milestone: M16
created: 2026-12-17
closed: 2026-12-17
---

## Question

La prova che il giro degli slave regge, con un agente finto e senza rete (come `scripts/e2e.sh`), più
la documentazione.

Scenario:
1. Un **master** (agente finto) chiama `slave_spawn(name="ricerca", brief="…", agent="pi")`; il
   turno del master si chiude.
2. Lo slave pi (modello finto) legge il brief, scrive `slaves/<runId>.md`, manda `slave_progress`,
   poi `slave_done(outcome="succeeded", body="…")`.
3. Il Core **risveglia** il master: `slave_check` riceve la riga del `done`, `slave_show` dà il
   report.
4. Secondo giro con `agent="agy"` (finto `agy`): stesso flusso, report letto.
5. Limiti: il quinto slave in parallelo viene rifiutato con errore chiaro; un report oltre il cap è
   troncato con nota; uno slave non può spawnare slave.
6. Un `slave_ask` accoda una domanda e il master risponde con `slave_answer` (lo slave riprende).

Più: documentazione (README + `docs/spec/`) — il protocollo slaves del Core (tool, file, risveglio),
i prerequisiti di agy sul server, e come lo usano i plugin (tool policy).

## Material

- `scripts/e2e.sh`, `server/scripts/e2e-fake-server.ts`
- `tickets/216`, `tickets/217`
- `README.md`, `docs/spec/08-plugins.md` (tool policy), `docs/spec/`

## Acceptance / Done when

- Lo scenario 1–6 passa in un test/script automatico.
- La documentazione descrive il protocollo slave del Core; `bun run typecheck && bun test` verdi.

## Risks

- 218 arriva dopo due ticket: se qualcosa è cambiato in corsa si aggiorna lo scenario, non lo si
  forza.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `c9237ad`): scenario 1–6 offline in
`server/src/core/slaves/__tests__/e2e.test.ts` (turno headless reale col master finto: spawn pi →
brief/report/progress/done → risveglio via waits/coda → `slave_check`/`slave_show`; giro `agy` con
finto agy; 5° slave rifiutato; cap report troncato; niente ricorsione; `slave_ask` →
`slave_answer` → riprende e chiude) + documentazione: nuovo `docs/spec/11-slaves.md` (protocollo,
tool, file, risveglio, limiti, prerequisiti agy sul server, tool policy `policy.slaveTools`) e
README aggiornato.
