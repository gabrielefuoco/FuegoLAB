# Mappa 10 — Slave in background: agenti che ne invocano altri (pi e agy)

`wayfinder:map` · aperta 2026-12-17 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `216`–`218`

Nasce dalla prova del 17/12 (uno slave `agy` one-shot che cerca ristoranti con `search_web`) e
dall'idea dell'utente: portare **dentro FuegoLAB** lo stesso meccanismo di pipeline che usiamo qui
con Herdr (`slaves`), sfruttando le primitive del Pi SDK. Ne beneficiano tutti (ricerca, deep dive,
lavori lunghi) e permette di tornare a **API geo semplici** per Viaggi.

## Destination

Un agente **master** può lanciare **slave in background** — sessioni Pi isolate
(`createAgentSession`) o processi **`agy`** — con lo stesso protocollo di `slaves` che usiamo qui
(**brief** → **report** file → `progress`/`note`/`ask`/`done` → `wait`): spawna, il turno può
finire, lo slave continua, e alla fine il Core **risveglia** il master (waits). Nessun profilo da
dichiarare: il brief lo scrive il master (slave pi = un pi intero come il master, senza i tool
degli slave → niente ricorsione; slave agy = il CLI nel sandbox). I report sono file nel
workspace. Con questo, il geo di Viaggi torna semplice: **Maps Demo Key** (senza carta) e i
consigli da uno slave agy.

## Notes

- **Servizio del Core, generico**: gli slave sono un meccanismo del Core che qualunque agente può
  usare — nessuna logica di plugin (niente Viaggi/geo) nel servizio; il plugin dichiara solo chi ha
  i tool slave (tool policy). Vale in generale: le feature essenziali e condivisibili stanno nel
  Core, i plugin restano leggeri e ad hoc.
- **Primitive Pi SDK** (`@earendil-works/pi-coding-agent`): `createAgentSession()` (sessione
  isolata: contesto, modello, tool, compaction), `SessionManager.inMemory()`, `prompt()` che
  risolve a fine run, `steer()`/`followUp()`/`abort()`/`waitForIdle()`,
  `recordModelUsage({ kind: "subagent" })`. C'è l'**esempio ufficiale `subagent`**
  (`examples/extensions/subagent/`): spawna un processo `pi` per sub-agente, agenti da markdown con
  frontmatter, modalità single/parallel/chain, max 8 paralleli e 4 in contemporanea, output JSON,
  usage — un precedente da leggere, non da copiare alla lettera (i nostri slave sono in background).
- **Il protocollo viene da `slaves` (Herdr)**: `slaves spawn --agent pi|agy --name --brief`,
  `ls`, `check`, `wait`, `show`, `answer`, `say`, `release`; worker: `progress`, `note`, `ask`,
  `done`; report in un file; il `done` **risveglia** il master con una riga. Qui i comandi
  diventano **tool del Core** per il master.
- **Cosa c'è già in FuegoLAB**: `waits` + wake (ticket 154), coda turni, sandbox (exec), tool
  policy per-agente (`toolNames`), file/artefatti nel workspace, `recordModelUsage` via telemetria.
- **Prerequisito agy sul server**: CLI `agy` installato sul mate + login dell'abbonamento
  Antigravity (azione dell'utente, quando si arriva a 217). Lo slave agy consuma l'abbonamento,
  non i token del provider di FuegoLAB.
- **Ricaduta sul geo** (mappa 4): con i consigli via slave agy, 213/214 tornano a **Demo Key**, e
  178 il Pianificatore li USA per «dove mangio» → 213, 214, 178.

## Decisions so far

Dal grilling del 17/12:

- [Il nucleo degli slave](tickets/216-slave-nucleo.md) — **chiuso il 2026-12-17** (`f2bca64`, +
  `6976651`): tool del Core (`slave_spawn`, `slave_check`, `slave_wait`, `slave_show`,
  `slave_answer`, `slave_release`), sessione Pi isolata **in background**, protocollo
  brief/report/progress/note/ask/done, risveglio del master via `waits`, limiti, niente ricorsione.
- [Lo slave agy](tickets/217-slave-agy.md) — **chiuso il 2026-12-17** (`52bf77f`): processo
  `agy -p` nel sandbox, stesso protocollo (brief file → report), scelto con `agent: "agy"`;
  prerequisito live: CLI + login sul mate.
- [Un agente che delega: end-to-end e docs](tickets/218-slave-e2e-docs.md) — **chiuso il
  2026-12-17** (`c9237ad`): lo scenario con pi e agy in `e2e.test.ts`, e `docs/spec/11-slaves.md`.
- [Lo schema del report e la sua validazione](tickets/220-slave-schema-report.md) — **promosso dalla
  nebbia il 2026-12-17**: `slave_spawn(..., report: { schema })`, il Core valida il blocco
  strutturato e dice al master cosa manca.
- [`slave_say`: un altro turno a uno slave vivo](tickets/221-slave-say-steer.md) — **promosso dalla
  nebbia il 2026-12-17**: steer sulla stessa sessione (solo pi), con un tetto ai turni extra.
- [La visibilità: gli slave in corso in una superficie](tickets/222-slave-visibilita.md) — **promosso
  dalla nebbia il 2026-12-17**: lista di stato, progress e report.
- [Il contesto ereditato dal master](tickets/223-slave-contesto-ereditato.md) — **promosso dalla
  nebbia il 2026-12-17** con un buco trovato nel codice: lo slave non eredita `instanceId`,
  `chatInstanceId`, `authorId` nel `ToolContext`.

Decisioni prese senza ticket, sempre nel grilling del 17/12:

- **Protocollo `slaves`, asincrono in background** (non il subagente sincrono dell'esempio Pi): il
  master spawna, il turno può finire, `slave_done` lo risveglia.
- **Niente profili né agenti predefiniti da dichiarare**: il master scrive il **brief**; slave pi =
  una sessione Pi come quella del master (stessi tool tranne i tool degli slave → niente
  ricorsione; stesso workspace/sandbox/skill; modello/thinking del master o globale); slave agy =
  il processo `agy -p` nel sandbox; il master sceglie `agent: "pi" | "agy"` nello spawn.
- **I tool degli slave sono tool del Core**, concessi per-agente dalla tool policy (`toolNames`)
  come gli altri: un plugin decide quale agente può delegare.
- **Output leggero: YAML, non JSON** (aggiornato il 17/12: «un yaml è meglio di json» — sono file,
  gli agenti sono flessibili). Il brief può chiedere un blocco finale in YAML; il Core non
  interpreta il contenuto.
- **Effort/thinking al minimo per queste task**: `slave_spawn(…, effort)` (default **low**) → per lo
  slave pi è il `thinkingLevel` della sessione, per agy è `--effort low`. Il master lo alza solo se
  serve.
- **Per «trova posti»: lo slave agy consiglia, il master compila** (aggiornato il 17/12): agy cerca
  con la sua ricerca Google (`--effort low`) e chiude con un blocco **YAML** leggero (nome, voto,
  indirizzo); il Pianificatore legge il blocco e chiama `search_places` (Demo Key) per ogni nome →
  coordinate, `place_id`, orari → propone le tappe. (Uno slave pi può fare lo stesso giro con
  `web_search` + `search_places`: è un'opzione, non il default.)
- **Con gli slave, il geo di Viaggi torna semplice**: Maps Demo Key (senza carta, senza voti) e i
  consigli da uno slave agy (mappa 4: 213, 214, 178).

## Not yet specified

<!-- vuota: la nebbia è stata chiusa il 2026-12-17 (le quattro voci vere sono i ticket 220-223; i limiti li ha fissati il 216) -->

## Out of scope

- **Herdr / `hc` / `slaves` come dipendenza**: FuegoLAB non li usa; il protocollo è nostro.
- **Profili predefiniti degli slave** (agenti markdown con frontmatter): il brief basta.
- **Ricorsione** (uno slave che spawna slave).
- **Scheduler di slave**: li spawna il master in un turno (o una routine).
