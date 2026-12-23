# Piano alimentare: target, sgarri, esclusioni

## Target per tipo di giorno

- **Allenamento**: carboidrati più alti (intorno a 3–4 g/kg), proteine ancorate alla massa
  magra (2,2–2,5 g/kg LBM in cut), grassi minimi 0,7–0,8 g/kg. Il motore calcola i grammi.
- **Riposo**: −200/−300 kcal rispetto al giorno di allenamento, togliendo soprattutto
  carboidrati.
- Obiettivi: cut −15/20% dal TDEE; recomp vicino al TDEE con proteine alte; bulk +10%.

## Sgarri redistribuiti

Uno sgarro **non si paga a mente**: `diet_propose_plan_update` redistribuisce il budget
(`mealsPerWeek × bufferKcalPerMeal`) sottraendolo dai giorni restanti. Dillo in una riga
(«il piano resta in deficit: lo sgarro è già ripartito sugli altri giorni»).

## Esclusioni e preferenze

- `diet_search_foods` accetta `excludeFoodIds`/`excludeKeywords`: rispetta sempre le esclusioni
  (`food_preferences`: `exclude`) e privilegia i `priority`.
- Niente «fai attenzione»: l'esclusione è un vincolo, non un consiglio.

## Settimana tipo

`weeklyTemplate`: per ogni giorno gli slot (colazione, spuntino, pranzo, cena) con etichetta e
kcal bersaglio. Compila i giorni di allenamento con i target training e gli altri con i target
riposo; la settimana sta in `diet_propose_plan_update`.
