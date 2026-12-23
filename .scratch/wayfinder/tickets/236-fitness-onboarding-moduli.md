---
id: 236
title: "Fitness: onboarding e check-in con i moduli — profilo, obiettivo, esclusioni"
label: wayfinder:task
status: open
assignee: null
blocked_by: [228, 231]
milestone: M18
created: 2026-12-23
closed: null
---

## Question

«Prima consulente, poi strumento quotidiano»: da vuoto il pannello deve portare all'onboarding, e
l'onboarding è in chat con **moduli** compilabili (228) — non otto domande una per volta. E il
check-in (peso, BF, energia, girovita) dalla chat deve diventare un modulo o una card.

## Material

- 228 (moduli: `propose_form`, skill `moduli`), 231 (Nutrizionista chat-first).
- `plugins/fitness/server/prompts.ts` (`DIETITIAN_SYSTEM_PROMPT`: oggi impone «UNA SOLA domanda per
  volta … MAI un form»), `tools/dietTools.ts` (`diet_propose_profile_setup`, `diet_propose_plan_update`,
  `diet_propose_daily_log`, `diet_get_nutrition_state`), `hitlHandlers.ts` (profile setup, plan).
- `plugins/fitness/server/fitnessService.ts` (`profileCompleteness`, `estimateProfileTdee`),
  `shared/src/fitness.ts` (`ProfileCompletenessResponse`, `nextFieldToAsk`).
- Empty state del pannello nel prototipo (Consulenza): «Il Nutrizionista ti conosce in poche
  domande» + «Inizia in chat»; «Manca per il piano: …».
- Skill del Nutrizionista (237): l'esempio di modulo del profilo sta in `moduli` (228), qui gli
  esempi d'uso.

## Acceptance / Done when

1. Prompt del Nutrizionista aggiornato (con 237): quando il profilo è incompleto propone **un
   modulo** con i campi mancanti (`nextFieldToAsk` → campi del modulo), poi l'obiettivo e le
   esclusioni; card HITL `diet_propose_profile_setup` per salvare (TDEE dal motore).
2. Il check-in dalla chat: «peso 93 stamattina» → card/modulo «Check-in corpo» (peso, BF, energia 1–5,
   girovita, note) → conferma → `body_checkins` + peso del profilo.
3. Empty state di `Oggi` (pannello): cosa manca al piano (campi mancanti) + «Inizia in chat» (soft);
   nessun form nel pannello.
4. Dopo il salvataggio del profilo il pannello mostra il TDEE e i target vuoti finché non c'è un
   piano; l'agente propone il piano (HITL) come oggi.
5. Test: prompt/tool (il modulo è nel turno giusto, i valori arrivano al `diet_propose_profile_setup`),
   UI empty state; typecheck/test/build verdi.

## Risks

- La skill `moduli` (228) deve bastare: qui si consuma, non si riscrive il meccanismo.
- BF «non lo so»: il modulo deve permettere vuoto (il fallback Mifflin-St Jeor resta).
- Il vecchio flusso conversazionale resta valido come ripiego quando l'utente scrive i dati a parole.
