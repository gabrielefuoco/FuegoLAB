---
id: 115
title: "Icona microfono nel composer (funzione non ancora attiva)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: D2
created: 2026-12-10
closed: 2026-12-10
---

## Question

Serve il posto per i messaggi vocali: un pulsante microfono accanto all'invio, visibile
e coerente col resto. La funzione **non** va implementata ora: la decisione su trascrizione
e modello arriva dopo.

## Material

- `web/src/core/chat/ChatWorkspace.tsx` — riga del composer
- `web/src/core/i18n/strings.it.ts`
- icone già in uso: `lucide-react`

## Lavoro

1. Pulsante `Mic` a sinistra dell'invio, stessa geometria degli altri controlli.
2. `disabled` + `aria-disabled`, con etichetta e tooltip "Presto disponibile" dal catalogo:
   non deve inviare il form, non deve aprire nulla, non deve fingere di registrare.
3. Struttura pronta per il futuro (blocco `voice` separato nel composer), ma **nessuna**
   logica di registrazione, permessi o upload audio.

## Acceptance / Done when

- L'icona c'è, è raggiungibile da tastiera, è annunciata come non disponibile, e
  premendo Invio su di essa non succede niente.
- Nessun codice di cattura audio nel bundle.
- `typecheck`, `test`, build e deploy verdi; screenshot chiaro e scuro.

## Resolution

Pulsante `Mic` nel composer, accanto all'invio: `disabled` con `aria-disabled`, etichetta
e tooltip «Messaggi vocali: presto disponibile», `type="button"` quindi non invia il form.
Nessun codice di cattura audio nel bundle — la funzione si decide dopo.

Verificato dal browser: il pulsante esiste, è disabilitato, e premendo Invio non succede nulla.
