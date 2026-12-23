---
id: 233
title: "Fitness: recupero — timer automatico per esercizio (durata in scheda)"
label: wayfinder:task
status: open
assignee: null
blocked_by: [232]
milestone: M18
created: 2026-12-23
closed: null
---

## Question

Dopo «Serie fatta» passa un minuto o due prima della serie dopo e il pannello non dice niente.
Serve un timer di recupero automatico, con **durata per esercizio** (es. squat 2:30, curl 1:30,
default 90 s), mostrato come barra sticky in fondo al pannello con «Salta».

## Material

- Schema: `plugins/fitness/server/schema.ts` (`exercises`, `workout_templates.itemsJson`,
  `workout_exercises`), migration in `server/drizzle/` (composita: `rest_seconds` sul catalogo e/o
  sull'item di scheda; la sorgente della verità va decisa una volta).
- Catalogo esercizi: `plugins/fitness/server/seed/exercisesCatalog.ts` (default per esercizio),
  `gymService.ts` (template items, workout exercises), `plugins/fitness/server/routes/gym.ts`.
- UI: pannello Palestra di 230/232; prototipo v5 (barra `Recupero 01:12 · Salta`, linea tempo).

## Acceptance / Done when

1. `restSeconds` (intero, secondi) sull'esercizio con default 90 e override sull'item di scheda (o
   sul workout_exercise): scelto uno e scritto in migration + DTO condivisi (`shared/src/fitness.ts`).
2. Il catalogo seed assegna valori sensati (fondamentali 150–180 s, isolamento 60–90 s, default 90).
3. Dopo «Serie fatta» parte il timer della durata dell'esercizio corrente: barra sticky in fondo
   (`Recupero mm:ss`, linea del tempo, «Salta»), indipendente dall'orologio del telefono che si
   sospende (usa un timestamp di scadenza, non un contatore).
4. A fine timer la barra sparisce (o dice «recupero finito») e la prescrizione della serie dopo è
   pronta; «Salta» chiude subito. Se si cambia esercizio o si esce dalla sessione, il timer si
   azzera; niente stato persistito.
5. Test: service/schema (default e override), componente (parte dopo la serie, `Salta`, chiusura a
   fine tempo con fake timers). `bun run typecheck`, `bun test`, `bun run build:web` verdi.
6. Il tempo di recupero non entra in ACWR/volume (è solo UI).

## Risks

- Tre posti possibili per il valore (catalogo, template item, workout exercise): la copia al
  momento dell'avvio sessione evita che cambiare il default in scheda cambi una sessione già fatta.
- Il timer non deve essere una fonte di verità né un dato di storico.
