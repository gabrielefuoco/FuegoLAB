---
id: 004
title: "Definizione di «fatto» del primo ciclo"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: —
created: 2026-12-08
closed: 2026-12-08
---

## Question

Cosa consegna il primo ciclo: slice verticale usabile dal telefono, parità completa col PDF, o solo
backend?

## Resolution

**Prima solo backend + API testate.** La UI React è il ciclo successivo (M1).

Conseguenze:

- M0 esce quando: login funziona via HTTP, un messaggio produce streaming SSE con i 4 tool, una card
  HITL si conferma e scrive su `books`, e `bun test` dimostra **isolamento per utente** (l'utente A non
  legge la libreria di B), **protocollo SSE** (sequenza degli eventi) e **commit HITL** (idempotenza,
  transazione, doppio tap).
- «API testate» è una definizione da fissare prima di scrivere i test, non dopo: vedi
  [Strategia di test e verifica](012-strategia-di-test.md).
- la PWA non si tocca in M0, ma il contratto SSE/HITL sì: è quello che la UI consumerà, e cambiarlo
  dopo costa il doppio.
- il deploy sul mate è dentro M0: un backend che gira solo in locale non è verificato.
