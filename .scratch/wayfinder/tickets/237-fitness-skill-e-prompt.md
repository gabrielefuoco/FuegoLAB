---
id: 237
title: "Fitness: skill per agente e prompt corti (metodo nelle skill, artefatti su richiesta)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [230]
milestone: M18
created: 2026-12-23
closed: 2026-12-23
---

## Question

I due prompt del Fitness sono ~50 righe fitte di regole in maiuscolo, metodo e permessi mescolati, e
nessuna skill. Deciso (226): **più skill per agente** (regole nostre, scritte una volta) e **prompt
corti** (~12–15 righe): ruolo e tono, perimetro, 5–6 regole inviolabili. Gli artefatti solo su
richiesta.

## Material

- `plugins/fitness/server/prompts.ts`, `plugins/fitness/server/index.ts` (`skillSeeds` non ancora
  usato qui; `toolbox`), `plugins/briefing/server/skill.ts` + `skill/` (precedente), skill del Core
  `server/src/core/workspace/artefatti/SKILL.md`, skill `moduli` (228), `shared/src/openui/skill/SKILL.md`.
- `docs/spec/03-fitness.md` (perimetro: scrittura isolata, lettura incrociata), `CONTEXT.md`
  (agente, istanza).
- Il loader vede tutte le skill del workspace: la divisione è per nome + descrizione + prompt.

## Acceptance / Done when

1. Skill del **Coach** (es. `palestra`): progressione (quando aumentare carico/reps, RPE),
   autoregolazione, stalli e deload, come strutturare un blocco (schede A/B/C, settimane), lettura di
   ACWR/e1RM; + una reference sugli esercizi/varianti del catalogo se serve.
2. Skill del **Nutrizionista** (es. `nutrizione`): mediterranea, stagionalità, porzioni tonde,
   sgarri e redistribuzione, esclusioni, composizione degli slot, stima del BF; + esempi di utilizzo
   dei **moduli** (profilo, check-in) e delle card (pasto, piano, profilo).
3. `skillSeeds` dichiarati in `plugins/fitness/server/index.ts` per i due agenti; i prompt sono
   riscritti corti: tono, perimetro (cosa legge dell'altro, cosa non scrive), regole inviolabili
   (numeri dal motore, HITL, rileggi prima di parlare, niente dati inventati), rimando alla skill.
4. Artefatti: si scrive un documento solo su richiesta o per ciò che il pannello non mostra
   (programma 4 settimane, report del mese, guida esercizi) — regola nella skill.
5. Test: `skillSeeds` presenti e non vuoti (i file si leggono), prompt corti (limite di righe),
   niente perdita delle regole anti-stale/HITL (test di contenuto se esiste già un pattern).
6. `bun run typecheck`, `bun test` verdi.

## Risks

- Se il metodo sta nella skill ma l'agente non la apre, le regole tornano invisibili: nel prompt resta
  il rimando esplicito («leggi la skill prima di proporre»).
- Due skill con lo stesso nome in agente/plugin diversi si sovrascrivono nel workspace: nomi distinti.
- Non inventare regole nuove qui: la skill scrive ciò che i motori sanno già fare.

## Resolution

Chiuso il 2026-12-23 (insieme a 236: i due si toccano in `prompts.ts`).

1. **Skill del Coach** — `plugins/fitness/server/skill/palestra/`: `SKILL.md` (metodo in una
   pagina: prima i dati, quando salire, stallo, deload su ACWR > 1,35, struttura, scrittura via
   `gym_propose_template`, evento di sessione chiusa, artefatti su richiesta) +
   `references/progressione.md` (e1RM Epley estesa, RPE/RIR, regole di salto, stallo, ACWR) +
   `references/schede.md` (frequenza, esercizi a seduta, 4 settimane, esempio JSON di
   `gym_propose_template` con `targetSets` e `scheduleWorkout`).
2. **Skill del Nutrizionista** — `plugins/fitness/server/skill/nutrizione/`: `SKILL.md`
   (mediterranea, stagionalità, porzioni tonde, sgarri redistribuiti, esclusioni, onboarding con
   i moduli, card HITL, SOLO LOCALE, lettura allenamento) + `references/piano.md` (target
   training/riposo, sgarri, esclusioni/preferenze, settimana tipo) + `references/ricette.md`
   (composizione dello slot, `diet_calculate_recipe` → `diet_propose_recipe`, porzioni).
3. **Caricamento** — `plugins/fitness/server/skill.ts` (lettura dei file, tollerante ai mancanti)
   e `skillSeeds` sui due agenti in `index.ts`: `<workspace>/skills/palestra/` e
   `<workspace>/skills/nutrizione/`; il Core semina già `artefatti` e `moduli`.
4. **Prompt corti** — `prompts.ts` riscritto: ~20 righe per agente con ruolo/tono, `PERIMETRO`
   (cosa legge dell'altro, cosa non scrive, numeri dal motore, HITL, rilettura, esiti delle card,
   moduli per i dati mancanti), `METODO` (rimando alla propria skill), `ARTEFATTI` (solo su
   richiesta). Il Coach conserva le regole dell'evento «sessione chiusa in automatico».
5. **Test** — nuovo `plugins/fitness/server/__tests__/fitnessSkills.test.ts` (5: `skillSeeds`
   presenti e file non vuoti; contenuti chiave di `palestra` e `nutrizione`; caricamento nel
   workspace con `loadAgentSkills` — nome e descrizione nel prompt, corpo su disco; prompt corti
   ≤ 30 righe non vuote con perimetro/HITL/motore/skill/artefatti). Aggiornati gli assert sui
   prompt esistenti (`fitnessProfileAndCatalog`: `propose_form`/`moduli` al posto di «UNA SOLA
   domanda per volta»).

Verifica: `bun run typecheck` verde; `bun test plugins/fitness` 113 pass 0 fail.
