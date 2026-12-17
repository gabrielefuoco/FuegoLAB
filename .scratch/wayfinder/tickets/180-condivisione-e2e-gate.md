---
id: 180
title: "Condivisione end-to-end: due membri sullo stesso viaggio, isolamento e gate"
label: wayfinder:task
status: open
assignee: slave-180
blocked_by: [173, 174, 175, 176, 178, 179]
milestone: M7
created: 2026-12-16
closed: null
---

## Question

La prova che il modello regge: **due persone, un viaggio, un agente, gli stessi dati**. Un test
end-to-end (e uno script `scripts/e2e-*.sh` sul modello di `scripts/e2e.sh`) che percorre la
storia intera, più il gate di estensibilità aggiornato.

Scenario:
1. A (utente registrato) crea l'istanza «Cracovia con Marco» dall'app Viaggi (Pianificatore).
2. A aggiunge B fra i membri (utente già registrato). B vede l'istanza nel rail.
3. A e B scrivono nella stessa chat: ognuno vede le proprie bolle a dx e quelle dell'altro a sx
   con nome e avatar.
4. A chiede «aggiungi una tappa a Roma»: il Pianificatore propone, **B conferma**, la tappa è
   visibile a entrambi (con «proposto da A · confermato da B»).
5. B non può cancellare l'istanza né togliere A (403/404); C (terzo utente) non vede nulla e non
   può chiamare le rotte indovinando gli id (404).
6. A toglie B: B non vede più l'istanza né i dati (finita la vista, finiti i file).

Più: `bun run gate:fourth-app` verde dopo le modifiche al Core (istanza), e un `bun run gate:*`
che dimostri che un plugin nuovo dichiara il default d'istanza e usa `instanceId` senza toccare
`server/src/core/` e `web/src/core/` (a parte i registry generati). Documentare il modello a
istanze in `docs/spec/08-plugins.md` e nel README (mappa del repository).

## Material

- `scripts/e2e.sh`, `server/scripts/e2e-fake-server.ts`
- `scripts/gate-fourth-app.ts`, `scripts/fixtures/fourth-app/`
- `docs/spec/08-plugins.md`, `README.md`
- `tickets/170`–`179` di questa mappa

## Acceptance / Done when

- Lo scenario 1–6 passa tutto, in test automatico (senza chiavi LLM: con il finto agente/le
  fixture come per `e2e.sh`).
- `gate:fourth-app` e i test verdi; la documentazione del plugin descrive istanza, membri,
  `instanceId` e l'istanza di default.

## Risks

- 180 arriva dopo sei ticket: alcuni nomi/rotte saranno cambiati in corsa — aggiornare lo
  scenario, non forzarlo.
- Se il gate del quarto plugin non regge l'aggiunta di `instanceId`, il problema è nel contratto
  (171/172), non nel gate.
