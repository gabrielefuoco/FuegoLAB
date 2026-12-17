---
id: 217
title: "Lo slave agy: processo `agy -p` nel sandbox, stesso protocollo (brief file → report)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [216]
milestone: M16
created: 2026-12-17
closed: 2026-12-17
---

## Question

Deciso nel grilling del 17/12 (mappa 10): oltre allo slave pi (216), il master può chiedere uno
slave **agy** — il CLI Antigravity — con lo stesso protocollo (brief → report → done).

- **`slave_spawn(name, brief, agent: "agy", effort?)`**: il Core scrive il brief in un file e lancia
  **`agy -p "<brief file>"`** nel sandbox (come fa oggi `slaves` con `hc`), in background.
  **`--effort`** passato ad agy: default **low** (valori: none|low|medium|high|xhigh|max) — per queste
  task non serve alto.
- **Il protocollo dello slave agy**: legge il brief, lavora con i suoi strumenti (`search_web`,
  comandi, file), scrive il **report** nel file indicato e termina (`MAPS_OK`/`DONE` come marker,
  oppure il worker chiama il comando del protocollo del Core); il Core lo intercetta e **risveglia**
  il master come in 216. Niente `ask` interattivo in v1 (gli slave sono one-shot): se lo slave ha
  un dubbio, lo scrive nel report.
- **Prerequisito (azione utente, quando si arriva qui)**: CLI `agy` installato sul mate + login
  dell'abbonamento Antigravity — lo slave agy consuma **l'abbonamento**, non i token del provider di
  FuegoLAB. Se `agy` manca: errore chiaro e lo spawn fallisce.
- **Limiti**: timeout, cap dell'output, paralleli (gli stessi di 216).
- Test: il wrapper con un finto `agy` (script che scrive un report e termina): brief file, spawn,
  report letto, wake del master, timeout.

## Material

- `C:/Users/gabri/AppData/Local/agy/bin/agy` — il CLI (qui); `agy --help` (`-p` print, `--model`,
  `--effort`, `--print-timeout`, `--dangerously-skip-permissions` come lo usa `slaves`)
- `C:/Users/gabri/AppData/Local/Programs/herdr-core/hc` + `slaves spawn --agent agy --one-shot ...`
  — il precedente di come viene lanciato qui
- `server/src/core/sandbox/` — l'exec nel sandbox; `server/src/core/process/`
- `tickets/216` (nucleo), `tickets/212` (pi-web-access: il tool web del Core per gli agenti pi)
- Il test del 17/12: uno slave agy one-shot ha risposto con 5 ristoranti, voti e indirizzi usando
  `search_web` (nessun accesso a Places API) — il report è nel log Herdr di `test-maps`

## Acceptance / Done when

- Un master spawna uno slave agy, in background, e ne riceve il report con lo stesso flusso dello
  slave pi; se `agy` non c'è o fallisce, errore chiaro.
- Timeout e cap applicati; nessun token del provider consumato (solo abbonamento).
- `bun run typecheck && bun test` verdi (con finto `agy`).

## Risks

- agy vive in un altro ecosistema (antigravity.exe, auth dell'utente): va tenuto ai margini — il
  Core conosce solo «processo + brief + report».
- L'installazione sul mate + login e' un prerequisito dell'utente: finche' non c'e', lo slave agy
  resta un'opzione locale (qui sulla macchina di sviluppo).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `52bf77f`): `slave_spawn(..., agent: "agy", effort?)` scrive
il brief in `slaves/<runId>.brief.md` e lancia `agy --dangerously-skip-permissions --effort <e> -p
<bootstrap>` nel workspace (processo in gruppo proprio); effort default **low**
(none|low|medium|high|xhigh|max); protocollo identico a 216 (report `slaves/<runId>.md` + riga
`REPORT: succeeded|failed - sintesi`, risveglio del master via waits/chat_queue; senza report →
`failed` con l'output catturato); `agy` mancante o non avviato → errore chiaro allo spawn; timeout
10 min con chiusura del gruppo, cap output 64 KB, cap report 50 KB, 4 paralleli condivisi pi+agy;
`release`/`disposeAll` chiudono il processo; nessuna riga `[model]` (consuma l'abbonamento). 10 test
con finto agy. Da verificare live sul mate: CLI `agy` + login Antigravity.
`bun run typecheck && bun test` verdi su master (1075 pass, 8 skip).
