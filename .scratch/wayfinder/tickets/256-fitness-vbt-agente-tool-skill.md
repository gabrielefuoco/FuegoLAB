---
id: 256
title: "Fitness VBT: l’agente gym-coach legge i referti e può rianalizzare (tool + skill)"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [254]
milestone: M20
created: 2026-12-27
closed: 2026-12-27
---

## Question

Dare all’agente `gym-coach` gli strumenti per leggere i referti VBT già calcolati e, quando
serve, rilanciare l’analisi su un CSV archiviato con parametri ammessi, senza rifare DSP in chat
e senza toccare i valori della serie salvata. Aggiornare skill e prompt perché sappia quando
usarli e come raccontarli.

Decisione MVP: solo lettura referti + rianalisi; avvio/stop cattura dalla chat fuori MVP.
Valori precalcolati: i tool leggono lo snapshot `source: "capture"`; `reanalyze` crea una nuova
`vbt_analyses source: "reanalyze"` e non modifica né lo snapshot iniziale né `workout_sets`.

## Material

- `plugins/fitness/server/tools/gymTools.ts`, `tools/shared.ts` (`FitnessToolsDeps`,
  `resolveFitnessService`, `textResult`, `GYM_TOOL_LABELS`), `plugins/fitness/server/index.ts`
  (`toolNames` del coach), `prompts.ts`.
- `plugins/fitness/server/skill/palestra/SKILL.md` (metodo del coach; skill seminata con
  `skillSeeds`), eventuali reference in `skill/palestra/references/`.
- `plugins/fitness/server/vbtService.ts` e schema/tipi dei ticket 253–254:
  `VbtAnalysisDto`, `vbt_captures`, `vbt_analyses`, `workout_sets.vbt_capture_id`.
- `plugins/fitness/server/knowledge`? no: usare i pattern di `gym_get_history` /
  `gym_get_metrics` per output testuali compatti.

## Cosa fare

### 1. Tool nuovi del `gym-coach`
Aggiungere in `createGymCoachTools` (e in `GYM_TOOL_LABELS`, `toolNames` del coach, test degli
elenchi esatti):

- `gym_vbt_list_captures`
  - params: `exerciseId?`, `workoutId?`, `limit?` (1–20, default 10)
  - output: righe compatte con `captureId`, data, esercizio, rep sistema, RPE base/personale,
    eventuale serie utente collegata (reps/RPE utente), presenza CSV; solo istanza corrente.
- `gym_vbt_get_analysis`
  - params: `captureId` oppure `workoutId`/`exerciseId`? Scegliere `captureId` obbligatorio
    (più semplice e univoco); eventuale `includeReps?` default true.
  - output: snapshot precalcolato (nessuna chiamata all’analyzer): dati esercizio/serie,
    `systemReps`, `rpeBase`, `rpePersonal` (se presente), `romAvgCm`, `mcvAvgMs`, `vlPct`,
    `romReliable`, note deterministiche, tabella per rep (i, ROM, MCV, Vpeak), valori utente
    della serie collegata (`reps`, `rpe`, `weightKg`) e differenza sistema/utente.
  - 404 chiaro se la cattura non è dell’istanza o non ha analisi; nessun path/token interno.
- `gym_vbt_reanalyze`
  - params: `captureId` obbligatorio; `heightCm?`, `loadKg?`, `romMode?` (`auto|gyro|displacement`
    come CLI), `smoothHz?`, `exercise?` (profilo tra i sei, solo se l’utente vuole provare un
    altro profilo); niente parametri arbitrari oltre whitelist.
  - chiama `vbtService.reanalyze(captureId, params)` (CSV archiviato → analyzer `/v1/analyze`),
    salva nuova snapshot `source: "reanalyze"`, restituisce `analysisId` + summary + differenze
    principali rispetto allo snapshot `capture` (reps, ROM, VL, RPE base).
  - non modifica `workout_sets`, `vbt_analyses` esistenti né il CSV; errori analyzer tradotti in
    messaggio leggibile; nessuna scrittura diretta su DB da parte del modello.

Nessun tool di start/stop cattura in MVP (la misura si avvia da `Misura` nella PWA).

### 2. Skill e prompt
- `skill/palestra/SKILL.md`: aggiungere una sezione breve “Misura VBT (AirPods)”:
  - quando leggerla: domande su velocità, ROM, fatica/velocity loss, RPE stimato o serie
    `Misurata con AirPods`; prima `gym_vbt_get_analysis` (o `gym_list_workouts` per trovare il
    capture), mai inventare numeri;
  - valori sistema vs utente: leggere entrambi, non dire che l’utente ha “sbagliato” il dato;
    la serie salvata usa i valori utente, l’analisi resta del sistema;
  - note deterministiche e limiti: `est_rpe` base è un’euristica, la personale compare solo con
    abbastanza serie; `rom_reliable`/anomalie vanno dette se presenti;
  - `gym_vbt_reanalyze` solo su richiesta/esplicito what-if, spiegando i parametri cambiati e
    che non cambia la serie salvata;
  - nessun avvio/stop capture da chat in questa versione: rimandare al pulsante `Misura` nel
    pannello Allenamento.
- `prompts.ts` (prompt del coach) aggiornare il perimetro con VBT in una frase e i tool
  disponibili; non duplicare il metodo (sta nella skill).
- Aggiornare test di prompt/skill/tool labels esistenti.

### 3. Test
- Tool con `vbtService` fake e DB `:memory:`:
  - `gym_vbt_get_analysis` legge snapshot+serie e mostra sistema/utente senza chiamare analyzer;
  - `gym_vbt_list_captures` filtra per istanza/esercizio/workout e non mostra dati di altre
    istanze;
  - `gym_vbt_reanalyze` chiama analyzer con CSV archiviato e parametri, crea nuova snapshot,
    non cambia `workout_sets` né snapshot `capture`; errore analyzer → messaggio pulito;
  - capture senza analisi/istanza sbagliata → errore descrittivo.
- Test che gli elenchi esatti dei tool del coach / label / prompt siano aggiornati;
  skill `palestra` seminata contiene la nuova sezione.
- `bun run typecheck`, `bun test plugins/fitness` verdi.

## Acceptance / Done when

1. I tre tool sono registrati, descritti in italiano, con schema TypeBox e test.
2. `get_analysis` usa solo valori precalcolati; `reanalyze` salva nuova snapshot e non tocca
   serie/snapshot precedenti; nessun dato di debug/token/percorsi esposto.
3. Skill e prompt aggiornati; nessun avvio/stop misura da chat.
4. Test, typecheck e build verdi.

## Risks

- Output troppo lungo: limitare la tabella per rep (es. prime/ultime o tutte se ≤30; dichiarare
  troncamento) e non incollare l’intero `analysis_json`.
- Agente che usa `reanalyze` per “aggiustare” il risultato: la skill deve dire che è un what-if
  e che il valore di riferimento resta lo snapshot `capture`.
- Whitelist parametri: non esporre opzioni interne dell’analyzer; solo quelle del contratto.

## Resolution

Chiuso il 2026-12-27. Tre tool del coach in `gymTools.ts` (`gym_vbt_list_captures`,
`gym_vbt_get_analysis`, `gym_vbt_reanalyze`) con label in `GYM_TOOL_LABELS`, `toolNames` e
`vbtService` iniettato in `FitnessToolsDeps`; helper di sola lettura `listCaptureReports` e
`getCaptureReport` in `vbtService` (solo snapshot `source:"capture"`, serie utente collegata,
`reanalyzeCount`, nessun campo interno). `get_analysis` legge il precalcolato senza chiamare
l'analyzer; `reanalyze` passa solo la whitelist (`heightCm`, `loadKg`, `romMode` `auto|displacement|projection|gyro`,
`smoothHz`, `exercise` tra i sei) e salva nuova snapshot `reanalyze` con `diffVsCapture`, senza
toccare serie né snapshot `capture` né CSV. Output compatti (`textResult`), tabella rep
troncata oltre 30 (prime/ultime 15 con nota), ROM azzerato quando non affidabile. Skill
`palestra` con sezione "Misura VBT (AirPods)" e riga nel prompt del coach. Test
`vbtTools.test.ts` (5) + elenchi/label/skill aggiornati. Verifica: typecheck 0,
`bun test plugins/fitness` 149 pass. Nessun tool start/stop in chat.
