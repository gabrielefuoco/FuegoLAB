---
id: 216
title: "Slave in background: il nucleo — spawn, protocollo (brief/report/done), risveglio del master"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M16
created: 2026-12-17
closed: 2026-12-17
---

## Question

Deciso nel grilling del 17/12 (mappa 10): un agente **master** può lanciare **slave in background**
con lo stesso protocollo di `slaves` (Herdr) che usiamo qui, ma implementato nel Core con le
primitive del Pi SDK. Il **pi** per primo (lo **agy** è in 217).

**Servizio del Core, generico e riusabile**: gli slave sono un servizio del Core che qualunque
agente (di qualunque plugin) può usare; il modulo non contiene **nulla di specifico di un plugin**
(né Viaggi né geo né YAML di dominio). Il plugin dichiara solo **chi** può usarlo (tool policy,
`toolNames`). Stesso principio per ogni meccanismo: se è essenziale e condivisibile sta nel Core;
il plugin resta leggero e porta solo ciò che è suo.

- **Tool del master** (Core, concessi per-agente dalla tool policy come gli altri):
  `slave_spawn(name, brief, agent:"pi", effort?)`, `slave_check()` (drena la mailbox),
  `slave_wait(name|all, timeout)` (blocca una volta, non un loop), `slave_show(name)`,
  `slave_answer(name, testo)`, `slave_release(name)`.
- **`effort`** (facoltativo, default **low**): è il `thinkingLevel` della sessione slave — per queste
  task non serve alto; il master lo alza solo se serve.
- **Cosa nasce**: una **sessione Pi isolata** (`createAgentSession`: contesto/modello/tool/
  compaction propri, `SessionManager` in memoria) che lavora **in background** — il turno del
  master può chiudersi. Eredita il master: **stessi tool** (tranne i tool degli slave → niente
  ricorsione), stesso workspace/sandbox, le stesse skill; modello/thinking del master (o il
  globale). `recordModelUsage({ kind: "subagent" })` per la contabilità.
- **Il protocollo dello slave**: il Core scrive il **brief** in un file nel workspace e avvia la
  sessione; lo slave scrive il **report** in un file (`slaves/<runId>.md`, il canale del risultato) e
  chiude con `slave_done(outcome, body)`; può mandare `slave_progress`, `slave_note`,
  `slave_ask(question, options)`. Il **`done`** (o l'`ask`) accoda un messaggio e **risveglia** il
  master via `waits`/wake (ticket 154) — mai polling.
- **Output leggero: YAML** nel blocco finale del report (aggiornato il 17/12: «un yaml è meglio di
  json»), non JSON — sono file, gli agenti sono flessibili; il Core non interpreta il contenuto.
  Il master legge il blocco e completa con i suoi tool (es. `search_places` per le coordinate). I
  tool dei plugin sono tra quelli ereditati dal master, quindi disponibili allo slave pi.
- **Limiti**: n. massimo di slave in parallelo (default, es. 4), cap dell'output del report (es.
  50 KB, troncato con nota), niente ricorsione, slave one-shot (niente `say`/steer in v1).
- **Cosa vede l'utente**: lo spawn e l'esito compaiono nel transcript del master (tool summary); il
  report è un file nel workspace; niente superficie dedicata in v1.
- Test: con un modello finto (l'infra di test del Core): spawn → la sessione parte → `done`
  risveglia il master → `slave_show` dà il report; limiti e niente ricorsione verificati.

## Material

- `server/src/core/pi/`, `server/src/core/providers/pi/adapter.ts` — `createAgentSession`,
  `DefaultResourceLoader`, `SessionManager`, `recordModelUsage`
- `server/src/core/waits/` — attese e wake (ticket 154); `server/src/core/provider/queue` — la coda
- `server/src/core/pi/toolPolicy.ts` — `resolveAgentToolPolicy` (i tool slave per-agente)
- `server/src/core/workspace/paths.ts` — dove stanno i file (brief, report)
- `C:/Users/gabri/AppData/Local/pi-node/current/node_modules/@earendil-works/pi-coding-agent/examples/extensions/subagent/` —
  l'esempio ufficiale (sessione per sub-agente, limiti, usage) da leggere come precedente
- `C:/Users/gabri/.agents/skills/subagent-orchestration/SKILL.md` — il protocollo `slaves` che
  stiamo portando (comandi, worker protocol, «`done` wakes the master with one line»)

## Acceptance / Done when

- Un master spawna uno slave pi con un brief; lo slave lavora in background, scrive il report e
  chiude; il master viene risvegliato e `slave_show` gli dà il report (test con modello finto).
- I limiti (paralleli, cap report) sono applicati con errori chiari; uno slave non può spawnare
  slave.
- I tool slave sono nella tool policy: un agente li ha solo se dichiarati.
- Il servizio slave è generico e componibile: nessun riferimento a plugin/dominio nel Core (niente
  Viaggi, niente geo); il formato del report è convenzione del brief, non interpretata dal Core.
- `bun run typecheck && bun test` verdi.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `f2bca64`; incrocio con 170 corretto in `6976651`): servizio
`server/src/core/slaves/**` — tool master `slave_spawn(name, brief, agent?, effort?)`,
`slave_check`, `slave_wait`, `slave_show`, `slave_answer`, `slave_release` (montati solo con
`policy.slaveTools`), tool worker `slave_done/progress/note/ask`; slave = sessione Pi isolata in
background (`PiSessionHost.openSubagentSession`, `SessionManager` in memoria, stessi tool del
master tranne i tool slave, effort = thinkingLevel default low, `recordModelUsage({kind:"subagent"})`);
brief in `slaves/<runId>.brief.md`, report in `slaves/<runId>.md` con cap 50 KB; `done`/`ask`
accodano un messaggio nella chat del master e lo risvegliano via waits + coda durevole
(`wakeWaitWithMessage`); max 4 paralleli; niente ricorsione; YAML = convenzione del brief. 12 test
con modello finto. Su master `bun run typecheck && bun test` verdi (1073 test all'epoca).

## Risks

- Il risveglio passa da `waits`: va verificato che un master in attesa e uno slave che chiude non si
  perdano il messaggio (durabilità della mailbox, come in Herdr).
- Se la sessione slave eredita tutti i tool del master, eredita anche i suoi permessi (scrive nello
  stesso workspace): è voluto, ma va detto.
