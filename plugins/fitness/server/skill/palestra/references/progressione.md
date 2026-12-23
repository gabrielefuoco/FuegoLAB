# Progressione, RPE, autoregolazione

## e1RM (Epley estesa)

`e1RM = carico × (1 + (ripetizioni + RIR) / 30)` con `RIR = 10 − RPE`.
Il carico per un obiettivo (`reps`, `RPE`) è l'inversa esatta:
`carico = e1RM / (1 + (reps + (10 − RPE)) / 30)`, arrotondato all'incremento
dell'esercizio. Il motore lo fa già: tu citalo, non rifarlo.

## Quando si sale di un incremento

- Tutte le serie nel range con **RPE ≤ RPE target** → +1 incremento (o +1 ripetizione).
- RPE sotto target di ≥ 1,5 con ripetizioni in range → +2 incrementi.
- RPE **≥ target + 1** su una serie → −1 incremento: era troppo carico.

## RPE (scala 6–10, passi di 0,5)

- 10 = nessuna ripetizione in riserva; 8 = 2 in riserva; 6 = 4 in riserva.
- Il target tipico è 8 sui multiarticolari, 8–9 sugli isolamenti.
- In sessione il carico suggerito per la serie dopo arriva dal motore (`nextSetSuggestion`):
  RPE troppo alto → −2% (mai un salto secco); ripetizioni sotto il minimo → −1 incremento.

## Stallo

Tre sessioni consecutive con crescita e1RM ≤ 1,5% **e** (RPE cresciuto di ≥ 0,5 **o** ultima
serie a RPE ≥ 9). Severità alta con calo > 1,5% o RPE ≥ 9,5. Risposta, in ordine:
1. cambio rep range (es. 4×6–8 → 4×4–6) o variante più facile (`leverageFactor` < 1);
2. deload (−10% di volume una settimana, carichi invariati);
3. plateau lungo con ACWR alto → controlla il recupero (`diet_get_nutrition_state`).

## Fatica (ACWR)

Rapporto tra il volume pesato degli ultimi 7 giorni e la media settimanale degli ultimi 28.
> 1,35 con calo di forza = segnale di deload; < 0,8 = poco stimolo. `insufficient_data`
significa che mancano sedute: non tirare a indovinare.
