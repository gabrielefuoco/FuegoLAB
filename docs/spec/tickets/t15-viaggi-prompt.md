# Ticket T15 · Viaggi: prompt e tool del Pianificatore per il nuovo flusso

**Fase**: 4 · **Stato**: fatto — `05e29cf` · **Chi**: pi
**Dipende da**: T14 (UI del carosello; ma puoi partire prima concordando la forma del messaggio) · **Decisioni**: D16

## Obiettivo

Allineare il lato agente a D16: il widget `PlacesCarousel` non ha più chip-giorno né barra azione;
l'utente scrive in chat «Aggiungi <nome>, <indirizzo> al giorno N alle HH:MM» (precompilato da
«Menziona in chat»). Il prompt e i tool non devono più aspettarsi il messaggio di `places.addStagePrompt`
con giorno obbligatorio, e devono accettare giorno e ora facoltativi nel testo.

## Perimetro file

`plugins/trips/server/prompt.ts`, `plugins/trips/server/tools.ts` (schemi dei tool se citano
giorno/ora obbligatori), `plugins/trips/server/__tests__/` (prompt/tool test),
`web/src/core/i18n/strings.it.ts` **solo** per rimuovere `places.addStagePrompt` e le chiavi morte
legate ai giorni se non sono più usate (T14 le rimuove lato widget: coordinati, nessun conflitto:
se T14 è già integrato, limitati a rimuovere le chiavi rimaste).

## Passi

1. `prompt.ts`: aggiorna la sezione su `PlacesCarousel` (restano: mai tabelle, sempre
   `PlacesCarousel` per liste di posti; via le istruzioni su chip-giorno/`days`). Aggiungi la regola:
   quando l'utente chiede di aggiungere una tappa indicando giorno e/o ora, il Pianificatore propone
   la modifica via HITL (come per ogni scrittura); se il giorno o l'ora mancano, chiede in una riga
   (giorno, ora) prima di proporre; se il giorno non esiste, offre i giorni disponibili.
2. `tools.ts`: i tool di scrittura itinerario accettano giorno e ora (già? verifica); rendi l'ora
   facoltativa se mancava (l'ordine nella giornata si ricava dall'ora; senza ora: chiedere).
3. Test: prompt contiene la nuova regola e non cita più i giorni del carosello; tool test esistenti
   verdi; nessun riferimento a `places.addStagePrompt` nel repo (salvo storico).

## Criterio di accettazione

- `bun test plugins/trips`, `bun run typecheck` verdi.
- `rg "addStagePrompt|days:" plugins/trips/server web/src/core/widgets` → zero.
- Un test (o un caso nel prompt test) copre: richiesta con giorno+ora → proposta HITL; richiesta
  senza ora → domanda di chiarimento.
