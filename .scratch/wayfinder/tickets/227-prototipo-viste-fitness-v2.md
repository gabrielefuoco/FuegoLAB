---
id: 227
title: "Prototipo delle viste Fitness v2 (HTML, allineato a DESIGN.md)"
label: wayfinder:prototype
status: closed
assignee: gabri
blocked_by: [226]
milestone: M18
created: 2026-12-23
closed: 2026-12-23
---

## Question

Come si usano davvero i due pannelli? Il prototipo risponde a occhio, prima del codice: due pannelli
(4 sezioni ciascuno), due fasi (Consulenza = vuoto / Quotidiano = pieno), desktop 1440 e telefono
390, tema chiaro e scuro, con dati verosimili (profilo, piano, pasti, pesate, scheda, serie).

## Resolution

`.scratch/proto/fitness-v2.html` — una pagina sola, senza build; screenshot in
`.scratch/proto/fitness-v2/` (script `.scratch/proto/shot-fitness-v2.mjs`). Barra del prototipo:
Agente, Fase, Sessione (Da avviare / In corso), Vista (Desktop / Telefono), Superficie (Pannello /
Chat), Tema.

Cosa contiene: i due pannelli con `UnderlineTabs` e 4 sezioni; «Allenamento» banco di lavoro (oggi
con «Avvia» + elenco esercizi, prossime, schede → foglio); in sessione l'esercizio corrente grande,
ledger delle serie, prescrizione `95 kg × 8 @ 8` con stepper al tocco, RPE a **0,5**; barra
`Recupero` dopo «Serie fatta»; foglio «Completa sessione» (riepilogo, RPE 0,5, nota); Storico con
«chiusa in automatico» e `RPE (stimato)`; Metriche (ACWR, e1RM, stallo, tabella RM, corpo in
lettura); Corpo condiviso (profilo + check-in, in lettura); Nutrizionista chat-first (Oggi, Piano,
Ricette, chip «Chiedi in chat»); chat con le card modulo (profilo, «Come ti alleni?») e la card HITL
«Registra pasto».

Iterazioni: v1 pannello unico + dieta con form → v2 nutrizionista chat-first, Coach Focus/Diario →
v3 Allenamento banco di lavoro + tre modi di registrare la serie (A/B/C) → v4 serie in un tap (A),
RPE 0,5, via le varianti → v5 recupero, fine sessione, sessione chiusa in automatico.
