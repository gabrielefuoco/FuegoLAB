---
id: 033
title: "Profilo fitness dell'utente e catalogo esercizi iniziale"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [024, 025]
milestone: M2
created: 2026-12-08
closed: 2026-12-09
---

## Question

Emerso dalla review dell'architetto: `dietEngine` ha bisogno di `fitness_profiles` (peso, altezza,
BF stimata, passi, allenamenti/settimana) e `gymService` ha bisogno di esercizi e varianti, ma **nessun
ticket li crea**. Un utente nuovo non può fare nulla: niente TDEE, niente 2-tap in palestra.

## Material

- `docs/spec/03-fitness.md` (schema `fitness_profiles`, `body_checkins`, `exercises`,
  `exercise_variants`)
- `.scratch/wayfinder/tickets/024-motori-fitness.md`, `025-fitness-service-e-tool.md`
- `docs/source/transcript.txt:7046-7865` (schema) e `:8100-8400` (formule che consumano il profilo)

## Lavoro

1. Onboarding conversazionale (flusso HITL, non un form): il Nutrizionista raccoglie sesso, anno di
   nascita, altezza, peso, BF stimata, obiettivo, passi giornalieri, tipo di lavoro, allenamenti a
   settimana e durata media. Ognuno di questi campi è già in `fitness_profiles`.
2. `fitnessService.getProfile` / `upsertProfile` con validazione dei range (es. BF 3–60%, peso 30–300 kg)
   e calcolo di `estimatedTdeeKcal` **dal motore**, mai dall'LLM.
3. Catalogo esercizi iniziale: seed di ~40–60 esercizi comuni con muscolo primario, secondari,
   attrezzatura, rep range di default, `loadIncrementKg` e variante `Standard`. Idempotente e
   personalizzabile (l'utente può aggiungerne).
4. Tool HITL `gym_propose_profile_setup` / `diet_propose_profile_setup` (o uno solo, condiviso) per
   proporre la creazione del profilo con una card, seguendo Propose & Commit.
5. Test: profilo incompleto → il motore risponde «dati insufficienti» invece di dividere per zero;
   seed idempotente; TDEE calcolato su un caso noto.

## Done when

Un utente appena creato, dal solo telefono e solo via chat, arriva ad avere un profilo fitness completo
e un catalogo di esercizi usabile; il Nutrizionista può calcolare un TDEE non nullo; il Coach può
mostrare gli esercizi per gruppo muscolare.

## Risks

- Se il profilo è un form invece di una conversazione, il caso d'uso «non ho voglia di compilare» salta.
- Chiedere la BF in un campo numerico è irrealistico: serve una stima guidata (misure, foto di
  riferimento, domande indirette) e l'utente deve poter dire «non lo so».

## Resolution (verificato da me)

`fitnessService` con `getProfile`/`upsertProfile` (validazione dei range), `profileCompleteness` (dice quali
campi mancano, così l'agente chiede un dato per volta e non un form) e TDEE **calcolato dal motore** e
salvato.

Il caso noto torna: **2952 kcal** (90 kg, 19% BF, 8000 passi, sedentario) — lo stesso numero del report dei
motori, scritto a mano nel test.

Catalogo: **50 esercizi** su 9 gruppi muscolari, con variante `Standard` e `seed:exercises` idempotente.
Tool HITL `diet_propose_profile_setup` con `actionType: fitness.profile_upsert`; onboarding aggiunto come
primo passo del prompt del Nutrizionista.
