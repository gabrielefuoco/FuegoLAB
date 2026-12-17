---
id: 221
title: "Slave: `slave_say` — mandare un altro turno a uno slave vivo (steer)"
label: wayfinder:task
status: open
assignee: null
blocked_by: [216]
milestone: M16
created: 2026-12-17
closed: null
---

## Question

Promosso dalla nebbia della mappa 10 (2026-12-17). In v1 gli slave sono **one-shot**: il master
aspetta il `done` (o l'`ask`), e per un seguito bisogna spawnare uno slave nuovo che riparte da
zero.

- Nuovo tool del master `slave_say(name, testo)`: accoda un **altro turno** sulla **stessa
  sessione** dello slave vivo (contesto conservato: è la stessa sessione Pi in memoria, come fa
  `slave_answer` dopo un `ask`), senza ricreare brief/report.
- Vale per lo slave `pi` (la sessione si riusa); per agy (processo one-shot) → errore chiaro.
- Limiti: si può mandare un `say` solo a uno slave `running`/`waiting_answer` (non finito, non
  rilasciato); cap sul numero di turni extra per run (es. 3) per non farne un ciclo infinito.
- Test con modello finto: spawn → `say` → lo slave riceve il testo nella stessa sessione (2° turno)
  → `done`; `say` a uno slave finito → errore; `say` ad agy → errore.

## Material

- `server/src/core/slaves/**`, in particolare `service.ts` (`pumpPrompts`/`pendingPrompts`),
  `tools.ts` (tool del master), `docs/spec/11-slaves.md`

## Acceptance / Done when

- `slave_say` manda un altro turno a uno slave pi vivo sulla stessa sessione, col limite; doc
  aggiornata; test verdi.

## Risks

- Due turni accodati insieme sullo stesso slave: la coda li serializza già (una sessione alla volta).
