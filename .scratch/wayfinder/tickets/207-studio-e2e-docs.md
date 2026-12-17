---
id: 207
title: "Studio end-to-end: fonte caricata → lezione con frontmatter → superficie che raggruppa e filtra → selezione in chat; e i docs"
label: wayfinder:task
status: open
assignee: slave-207
blocked_by: [203, 204, 205, 206]
milestone: M13
created: 2026-12-16
closed: null
---

## Question

La prova che il giro di Studio regge in una storia sola, con l'agente finto e senza chiavi LLM
(come `scripts/e2e.sh`), più la documentazione.

Scenario:
1. Si crea l'istanza Studio (o quella di default «Studio») e si carica una fonte nel workspace (un
   `.txt`; un `.pdf` convertito col finto `pdftotext`).
2. L'Insegnante (agente finto) legge la fonte, scrive `studio/<materia>/01-argomento.md` col
   frontmatter e lo registra con `save_artifact`.
3. L'artefatto compare nella superficie Artefatti: raggruppato sotto la cartella, con titolo/data/
   tag/ordine presi dal frontmatter; il filtro per tag e l'ordine per `order` funzionano.
4. Selezione di un pezzo della lezione → «chiedi all'agente» → la chat si apre col messaggio
   precompilato con la citazione e il contesto.
5. La skill `artefatti` (condivisa) e la skill dell'Insegnante sono scoperte nel prompt (nome +
   descrizione) e lette solo su richiesta.
6. Il corpus code-teacher importato (206) si legge reso: callout, tabella, mermaid, formula.

Più: aggiornare il `README.md` (l'app Studio, le skill, come si carica una fonte, la convenzione
degli artefatti) e `docs/spec/08-plugins.md` (plugin minimale senza tabelle/pannello, skill seminata).

## Material

- `scripts/e2e.sh`, `server/scripts/e2e-fake-server.ts`
- `tickets/202`–`206`
- `README.md`, `docs/spec/08-plugins.md`

## Acceptance / Done when

- Lo scenario 1–6 passa in un test/script automatico.
- La documentazione descrive Studio, la skill condivisa sugli artefatti (cartelle + frontmatter) e
  come si carica una fonte; `bun run typecheck && bun test` verdi.

## Risks

- 207 arriva dopo cinque ticket: se qualcosa è cambiato in corsa si aggiorna lo scenario, non lo si
  forza.
