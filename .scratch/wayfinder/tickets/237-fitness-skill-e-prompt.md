---
id: 237
title: "Fitness: skill per agente e prompt corti (metodo nelle skill, artefatti su richiesta)"
label: wayfinder:task
status: open
assignee: null
blocked_by: [230]
milestone: M18
created: 2026-12-23
closed: null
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
