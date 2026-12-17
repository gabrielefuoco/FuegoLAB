---
id: 180
title: "Condivisione end-to-end: due membri sullo stesso viaggio, isolamento e gate"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [173, 174, 175, 176, 178, 179]
milestone: M7
created: 2026-12-16
closed: 2026-12-17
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

## Resolution

Risolto il 2026-12-17 (slave pi, commit `ce00234`): scenario 1–6 offline in `server/src/core/instances/__tests__/sharingE2E.test.ts` (rotte vere Core + plugin Viaggi, `FakeAgentSession` che chiama `generate_full_itinerary`: A crea «Cracovia con Marco», aggiunge B, chat condivisa con `author` per bolla, A chiede una tappa → proposta HITL → B conferma con `proposedBy A`/`decidedBy B`, tappa/documento/file visibili a entrambi, B 403 su cancellazione/rimozione, C 404 su ~35 rotte e sugli id indovinati, A toglie B → per B spariscono istanza/chat/giorni/tappe/documenti/file) + script `scripts/e2e-sharing.sh` con server finto (`server/scripts/e2e-sharing-fake-server.ts`): **E2E SHARING PASS**. Buco di contratto chiuso: un plugin nuovo ora dichiara `defaultInstanceName` in `defineBackendApp` (registrata per-db in `createCore`, usata da `ensureDefaultInstance`/`createInstanceResolver`), niente lista hardcoded. Nuovo **`bun run gate:instance`** (`scripts/gate-instance.ts` + fixture): plugin nuovo con `defaultInstanceName` e `instanceId` senza toccare `server/src/core`/`web/src/core`; `gate:fourth-app` verde. Docs: `docs/spec/08-plugins.md` §«Istanze, membri e instanceId» + README (mappa, comandi, test/e2e). Su master `bun run typecheck && bun test` verdi (1605 pass, 8 skip).
