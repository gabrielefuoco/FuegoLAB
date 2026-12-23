# Come si struttura una scheda (4 settimane)

## Regole di base

- **Frequenza**: 3 sedute/settimana per un intermedio → full body A/B/C (ogni gruppo 2 volte a
  settimana, 8–14 serie utili). 4 sedute → upper/lower. Mai più di 18 serie per gruppo a
  settimana.
- **Esercizi a seduta**: 6–7; prima i multiarticolari (3–4 serie × 6–8 @ RPE 8), poi i
  complementari isolamento (3 × 8–10, poi 3 × 10–12). Un corpo libero o macchina non manca mai.
- **4 settimane**: settimana 1 RPE 7–8 in assestamento, settimane 2–4 +1 incremento quando le
  ripetizioni sono in target; deload alla 5ª se serve.
- **Recupero**: `targetSets` dichiarato in scheda (multiarticolare 2–3 minuti, isolamento
  1,5 minuti = 90 s).

## Come si propone (gym_propose_template)

```json
{
  "mode": "create",
  "name": "Full Body A",
  "notes": "Blocco 4 settimane: RPE 7→8, +1 incremento quando chiudi il range",
  "items": [
    {
      "exerciseId": "<id da gym_list_exercises>",
      "variantId": "<variante predefinita>",
      "repMin": 6, "repMax": 8, "repTarget": 8,
      "targetRpe": 8, "targetSets": 4
    }
  ],
  "scheduleWorkout": { "scheduledFor": "2026-12-28", "title": "Full Body A" }
}
```

- `exerciseId` e `variantId` **solo** da `gym_list_exercises`: non inventare id.
- `scheduleWorkout` è facoltativo: programma la prossima sessione in un colpo.
- Aggiustare un esercizio che stalla si fa con `gym_propose_exercise_tuning` (rep range,
  variante, carico target) — non riscrivendo tutta la scheda.
