# Mappa 12 — Fitness v2: due pannelli, nutrizionista chat-first, allenamento

`wayfinder:map` · aperta 2026-12-23 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `226`–`238`, follow-up `239`–`242`

Nasce dal grilling con la persona (22–23 dicembre 2026) e dal prototipo iterato in
`.scratch/proto/fitness-v2.html`. Il plugin Fitness era rimasto alla prima bozza: **un** pannello
per due agenti (4 tab, e dentro Dieta altre 4), il Nutrizionista con i form di scrittura nel
pannello, mai usato con dati veri (in locale `foods`, `fitness_profiles`, `workouts`, `logs` a 0).

## Destination

L'app Fitness è **prima un consulente, poi uno strumento quotidiano** (la consulenza resta sempre
aperta). Due agenti in squadra su un obiettivo — **Coach Palestra** e **Nutrizionista** — che si
leggono a vicenda e condividono il **corpo** (profilo e check-in). Ognuno ha **il suo pannello**,
che segue l'agente attivo:

- **Palestra (Coach)** → `Allenamento · Storico · Metriche · Corpo`
- **Nutrizione (Nutrizionista)** → `Oggi · Piano · Ricette · Corpo`

Il Nutrizionista è **chat-first**: il pannello legge lo stato, la chat scrive (pasti, peso,
profilo, piano) con card HITL; nel pannello solo chip che aprono la chat con la frase pronta.

Il Coach è un **banco di lavoro**: apre su oggi (sessione in corso o quella di oggi con «Avvia»); in
sessione mostra **l'esercizio corrente, grande**, e la serie si registra in **un tap** (prescrizione
precompilata dal motore, RPE a 0,5). Recupero con timer per esercizio; fine sessione con RPE e
nota; se la dimentichi, **dopo 4 ore si chiude da sola**, l'agente stima l'RPE dagli allenamenti
precedenti, lo scrive e lo dice con una **notifica** (niente messaggio in chat).

## Notes

- **Core ↔ plugin**: i meccanismi nuovi sono **del Core** e riusabili — i **moduli** (form in chat
  via OpenUI, `propose_form`) e l'**evento → agente** (battito periodico del plugin, turno senza
  bolla in chat, notifica di tipo `agent`). Il Fitness dichiara solo il suo: rotte, tool, skill,
  pannelli.
- **Il prototipo è la fonte visiva**: `.scratch/proto/fitness-v2.html` (iterazione 5) e gli
  screenshot in `.scratch/proto/fitness-v2/`. Tutto allineato a `DESIGN.md`: token di `tokens.css`
  (Alabastro, tinta 355, scuro Grafite), ruoli D2 (Newsreader / Inter / JetBrains Mono), raggi
  2/4/5/8, righe piatte (D5), `UnderlineTabs` per navigare (D7), `SegmentedControl` per i valori,
  stepper per i numeri, chip per le scelte, un solo accento pieno per schermata (D4).
- **Ancore nel codice**: `plugins/fitness/web/{FitnessApp.tsx,manifest.ts}` e
  `plugins/fitness/web/components/*`; `plugins/fitness/server/{prompts.ts,index.ts}`,
  `server/tools/*`, `server/hitlHandlers.ts`, `server/seed/*`; `web/src/core/layout/{AppWorkspace.tsx,shell.ts}`
  (`activePanel`, `panelSlugs`); `server/src/core/hitl/*`; `server/src/core/automation/*` (porta
  messaggi a un agente); `server/src/core/routines/scheduler.ts` (timer unico); `server/src/core/waits/wake.ts`
  (risvegli + `externalEventBlock`); `server/src/core/notifications/*`; `shared/src/notifications.ts`.
- **Precedenti da copiare**: pannello per agente in `plugins/media/web/{manifest.ts,MusicaPanel.tsx}`
  e `plugins/media/web/__tests__/mediaRailPanels.test.tsx`; skill di plugin in
  `plugins/briefing/server/skill.ts` e `plugins/studio/server/skill.ts`; moduli/widget in
  `web/src/core/widgets/*` e `shared/src/openui/skill/SKILL.md`; HITL in
  `plugins/fitness/server/hitlHandlers.ts`.
- **Dati**: restano dell'istanza (`instance_id`) — «Palestra» è personale, limite dichiarato in
  `docs/spec/03-fitness.md`. In locale il catalogo alimenti è vuoto: i seed (`seedBase.ts`,
  `seedCrea.ts`) sono manuali e non documentati (→ 238).
- **Skill da consultare**: `impeccable` (rifinitura viste), `ponytail` (niente infrastruttura in
  più), `tdd` per i ticket con test.

## Decisions so far

- [Fitness: il client web passa ?instance=](tickets/242-fitness-client-istanza.md) — **chiuso il 2026-12-27** (`4a091d7`): `useActiveFitnessInstance` (delega a `useActiveInstance` del Core, con `ready`), `withInstance` in `fitnessApi.ts` su tutte le chiamate, `fitnessKeys(userId, instanceId?)` separato per istanza (root utente invariata), viste keyed sull'istanza con `enabled: ready`, pannelli keyed per azzerare lo stato UI; test con due istanze nel guscio.
- [Fitness: onboarding e check-in con i moduli](tickets/236-fitness-onboarding-moduli.md) — **chiuso il 2026-12-23**: prompt del Nutrizionista con `propose_form` (skill `moduli`) per il profilo, stato vuoto di Oggi con i campi che mancano e «Inizia in chat» soft, nessun form.
- [Fitness: skill e prompt](tickets/237-fitness-skill-e-prompt.md) — **chiuso il 2026-12-23**: skill `palestra` e `nutrizione` (SKILL.md + reference) seminate con `skillSeeds`, prompt riscritti corti (perimetro, regole inviolabili, metodo nella skill, artefatti su richiesta).
- [Fitness: sessione dimenticata](tickets/235-fitness-sessione-dimenticata.md) — **chiuso il 2026-12-23**: oltre 4 ore `active` → chiusa da sola (endedAt all'ultima serie, nota, `auto_closed`; idempotente) via battito del plugin che alza l'evento al Coach; `gym_set_session_estimate` (RPE a 0,5, durata, nota, `session_rpe_estimated`), tool del Core `notify_user` (notifica `agent` legata alla chat), chip «chiusa in automatico» e «RPE (stimato)» nello Storico.
- [Fitness: fine sessione](tickets/234-fitness-fine-sessione.md) — **chiuso il 2026-12-23**: foglio con riepilogo (durata, serie, volume, esercizi), RPE di sessione a 0,5 validato anche lato server (1–10 a passi di 0,5), nota, proposta automatica dopo l'ultima serie prevista (una volta), «Interrompi» con conferma.
- [Fitness: recupero](tickets/233-fitness-recupero.md) — **chiuso il 2026-12-23**: `rest_seconds` su esercizio e sessione (default 90, clamp 15–900, migration 0028), catalogo con recuperi sensati, barra «Recupero mm:ss · Salta» in fondo al pannello dopo ogni serie.
- [Fitness: Allenamento](tickets/232-fitness-allenamento.md) — **chiuso il 2026-12-23**: banco di lavoro (oggi in display + Avvia; prossime; schede in un foglio), in sessione l esercizio corrente grande con prescrizione serif dal motore (tocco → stepper, RPE a 0,5), «Serie fatta» in un tap, riga esercizi, «Interrompi» con conferma; vista riscritta e api/stringhe orfane rimosse.
- [Fitness: Nutrizionista chat-first](tickets/231-fitness-nutrizionista-chat-first.md) — **chiuso il 2026-12-23**: Oggi/Piano/Ricette/Corpo in sola lettura, chip e «Modifica in chat» che lasciano la frase pronta per il Nutrizionista (frasi in `strings.it`), via fogli di scrittura e cestini, nuovo tool `diet_propose_checkin` (card «Check-in corpo»).
- [Fitness: catalogo alimenti](tickets/238-fitness-catalogo-alimenti.md) — **chiuso il 2026-12-23**: `ensureFoodCatalogue` alla prima richiesta utile (CREA con timeout 30 s, ripiego USDA 65, single-flight), coerenza di Atwater sui prodotti OpenFoodFacts, attribuzione CREA/USDA/OFF nel pannello Nutrizione, README e script `seed:*` sistemati.
- [Core: evento → agente](tickets/229-core-evento-agente-battito-notifica.md) — **chiuso il 2026-12-23**: battito periodico del plugin (`BackendAppTick` + timer unico del Core, niente sovrapposizioni, errori isolati), `raiseAgentEvent` (evento come dato in coda alla chat dell'agente, turno interamente `hidden`: nessuna bolla visibile), notifica di tipo `agent` con il suo interruttore.
- [Core: moduli](tickets/228-core-moduli-form-openui.md) — **chiuso il 2026-12-23**: azione `core.form` con handler del Core su ogni app, tool `propose_form` per tutti gli agenti, renderer del Core che disegna il modulo OpenUI e conferma in un gesto (solo «Scarta» sulla card), `extractFormValues` dallo `formState` di OpenUI, skill condivisa `moduli` con tre esempi validati.
- [Fitness: pannello per agente](tickets/230-fitness-pannello-per-agente.md) — **chiuso il 2026-12-23**: due `panel` nel manifest (Palestra, Nutrizione), `UnderlineTabs` in testa con quattro sezioni ciascuno, `Corpo` come `CorpoView` unica nei due pannelli (profilo + check-in in lettura), `DietDashboardView` divisa in `OggiView` / `PianoView` / `RicetteView` (la tab Alimenti esce: la ricerca la fa l'agente), bozza verso la chat via `FitnessDraftContext`, nuovo test nel guscio (`fitnessRailPanels`).
- [Grilling Fitness v2](tickets/226-grilling-fitness-v2.md) — **chiuso il 2026-12-23**: destinazione,
  squadra e corpo condiviso, pannelli 4+4, nutrizionista chat-first, moduli OpenUI, skill e prompt,
  dati per istanza, catalogo CREA, artefatti, e le decisioni su Allenamento (banco di lavoro,
  esercizio corrente, serie in un tap, RPE 0,5, recupero per esercizio, fine sessione, chiusura
  automatica a 4 ore con stima dell'agente, sola notifica, aggiunte solo in chat).
- [Prototipo delle viste](tickets/227-prototipo-viste-fitness-v2.md) — **chiuso il 2026-12-23**:
  `.scratch/proto/fitness-v2.html` — due pannelli × 4 sezioni × due fasi (Consulenza/Quotidiano) ×
  desktop/telefono + scuro, card modulo in chat, chat-first del Nutrizionista, tre varianti di
  registrazione della serie (scelta A).

## I ticket aperti

Follow-up aperti il 2026-12-23 (residui dichiarati nelle Resolution 228–238, non fuori destinazione):

- [Fitness: verifica visiva dal vivo e ui:check dopo la mappa 12](tickets/239-fitness-verifica-visiva-dal-vivo.md) — `bun run ui:check` e giro a schermo dei due pannelli (chiaro/scuro, telefono), non fatto dopo 231–237.
- [Fitness: cestino della singola serie nel ledger in sessione](tickets/240-fitness-cestino-serie-ledger.md) — correggere una serie sbagliata senza uscire dalla sessione (232 aveva tolto il cestino).
- [Fitness: sessione dimenticata chiusa dalla guardia](tickets/241-fitness-guardia-sessione-dimenticata.md) — la chiusura di guardia all’avvio di una nuova sessione oggi non alza l’evento né fa stimare l’RPE.
- [Fitness: il client web passa ?instance=](tickets/242-fitness-client-istanza.md) — le viste leggono solo la Palestra di default, non l’istanza attiva.

## Not yet specified

<!-- vuota -->

## Out of scope

- **Dati del corpo per persona**: restano per istanza; «Palestra» è un'istanza personale (limite
  dichiarato in `docs/spec/03-fitness.md`).
- **Moduli con schema chiuso/Tailwind**: per ora OpenUI libero + convenzione e skill (226).
- **Reminder di allenamento** (es. «oggi ti alleni?»): nessuna routine nuova oltre al battito
  tecnico della sessione dimenticata.
- **Riscrittura dei motori** (`gymEngine`, `dietEngine`): intatti.
