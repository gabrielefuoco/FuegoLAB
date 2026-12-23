---
id: 235
title: "Fitness: sessione dimenticata — chiusura a 4 ore, stima dell'agente, notifica"
label: wayfinder:task
status: open
assignee: null
blocked_by: [229, 234]
milestone: M18
created: 2026-12-23
closed: null
---

## Question

Chi inizia una sessione e non la chiude (succede: si esce dalla palestra e si dimentica) oggi lascia
un workout `active` per sempre: `getActiveWorkout` ne prende uno qualunque e avviarne un altro non
blocca (si possono accumulare più attive). Deciso (226): dopo **4 ore** la sessione si chiude in
automatico; il plugin manda un evento all'agente; il Coach stima durata e RPE dalle sedute simili,
**scrive diretto** (nota «stimato»), e l'utente vede **solo una notifica**; la correzione («per me
era 9») è una frase in chat.

## Material

- 229 (battito del plugin, evento → agente, notifica `agent`), 234 (fine sessione, `sessionRpe`).
- `plugins/fitness/server/gymService.ts`: `getActiveWorkout`, `completeWorkout`, `workout_sets`
  (`createdAt` per l'ultima serie), `workouts.endedAt/sessionRpe/notes`; `routes/gym.ts`.
- Tool: `plugins/fitness/server/tools/gymTools.ts` (`gym_list_workouts`, `gym_get_history`) — oggi
  l'agente non ha un tool per leggere una sessione e scriverne RPE/durata/nota; `prompts.ts`.
- Notifiche: `server/src/core/notifications/*`, `shared/src/notifications.ts` (tipo `agent`).
- Prototipo: Storico con chip «chiusa in automatico» e `RPE (stimato)`.

## Acceptance / Done when

1. **Regola deterministica nel battito** (ogni 5 min): ogni workout `active` con `startedAt` < `now −
   4h` viene chiuso (`status = completed`, `endedAt` = timestamp dell'ultima serie registrata, o
   `startedAt` se non ce ne sono; nota «Chiusa in automatico dopo 4 ore»), e **una sola volta**
   (nessun evento ripetuto). Alla partenza di una sessione, se ce n'è una già scaduta, si chiude
   prima (un solo `active` per istanza).
2. **Evento all'agente**: il plugin chiama il servizio di 229 con il fatto (sessione, serie fatte,
   ultima serie, durata, storico disponibile). Il Coach gira, stima `sessionRpe` (0,5) e durata dalle
   sedute simili, scrive con un tool nuovo (`gym_set_session_estimate`, o `gym_update_workout`) e
   mette una nota «stimato dall'agente — sessione chiusa in automatico».
3. **Notifica** (tipo `agent`): titolo es. «Ho chiuso la sessione di ieri: RPE 8 stimato — dimmi se
   era diverso», link alla chat del Coach; **nessun messaggio nel thread**.
4. **Correzione**: in chat «per me era 9» → il Coach riscrive `sessionRpe` (diretto) e conferma;
   test del giro con agente finto.
5. **Storico/UI**: la sessione porta il chip «chiusa in automatico» e `RPE (stimato)`; il dettaglio
   mostra la nota della stima. Nessuna azione nuova nel pannello per la sessione scaduta.
6. Test: chiusura a 4 ore (confine esatto, una volta sola, multi-istanza), evento → agente (fake
   turn), tool di stima, correzione; typecheck/test/build verdi.

## Risks

- Le sedute senza RPE valgono lo stesso per eACWR/metriche: verificare che `sessionRpe` nullo non
  rompa i calcoli e che la stima non venga presentata come dato certo.
- L'evento deve essere idempotente (battito ogni 5 min non deve svegliare l'agente due volte).
- Fuso orario: «4 ore» è un intervallo, non un'ora del giorno — niente dipendenze dal fuso.
- La stima dell'agente non deve inventare numeri fuori scala (clamp 1–10, 0,5).
