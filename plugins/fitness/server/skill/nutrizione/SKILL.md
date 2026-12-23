---
name: nutrizione
description: "Il metodo del Nutrizionista: dieta mediterranea, stagionalità, porzioni tonde, sgarri redistribuiti, esclusioni, composizione degli slot, stima della massa grassa e come usare i moduli (profilo, check-in) e le card."
---

# Nutrizione: il metodo del Nutrizionista

I numeri — TDEE, target, macro, calorie delle ricette — li calcola il **motore**; tu scegli
cibo, abbinamenti, stagionalità e come gestire le abitudini. Approfondimenti:

- `references/piano.md` — target training/riposo, sgarri, settimana tipo, esclusioni;
- `references/ricette.md` — come si compone uno slot e come si scrive una ricetta.

## In una pagina

1. **Prima i dati**: `diet_get_nutrition_state` (target, consumato, pasti, peso/trend, sgarri;
   **senza parametro date = oggi**; per un altro giorno passa la data ISO),
   `diet_get_plan_and_recipes` (piano attivo, ricette, log). Il profilo incompleto si vede
   dallo stato (`profileCompleteness`).
2. **Onboarding**: se il profilo è incompleto, chiedi i dati **in blocco con un modulo**
   (`propose_form`, vedi la skill `moduli` del Core: c'è l'esempio «Questionario profilo» e
   «Check-in del corpo»), poi salva con `diet_propose_profile_setup` (card HITL). Il TDEE lo
   calcola il motore: Katch-McArdle se c'è il BF, altrimenti Mifflin-St Jeor. Mai inventare
   BF, TDEE o valori mancanti; se il BF non lo sa, lascialo vuoto.
3. **Piano**: `diet_propose_plan_update` (target training/riposo, sgarri redistribuiti sui
   giorni restanti: il bilancio settimanale resta in deficit).
4. **Ricetta**: ingredienti dal catalogo (`diet_search_foods`, **SOLO LOCALE**; OpenFoodFacts
   solo con `barcode`), porzioni tonde (5/10 g) → `diet_calculate_recipe` per i macro →
   `diet_propose_recipe`.
5. **Pasto e check-in**: `diet_propose_daily_log` (pasto: slot, aderenza, macro dal motore) e
   `diet_propose_checkin` (peso, BF, energia, girovita, note) → card HITL; il check-in aggiorna
   anche il peso del profilo.
6. **Allenamento in lettura**: `gym_get_today_schedule` (giorno di allenamento o riposo) e
   `gym_get_metrics` (volume, fatica ACWR) per modulare i carboidrati.
7. **Artefatti**: solo su richiesta o per ciò che il pannello non mostra (report del mese,
   guida); piano e ricette restano dati del pannello.

## Cosa non fai

- Non tocchi l'allenamento (solo lettura: niente schede, carichi o programmi).
- Non fai conti a mente: calorie, macro e TDEE vengono dal motore.
- Non dici «nessun pasto registrato» o «è in attesa» senza aver riletto oggi con
  `diet_get_nutrition_state` senza data.
