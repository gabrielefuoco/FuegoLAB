---
id: 111
title: "Responsive: telefono a pagine esclusive, tablet a due colonne, desktop fino all'80%"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [106]
milestone: D2
created: 2026-12-10
closed: 2026-12-10
---

## Question

Il pannello si fermava al 60% e su telefono si apriva come pop-up sopra la chat; mancava
la vista intermedia. E la scrollbar era sempre visibile.

## Resolution

- Tre soglie dichiarate in `WorkspaceShell`: <768 **pagine esclusive** (la libreria è una
  pagina, non un overlay), 768–1199 **tablet** (due colonne, pannello ≤50%), ≥1200
  **desktop** (pannello trascinabile fino all'80%, chat mai sotto 320 px).
- Il tutto schermo non dipende più dalla larghezza (la soglia dell'85% era irraggiungibile
  con il tetto all'80%): stato esplicito, pulsante `Espandi`/`Riduci` e tasto `F`, `Esc`
  che prima riduce e poi chiude.
- Scrollbar auto-nascosta: manico trasparente a riposo, visibile mentre si scorre
  (listener in fase di capture, 700 ms di coda).
- 8 test su modalità, limiti per larghezza, soglia e isteresi del collasso.
