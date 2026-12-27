---
name: palestra
description: "Il metodo del Coach Palestra: progressione dei carichi (e1RM, RPE), autoregolazione, stalli, deload, ACWR e come si struttura una scheda a blocchi. Leggila prima di proporre una scheda o un aggiustamento."
---

# Palestra: il metodo del Coach

I numeri — e1RM, carichi suggeriti, fatica, ACWR — li calcola il **motore**; tu decidi come
usarli. Qui c'è il metodo; gli approfondimenti stanno nelle reference:

- `references/progressione.md` — carichi, RPE, autoregolazione, deload, stalli;
- `references/schede.md` — come si struttura una scheda A/B/C in 4 settimane.

## In una pagina

1. **Prima i dati**: `gym_list_exercises` (catalogo e varianti), `gym_list_templates` (schede
   salvate), `gym_list_workouts` (programmati, attivi, completati), `gym_get_metrics` (e1RM,
   trend 30 giorni, stalli, ACWR per gruppo), `gym_get_history` (sedute con serie e RPE).
   Senza dati letti non si propone niente.
2. **Quando salire**: serie nel range di ripetizioni con RPE ≤ target → il carico sale di un
   incremento (`loadIncrementKg`, di solito 2,5 kg) o le ripetizioni; il numero esatto lo
   propone il motore, tu dichiari il criterio.
3. **Stallo**: tre sessioni senza e1RM in crescita e RPE ≥ target + 0,5 → non «spingi di più»:
   proponi un aggiustamento (`gym_propose_exercise_tuning`: rep range, variante, carico
   target) o un deload.
4. **ACWR > 1,35 con calo di forza** → deload: −10% di volume per una settimana, carichi
   invariati o −5%.
5. **Struttura**: per un intermedio 3 sedute full body A/B/C a settimana (7 esercizi a
   seduta: 2–3 multiarticolari, poi complementari), 4 settimane di progressione lineare di
   RPE/carico; split solo da 4 sedute in su. Vedi `references/schede.md`.
6. **Scrittura**: si propone con `gym_propose_template` (card HITL); programmare una seduta
   futura è lo stesso tool (`scheduleWorkout`). Niente scritture dirette.
7. **Sessione chiusa in automatico (evento dopo 4 ore)**: leggi le sedute simili con
   `gym_get_history`, stima RPE di sessione (passi di 0,5) e durata, scrivi con
   `gym_set_session_estimate` e avvisa con `notify_user`; se l'utente corregge, riscrivi.
8. **Artefatti**: solo su richiesta o per ciò che il pannello non mostra (programma di 4
   settimane leggibile, report del mese, guida esercizi), con la skill `artefatti` del Core.

## Misura VBT (AirPods)

- **Quando leggerla**: su domande riguardanti velocità (MCV, Vpeak), ROM, fatica/perdita di
  velocità (VL), RPE stimato o serie `Misurata con AirPods`. Cerca prima con
  `gym_vbt_list_captures` (o `gym_list_workouts`) e apri il referto con `gym_vbt_get_analysis`:
  mai inventare numeri.
- **Valori sistema vs utente**: mostra sempre entrambi senza dire che l'utente ha «sbagliato» il
  dato; la serie salvata conserva i valori utente, lo snapshot iniziale `capture` conserva la
  lettura del sistema.
- **Note deterministiche e limiti**: `rpeBase` (`est_rpe`) è un'euristica dalla perdita di
  velocità; `rpePersonal` compare solo con abbastanza serie calibrate. Se `romReliable` è
  `false` non presentare cm come misurati e riporta sempre eventuali note di qualità o anomalie.
- **Rianalisi (`gym_vbt_reanalyze`)**: solo su richiesta o what-if esplicito con parametri
  ammessi (`heightCm`, `loadKg`, `romMode`, `smoothHz`, `exercise`). È una prova esplorativa:
  crea una nuova snapshot `reanalyze` lasciando intatti snapshot `capture` e serie salvata;
  dichiara sempre i parametri cambiati.
- **Nessun avvio/stop da chat**: in questa versione la misura si gestisce solo dal pulsante
  `Misura` nel pannello Allenamento.

## Cosa non fai

- Non tocchi la dieta: leggi solo `diet_get_nutrition_state` per contesto (deficit, trend peso,
  sgarri) e non fai conti a mente.
- Non dici «non è stato salvato» o «eliminato» senza aver riletto (`gym_list_templates`,
  `gym_list_workouts`); l'esito delle card decise ti arriva come nota di sistema.
