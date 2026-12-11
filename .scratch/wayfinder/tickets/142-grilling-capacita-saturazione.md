---
id: 142
title: "Capacità e saturazione: quante sessioni, quale budget, cosa vede l'utente"
label: wayfinder:grilling
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

La decisione *Politica di modelli, sessioni e token* ha fissato **pool LRU 20 sessioni**,
**compaction disattivata** e **timeout 90 s**. Il senior osserva che 20 sessioni con contesto
completo in un container con `mem_limit: 1G` sono un OOM annunciato, e propone un budget
(`maxSessions 12`, `maxTotalContextTokens 600k`, RSS soft 650 MiB, hard 820 MiB) con rifiuto
esplicito `503 PROVIDER_BUSY` + `Retry-After` quando non c'è nulla da sfrattare.

Il punto non è il numero: è **cosa succede all'utente** quando il server è saturo.

## Material

- Review senior: [Q9 — Memoria, contesto e backpressure (P10)](../../../docs/reviews/senior-2026-12-11/Q9-memoria-contesto-e-backpressure-p10.txt) (`PoolMemoryBudget`, `PoolBudgetExceededError` → `503 PROVIDER_BUSY`)
- `server/src/core/pi/sessionHost.ts` (pool, `maxSessions`, `evictIdle`),
  `docker-compose.yml` (`mem_limit: 1G`)
- Decisione passata: *Politica di modelli, sessioni e token* (pool 20, niente compaction)
- Ticket *Budget di memoria del pool, BoundedSseWriter e I/O che non blocca le SSE*

## Le decisioni da prendere

1. Cap sessioni e budget token: si adotta il numero del senior (12 / 600k) o si misura prima
   l'occupazione reale per sessione?
2. Saturazione: `503` immediato con `Retry-After`, coda con attesa breve, o degradazione
   (evict aggressivo anche di sessioni recenti)?
3. Cosa vede l'utente nella PWA quando arriva `PROVIDER_BUSY`: toast con "riprova fra N s",
   blocco del composer, o messaggio in chat?
4. Il timeout di 90 s resta o si adatta (provider lenti, thinking alto)?
5. Compaction: resta disattivata (decisione) o si valuta una summarization quando il contesto
   supera una soglia? Se resta disattivata, il budget token è l'unica difesa e va accettato che
   le chat lunghe vengano rifiutate.

## Acceptance / Done when

In `## Resolution`: i numeri (sessioni, token, RSS soft/hard), il comportamento in saturazione,
il testo/UX dell'errore, e se il pool resta 20 o scende.

## Risks

- Un `503` su una PWA che l'utente usa come app personale è fastidioso: meglio dirlo prima.
- Evictare sessioni recenti per fare spazio peggiora la latenza percepita (ricreazione + skill
  reload).
- Il budget token è una stima: senza misura reale rischia di essere o inutile o troppo severo.

## Resolution

**Niente pool. Una sessione Pi per turno, come il default di Pi. Compaction nativa. Saturazione
= turno fallito con messaggio in chat.**

| Decisione | Scelta |
| --------- | ------ |
| Memoria | nessun pool: `createAgentSession` all'inizio del turno, `dispose()` alla fine (successo, abort, timeout, errore) |
| RAM | proporzionale ai **turni attivi**, non alle chat aperte; 1 turno per chat, timeout 90 s |
| Compaction | quella nativa di Pi: automatica su soglia/overflow, più `/compact [istruzioni]` |
| Saturazione | niente `503` come risposta HTTP: il turno nasce `failed` con `PROVIDER_BUSY` e il messaggio compare **in chat** |
| Numeri del senior (12 / 600k / RSS) | **non adottati**: non c'è un pool da budgetare |

Conseguenze sui ticket:

- **129 (invalidazione sessioni) superato**: senza pool non esiste cache di prompt/skill da
  invalidare; la sessione nasce fresca a ogni turno.
- **131 ridotto**: cadono `PoolMemoryBudget` e il `503`; restano `BoundedSseWriter`, la lettura
  head/tail del JSONL, `workspaceUsage` asincrono e un **tetto ai turni concorrenti** (oltre il
  quale il turno nasce `failed` con `PROVIDER_BUSY`, visibile in chat).
- **123 (turni durevoli)**: il `busy` non è più un pool; serve una mappa dei turni attivi con il
  riferimento alla sessione viva (per `abort` e `steer`).
- **147 (nuovo)**: compaction nativa + `/compact`.
- **138 (metriche)**: `pool` diventa `turns.active` / `turns.max`, niente RSS del pool.

La decisione *Politica di modelli, sessioni e token* resta valida per modello, timeout e
`thinkingLevel`; sono superati solo il pool 20 e la compaction disattivata.
