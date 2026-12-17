---
id: 220
title: "Slave: lo schema del report — validazione del blocco YAML dichiarato nello `slave_spawn`"
label: wayfinder:task
status: open
assignee: null
blocked_by: [216]
milestone: M16
created: 2026-12-17
closed: null
---

## Question

Promosso dalla nebbia della mappa 10 (2026-12-17). Oggi il formato del report di uno slave è una
**convenzione del brief** (es. blocco YAML finale): il Core non interpreta il contenuto, e se lo
slave sbagliasse formato o dimenticasse dei campi il master se ne accorge leggendo.

- `slave_spawn(..., report?: { schema })` facoltativo: uno schema (es. JSON Schema/TypeBox)
  dichiarato dal master per il blocco strutturato del report.
- Alla chiusura (`slave_done` o fine turno): il Core **estrae e valida** il blocco secondo lo
  schema → nel messaggio di risveglio/mailbox dice `valid`/`invalid` con i campi mancanti o
  sbagliati; il report grezzo resta comunque il file (niente perdita).
- Se lo schema non è dichiarato, comportamento attuale (convenzione del brief, nessuna
  interpretazione).
- Test con modello finto: report valido → ok; report con campo mancante → `invalid` con l'elenco;
  nessuno schema → invariato.

## Material

- `server/src/core/slaves/**` (`protocol.ts`, `service.ts`, `report.ts`, `tools.ts`)
- `tickets/216` (nucleo), `tickets/218` (e2e/docs), `docs/spec/11-slaves.md`

## Acceptance / Done when

- Uno schema dichiarato nello spawn viene validato sul blocco strutturato del report; esito visibile
  al master; doc aggiornata.
- `bun run typecheck && bun test` verdi.

## Risks

- Gli agenti scrivono YAML in modo creativo: la validazione deve dire cosa manca, non rifiutare il
  report (il testo resta la verità).
